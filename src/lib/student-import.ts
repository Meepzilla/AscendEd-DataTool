import type { Goal, GoalType, ServicePer, Student, StudentIep, TargetDirection } from './types';
import type { CellValue } from './xlsx-read';
import { generateUUID, isRealDate } from './helpers';
import { COMMUNICATION_FUNCTIONS } from './goal-constants';

// Importing students from a spreadsheet (an "IEP at a glance" with one row per student): the student's name,
// IEP dates, required service minutes and goals. Each goal is given the goal type that fits what it measures
// (worked out from its wording, and shown for review before anything is saved), a target, and a target date.

export interface ImportGoal {
  name: string;
  /** The goal as written in the spreadsheet. */
  smartGoal: string;
  type: GoalType;
  target: number;
  direction?: TargetDirection;
  wordCategory?: Goal['wordCategory'];
  /** YYYY-MM-DD: the month in "by Oct 2026" (its last day). Without one, the goal gets the annual review date. */
  targetDate?: string;
  /** The student already has this goal (the same or nearly the same wording), so it isn't added unless chosen. */
  duplicate?: boolean;
}

export interface ImportStudent {
  /** Spreadsheet row number (1-based), for messages. */
  row: number;
  name: string;
  /** The existing student this row updates (same name), if any. */
  existingId?: string;
  /** That student's name, when it isn't written the same way (the file has "Sam Pemberton", the app "Sam"). */
  existingName?: string;
  iep: StudentIep;
  /** The IEP dates as the file has them, when they had passed and `iep` was moved to the current IEP year. */
  iepFromFile?: StudentIep;
  /** The file has no end date, so the annual review is worked out from the start (and doesn't replace a saved one). */
  annualReviewDerived?: boolean;
  /**
   * The existing student's own IEP, kept because it is newer than the file's (a new IEP was saved after the one in
   * the file ended), so the dates moved from the file don't replace it.
   */
  savedIep?: Pick<StudentIep, 'iepDate' | 'annualReviewDate'>;
  goals: ImportGoal[];
}

export interface ImportPreview {
  students: ImportStudent[];
  /** Rows that were skipped, and why. */
  warnings: string[];
}

// --- Columns ---

type Column = 'name' | 'iepDate' | 'annualReviewDate' | 'reevaluationDate' | 'service' | 'goals';
// Tried in order; the first that matches a heading wins. Goals come before the date columns so "Annual Goals" is
// read as goals, but a heading with "date" in it ("Goal Review Date") is still a date.
const COLUMN_PATTERNS: [Column, RegExp][] = [
  ['reevaluationDate', /re-?eval|triennial|3[- ]?year/i],
  ['goals', /^(?!.*\bdates?\b).*(goal|objective)/i],
  ['annualReviewDate', /\bend\b|annual|review|expir|due/i],
  ['iepDate', /start|begin|iep date|meeting date|initiat/i],
  ['service', /service|minutes/i],
  // "Student ID", "Student #" or "Student Number" is not the name.
  ['name', /name|^(?!.*(\b(id|no|num|number|grade|dob|birth|school)\b|#)).*student/i],
];

/** Which column holds what, from the header row. Goals can be spread over several columns. */
function findColumns(header: CellValue[]): Map<Column, number[]> {
  const columns = new Map<Column, number[]>();
  // A "Student Name" or "Name" heading is the name column even after a bare "Student" heading (but not, say, a
  // later "Case Manager Name").
  let nameSaysName = false;
  header.forEach((cell, index) => {
    const text = String(cell ?? '').trim();
    if (!text) return;
    const match = COLUMN_PATTERNS.find(([, pattern]) => pattern.test(text));
    if (!match) return;
    const [column] = match;
    if (column === 'name') {
      const saysName = /^(student'?s?\s*)?(full\s*)?name$/i.test(text);
      if (columns.has('name') && (nameSaysName || !saysName)) return;
      nameSaysName = saysName;
      columns.set('name', [index]);
      return;
    }
    if (column !== 'goals' && columns.has(column)) return;
    columns.set(column, [...(columns.get(column) ?? []), index]);
  });
  return columns;
}

// --- Values ---

const pad = (n: number) => String(n).padStart(2, '0');

/** A two-digit year: 69-99 is 19xx, 00-68 is 20xx (so 99 is 1999, not 2099). */
const twoDigitYear = (yy: number) => (yy >= 69 ? 1900 + yy : 2000 + yy);

/** A date cell as YYYY-MM-DD: already that form (from an .xlsx), M/D/YYYY or M/D/YY, or a written date. */
export function parseDate(value: CellValue): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const text = String(value).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (m) return isRealDate(+m[1], +m[2], +m[3]) ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : undefined;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(text);
  if (m) {
    const year = m[3].length === 2 ? twoDigitYear(+m[3]) : +m[3];
    return isRealDate(year, +m[1], +m[2]) ? `${year}-${pad(+m[1])}-${pad(+m[2])}` : undefined;
  }
  // "1-Aug-26" or "29-Oct-2025": how Excel (en-US) saves a written date such as the sessions export's "Aug 1, 2026".
  m = /^(\d{1,2})-([a-z]{3,9})-(\d{2}|\d{4})$/i.exec(text);
  if (m) {
    const monthIndex = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    const fullYear = m[3].length === 2 ? twoDigitYear(+m[3]) : +m[3];
    return monthIndex >= 0 && isRealDate(fullYear, monthIndex + 1, +m[1]) ? `${fullYear}-${pad(monthIndex + 1)}-${pad(+m[1])}` : undefined;
  }
  // "Oct 29, 2025", "October 29 2025" or "29 Oct 2025": read here, since browsers parse written dates differently.
  m = /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(text) ?? null;
  const day = m ? +m[2] : 0;
  let month = m ? MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) : -1;
  let year = m ? +m[3] : 0;
  if (!m) {
    const dayFirst = /^(\d{1,2})\s+([a-z]{3,9})\.?,?\s+(\d{4})$/i.exec(text);
    if (!dayFirst) return undefined;
    month = MONTHS.indexOf(dayFirst[2].slice(0, 3).toLowerCase());
    year = +dayFirst[3];
    return month >= 0 && isRealDate(year, month + 1, +dayFirst[1]) ? `${year}-${pad(month + 1)}-${pad(+dayFirst[1])}` : undefined;
  }
  return month >= 0 && isRealDate(year, month + 1, day) ? `${year}-${pad(month + 1)}-${pad(day)}` : undefined;
}

/**
 * The most of one piece of imported text (a goal, a service description, a PDF line) that the wording heuristics
 * read. Many of them search with unanchored patterns (/\d+\s+…/) whose time grows with the square of a run of
 * digits or spaces, so a cell or PDF line holding a long run would freeze the page while it imports. The longest
 * goal in the built-in goal bank is under 500 characters, so this leaves ample room for any real text. Only the
 * reading is limited: the goal itself is kept in full.
 */
export const MAX_TEXT_READ = 2_000;
const readable = (text: string) => (text.length > MAX_TEXT_READ ? text.slice(0, MAX_TEXT_READ) : text);

/** The first "N min/week|month|year" in a service description ("120 min/month Related + 240 min/year …"). */
export function parseService(value: CellValue): Pick<StudentIep, 'serviceMinutes' | 'servicePer'> {
  const m = /(\d+)\s*(?:min(?:ute)?s?)\.?\s*(?:\/|per|a|each)\s*(week|wk|month|mo|year|yr)/i.exec(readable(String(value ?? '')));
  if (!m) return {};
  const unit = m[2].toLowerCase();
  const per: ServicePer = unit.startsWith('w') ? 'week' : unit.startsWith('m') ? 'month' : 'year';
  return { serviceMinutes: Number(m[1]), servicePer: per };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A year less a day after a date (YYYY-MM-DD): an IEP starting 29 Oct 2025 runs to 28 Oct 2026. */
export function yearLessADay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  // A year on, as the same day of the month (29 Feb gives 1 Mar), then a day back.
  const end = new Date(Date.UTC(y + 1, m - 1, d - 1));
  return end.toISOString().slice(0, 10);
}

const dayAfter = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};

/** Today as YYYY-MM-DD on this device. */
const localToday = (now: Date) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

/**
 * IEP dates moved to the current IEP year. A file such as an IEP at a Glance can hold last year's IEP: once its
 * end date has passed, the next IEP started the day after, and its annual review is due a year less a day later.
 * Students whose IEP hasn't ended are left as they are. Re-evaluation dates aren't moved.
 */
export function moveIepToCurrentYear(students: ImportStudent[], now = new Date()): ImportStudent[] {
  const today = localToday(now);
  return students.map(s => {
    let { iepDate, annualReviewDate } = s.iep;
    if (!annualReviewDate || !/^\d{4}-\d{2}-\d{2}$/.test(annualReviewDate) || annualReviewDate >= today) return s;
    const startYear = Number(annualReviewDate.slice(0, 4));
    if (!Number.isFinite(startYear) || startYear < 1970 || startYear > 2100) return s;
    let steps = 0;
    while (annualReviewDate < today && steps < 50) {
      iepDate = dayAfter(annualReviewDate);
      annualReviewDate = yearLessADay(iepDate);
      steps++;
    }
    return { ...s, iepFromFile: s.iep, iep: { ...s.iep, iepDate, annualReviewDate } };
  });
}

/** "by Oct 2026" in a goal as the last day of that month. */
export function goalTargetDate(text: string): string | undefined {
  const m = /\bby\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/i.exec(text);
  if (!m) return undefined;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  const year = Number(m[2]);
  return `${year}-${pad(month + 1)}-${pad(new Date(year, month + 1, 0).getDate())}`;
}

// --- Goals ---

/** One goal per " | " (or line) in a goal cell, without labels such as "Goal 2:" or "Speech:" (kept as the area). */
export function splitGoals(cell: CellValue): { area?: string; text: string }[] {
  // Split on the bar alone, not /\s*\|\s*/: that pattern rescans a run of spaces from each of its positions, which
  // takes time growing with the square of the run. The spaces around a bar are trimmed off each part below.
  return String(cell ?? '')
    .split(/\||\r?\n+/)
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const label = /^([A-Za-z][A-Za-z0-9 &/-]{0,30}?)\s*:\s+(?=\S)/.exec(part);
      if (!label) return { text: part };
      // Without a leading list letter ("Language: a. Given …").
      const text = part.slice(label[0].length).trim().replace(/^[a-h][.)]\s+/, '');
      return /^goal\s*\d*$/i.test(label[1]) ? { text } : { area: label[1].trim(), text };
    })
    .filter(goal => goal.text.length > 0);
}

const has = (text: string, ...patterns: RegExp[]) => patterns.some(p => p.test(text));
const FUNCTION_WORDS = /\b(request|reject|protest|comment|greet|socializ|share info|information exchange|info exchange|ask|answer|direct attention|regulat)/g;

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/**
 * Lower case, with numbers written as words as digits ("at least two functions" → "at least 2 functions"), and at
 * most MAX_TEXT_READ characters long: every wording heuristic for goals reads this.
 */
const forMatching = (text: string) => readable(text).toLowerCase()
  .replace(new RegExp(`\\b(${NUMBER_WORDS.join('|')})\\b(?=\\s+(?:different|new|times?|functions|instances|opportunities|trials)\\b)`, 'g'), w => String(NUMBER_WORDS.indexOf(w)));

/** How many communicative functions a goal asks for ("at least 4 functions", "2 different functions", "3 purposes", "3 intents"). */
const functionCount = (t: string) => {
  // The same matches as before ("3 social functions", "2 (spoken or signed) different functions"), written so no two
  // neighbouring parts can match the same characters: the number starts at a digit run's start, is followed by
  // exactly one whitespace character, and the words between it and "functions" take any further whitespace. A long
  // run of spaces or digits then can't make this backtrack over the text again and again.
  const m = /(?<!\d)(\d+)\s(?:\s*\([a-z\s]*\)\s*(?:(?:different|new|language|communicative|communication)\s+)*|[a-z\s]*)(?:functions|purposes|intents)\b/.exec(t)
    ?? /at least (\d+) (?:different )?(?:language |communicative |communication )?(?:functions|purposes|intents)/.exec(t);
  return m ? Number(m[1]) : null;
};

/**
 * Wording that names communicative functions as what is measured ("a variety of communicative functions",
 * "communication functions beyond requesting", "communicative intents"), even when the goal also gives a number of
 * times: those goals are about which functions the student uses.
 */
const FUNCTION_WORDING = /\b(?:communicat\w*|language|pragmatic)\s+(?:functions|intents)\b|\bfunctions of (?:communication|language)\b|\bvariety of (?:communicative |communication )?(?:functions|purposes|intents)\b/;
/** The function words a goal lists (requesting, commenting…), each counted once. */
const listedFunctions = (t: string) => new Set(t.match(FUNCTION_WORDS) ?? []).size;

/** "at least 5 times", "3 instances per session", "3 multiword utterances per session", "at least once". */
const timesCount = (t: string) => {
  // Counted per session or period ("in a 20-minute period", "3 times per day", "3 times per week"),
  // not once in each trial or task.
  const perPeriod = has(t, /\b(per|within|in|during) (a |an |each )?(session|\d+[- ]minute|period|observation|activity|day|week)/);
  if (/\bat least once\b/.test(t)) return perPeriod ? 1 : null;
  // "3times": PDFs sometimes run words together.
  const m = /(?:at least\s+)?(\d+)\s*(?:times?|instances|(?:multi-?word |novel |spontaneous )?(?:utterances|initiations|requests|comments))\b/.exec(t);
  return m && (perPeriod || /at least \d+\s*times/.test(t)) ? Number(m[1]) : null;
};

/** Infers the target word type for a VOCABULARY_GROWTH goal from its wording. */
export function vocabCategoryFor(text: string): Goal['wordCategory'] {
  const t = forMatching(text);
  const cats: NonNullable<Goal['wordCategory']>[] = [];
  if (/\b(verbs?|action words?)\b/.test(t)) cats.push('verb');
  if (/\bnouns?\b/.test(t)) cats.push('noun');
  if (/\b(descriptive words?|adjectives?|adverbs?|modifiers?)\b/.test(t)) cats.push('descriptive');
  if (/\b(prepositions?|location words?|spatial concepts?)\b/.test(t)) cats.push('preposition');
  if (/\bpronouns?\b/.test(t)) cats.push('pronoun');
  if (/\bcore (?:vocabulary )?words?\b/.test(t)) cats.push('core');
  return cats.length === 1 ? cats[0] : 'all';
}

const VOCAB_GROWTH_RE = /\b(add|acquire|learn|expand|build|grow|increase|use)\b[^.]{0,40}\b(?:at least\s+)?(\d{1,3})\s+(?:new|different|novel|unique|additional)\s+(?:expressive\s+|receptive\s+|functional\s+|core\s+)?(?:vocabulary\s+)?(words?|verbs?|action words?|nouns?|descriptive words?|adjectives?|adverbs?|prepositions?|location words?|pronouns?)\b/;

/** The goal type that fits what a goal measures, from its wording (and its label, such as "Speech"). */
export function classifyGoal(text: string, area = ''): { type: GoalType; wordCategory?: Goal['wordCategory'] } {
  const t = forMatching(text);
  const a = area.toLowerCase();
  const opportunities = has(t, /\d+\s+(?:out\s+)?of\s+\d+/, /\d+\s*\/\s*\d+\s+(?:opportunit|trials|attempts)/, /\d+\s*%/, /accuracy/);

  // Named as a GAS goal ("goal attainment scale", "attainment level", or "GAS" in capitals): the scale is what is
  // measured. The word "gas" in ordinary text ("signs such as gas, poison and exit") is not; nor is "GAS" in a goal
  // written all in capitals.
  const namesGas = /\bGAS\b/.test(text) && text !== text.toUpperCase();
  if (has(t, /\bgoal attainment scal|\battainment level\b/) || namesGas) return { type: 'GOAL_ATTAINMENT_SCALE' };
  if (has(t, /replacement (skill|behavior)/)) return { type: 'BEHAVIOR_ABC' };
  if (has(t, /\b(aggress|tantrum|elop|self-injur|hitting|kicking|disruptive|problem behavior)/) && has(t, /\b(reduce|decrease|no more than|fewer than)\b/)) {
    return { type: 'BEHAVIOR_FREQUENCY' };
  }
  if (has(t, /\b(on-task|off-task)\b/) && has(t, /interval/)) return { type: 'BEHAVIOR_INTERVAL' };
  // Not "feeding" alone: routines such as "play, feedings, diaper changes" are where a skill is practised.
  if (has(t, /\b(swallow|chew|bolus|oral intake|oral[- ]motor feeding|accept[a-z]* (?:\w+ )?(?:bites|textures|sips|foods?))/) || a.includes('feeding')) {
    return { type: 'FEEDING_SWALLOWING' };
  }
  if (has(t, /\b(stutter|disfluen|dysfluen|fluency|easy onset|fluent)/) || a.includes('fluency')) return { type: 'FLUENCY_SYLLABLE_STUTTER' };
  if (has(t, /(syllable deletion|consonant deletion|glottal replacement|fronting|stopping|cluster reduction|gliding|phonological process)/)) {
    return { type: 'PHONOLOGICAL_PROCESSES' };
  }
  const soundInSlashes = /(?:^|[\s(])\/[a-z]{1,3}\/(?=[\s,.)]|$)/;
  // Speech made clearer so a listener understands it ("improve their intelligibility so that the listener can
  // understand"), even when it names a breakdown: what is measured is how much is understood.
  if (a.includes('intelligib') || (has(t, /intelligib/) && has(t, /\blisteners? (?:can |could |will )?understand|\bunderstood by\b/) && !has(t, soundInSlashes))) {
    return { type: 'INTELLIGIBILITY' };
  }
  // A breakdown strategy (restating, volume, rate, articulation) is used or not at each breakdown.
  if (has(t, /breakdown|repair strateg/)) return { type: 'DISCRETE_TRIALS' };
  // Intelligibility measured as how much of the student's speech a listener understands ("understood by an
  // unfamiliar listener", "80% intelligible", "intelligibility of 75%"), not a sound target worked on to improve it.
  if (!has(t, /(?:^|[\s(])\/[a-z]{1,3}\/(?=[\s,.)]|$)|\baccuracy\b/)
    && has(t, /\d{1,3}\s*%\s*(?:intelligib|of (?:(?:his|her|their|the) )?(?:words|utterances|speech) (?:understood|intelligible))|intelligib\w*\s+(?:level\s+)?(?:of|at|to)\s+(?:at least\s+)?\d{1,3}\s*%|understood by (?:a |an |his |her |their |the )?(?:un)?familiar|intelligible to (?:a |an |his |her |their |the )?(?:un)?familiar/)) {
    return { type: 'INTELLIGIBILITY' };
  }
  // A sound in slashes (/s/), but not "he/she/they".
  if (has(t, /articulat|speech sounds?\b|(?:^|[\s(])\/[a-z]{1,3}\/(?=[\s,.)]|$)|multisyllabic|syllables within|intelligib/) || a === 'speech' || a === 'articulation') {
    return { type: 'ARTICULATION' };
  }
  // Mean length of utterance is measured from a language sample.
  if (has(t, /\bmlu\b|mean length of utterance/)) return { type: 'LANGUAGE_SAMPLE' };
  // Adding X new verbs / nouns / descriptive words / vocabulary words over time.
  if (VOCAB_GROWTH_RE.test(t) && !opportunities) return { type: 'VOCABULARY_GROWTH', wordCategory: vocabCategoryFor(text) };
  if (has(t, /\bstory\b|narrative|retell|literary elements|story grammar|story elements/)) return { type: 'STORY_ELEMENTS' };

  // Communication counted by function: a number of functions ("at least 3 functions", "3 different purposes"), wording
  // that names communicative functions (even with a number of times), or listed functions with no number of times.
  const functionsListed = listedFunctions(t);
  if (functionCount(t) !== null || has(t, FUNCTION_WORDING) || (has(t, /\bfunctions\b/) && functionsListed >= 2 && timesCount(t) === null)) {
    return { type: 'COMMUNICATION_FUNCTIONS' };
  }
  // A number of times per session or period.
  if (timesCount(t) !== null && !has(t, /\d+\s+(?:out\s+)?of\s+\d+/, /\d+\s*\/\s*\d+\s+(?:opportunit|trials|attempts)/)) return { type: 'BEHAVIOR_FREQUENCY' };
  if (has(t, /for (\d+) (?:consecutive )?minutes/) && !opportunities) return { type: 'BEHAVIOR_DURATION' };

  if (has(t, /\baac\b|device|voice[- ]output|switch|eye gaze|core board|speech[- ]generating|\bsgd\b|light-tech|high-tech|choice icon|picture exchange|\bpecs\b/) || a === 'aac') {
    return { type: 'AAC' };
  }
  if (has(t, /problem solv|reasoning|memory|recall|executive|attention to task/) || a.includes('problem solving') || a.includes('cogniti')) {
    return { type: opportunities ? 'DISCRETE_TRIALS' : 'COGNITIVE' };
  }
  // Grammar is expressive, even when the goal also asks to identify ("use present progressive -ing … identify verb").
  if (has(t, /verb tense|present progressive|past tense|\bplurals?\b|pronouns?\b|\barticles\b|\(-ing\)|possessive/)) return { type: 'LANGUAGE_EXPRESSION' };
  if (has(t, /\b(identify|answer[a-z]* (?:\S+ ){0,2}questions|follow(?:ing)? (?:\S+ )?directions|comprehen|understand|point to|receptive|vocabulary)/)) {
    return { type: 'LANGUAGE_COMPREHENSION' };
  }
  if (has(t, /\b(sentence|utterance|verb|tense|plural|pronoun|article|describe|label|grammar|morpholog|word combinations|phrases?)\b/) || a === 'language') {
    return { type: 'LANGUAGE_EXPRESSION' };
  }
  return { type: 'DISCRETE_TRIALS' };
}

/** Whether a behavior goal aims to raise or lower its count, time, or percentage; other types use their usual direction. */
export function goalDirectionFor(type: GoalType, text: string): TargetDirection | undefined {
  if (type === 'BEHAVIOR_ABC') {
    return /\b(replacement\s+(?:skill|behavior|response)|instead\s+of|use\s+(?:a\s+)?(?:coping|calm|break|functional|appropriate)\b|%[^.]{0,40}replacement)/i.test(text)
      ? 'increase'
      : 'decrease';
  }
  if (type === 'BEHAVIOR_INTERVAL') {
    const decrease = /\b(reduce|decrease|no more than|fewer than|off[- ]?task|disrupt|out[- ]?of[- ]?seat|calling out|elop|aggression)\b/i.test(text);
    const increase = /\b(on[- ]?task|engag(?:e|ed|ement)|appropriate\s+(?:play|behavior)|in[- ]?seat|attentive|participat|following\s+directions)\b/i.test(text);
    if (increase && !decrease) return 'increase';
    return 'decrease';
  }
  if (type !== 'BEHAVIOR_FREQUENCY' && type !== 'BEHAVIOR_DURATION' && type !== 'COMMUNICATION_COUNT' && type !== 'COMMUNICATION_DURATION') return undefined;
  return /\b(reduce|decrease|no more than|fewer than)\b/i.test(text) ? 'decrease' : 'increase';
}

/** The last match of a pattern in a goal's wording: the target is the number it is working toward ("currently at
 * 40%, will increase to 80%" targets 80), not where it starts. */
const lastMatch = (pattern: RegExp, text: string) => {
  const matches = [...text.matchAll(pattern)];
  return matches.length ? matches[matches.length - 1] : null;
};

/** The goal's target in its type's measure: a percentage, a count, a number of functions, minutes or a 1-5 rating. */
export function goalTarget(type: GoalType, text: string): number {
  const t = forMatching(text);
  switch (type) {
    case 'GOAL_ATTAINMENT_SCALE':
      // The target is the expected level, 0 — never a percentage.
      return 0;
    case 'COMMUNICATION_FUNCTIONS': {
      // The number of functions asked for, else the number listed ("requesting, commenting, protesting" = 3), else 2.
      const listed = listedFunctions(t);
      return Math.min(COMMUNICATION_FUNCTIONS.length, functionCount(t) ?? (listed >= 2 ? listed : 2));
    }
    case 'COMMUNICATION_COUNT':
    case 'BEHAVIOR_FREQUENCY': {
      if (/\b(no more than|fewer than|reduce|decrease)\b/.test(t)) {
        const m = /(?:no more than|fewer than|to)\s+(\d+)/.exec(t);
        return m ? Number(m[1]) : 2;
      }
      return timesCount(t) ?? 3;
    }
    case 'COMMUNICATION_DURATION':
    case 'BEHAVIOR_DURATION': {
      const m = /for (\d+) (?:consecutive )?minutes/.exec(t);
      return m ? Number(m[1]) : 5;
    }
    case 'RESPONSE_TIME': {
      // "within 5 seconds"; 5 when the text gives no time.
      const m = /within (?:an average of )?(\d+) seconds/.exec(t);
      return m ? Number(m[1]) : 5;
    }
    case 'QUALITATIVE_OBSERVATION':
    case 'COGNITIVE':
      return 4;
    case 'LANGUAGE_SAMPLE': {
      // "an MLU of 3.5", "mean length of utterance to 4 morphemes"; 3 when the text gives no length.
      const m = /(?:\bmlu\b|mean length of utterance)[^0-9.]{0,40}(\d+(?:\.\d+)?)/.exec(t);
      return m ? Math.min(50, Number(m[1])) : 3;
    }
    case 'VOCABULARY_GROWTH': {
      const m = VOCAB_GROWTH_RE.exec(t)
        ?? /(\d{1,3})\s+(?:new|different|novel|unique|additional)?\s*(?:expressive\s+|receptive\s+|core\s+)?(?:vocabulary\s+)?(?:words?|verbs?|action words?|nouns?|descriptive words?|adjectives?|adverbs?|prepositions?|location words?|pronouns?)\b/.exec(t);
      const num = m ? Number(m[2] ?? m[1]) : 15;
      return Number.isFinite(num) && num > 0 ? Math.min(1000, num) : 15;
    }
    default: {
      const percent = lastMatch(/(\d{1,3})\s*%/g, t);
      if (percent) return Math.min(100, Number(percent[1]));
      const ratio = lastMatch(/(\d+)\s+(?:out\s+)?of\s+(\d+)/g, t);
      if (ratio && Number(ratio[2]) > 0 && Number(ratio[1]) <= Number(ratio[2])) return Math.round((Number(ratio[1]) / Number(ratio[2])) * 100);
      const trials = lastMatch(/(\d+)\s*\/\s*(\d+)\s+(?:trials|opportunit|attempts)/g, t);
      if (trials && Number(trials[2]) > 0 && Number(trials[1]) <= Number(trials[2])) return Math.round((Number(trials[1]) / Number(trials[2])) * 100);
      return 80;
    }
  }
}

const INTRO = /^(given|when|during|following|after|while|using|with|in|at|on|across|by)\b/i;
const MAX_NAME = 60;

/** A short name for a goal: what the student will do, without the conditions before it or the criteria after. */
export function goalName(text: string): string {
  // Without list markers ("i. … ii. … iii. and …").
  let s = text.replace(/\b(?:i{1,3}|iv|vi{0,3})\.\s+/g, '').replace(/\s+/g, ' ').replace(/,\s*(?:and\s+)?(?=,)/g, '').trim();
  const will = /\bwill:?\s+(?:i\.\s*)?(.*)$/i.exec(s);
  if (will) s = will[1];
  else {
    s = s.replace(/^by\s+[a-z]+\.?\s+\d{4},?\s*/i, '');
    // "Given unrestricted AAC access, modeling, and 10s wait-time, use …": the conditions end where the list does.
    const parts = s.split(/,\s+/);
    if (parts.length > 1 && INTRO.test(parts[0])) {
      // The list of conditions ends with its "and …" item when there is one among the first few parts.
      const last = parts.slice(1, 5).findIndex(p => /^(and|or)\b/i.test(p));
      s = parts.slice(last >= 0 && last + 2 < parts.length ? last + 2 : 1).join(', ');
    }
  }
  const full = s;
  s = s
    .split(/,?\s+(?:as measured|with \d+\s*%|in \d+\s+(?:out\s+)?of\s+\d+|in \d+\s*%|across \d+|over \d+|over \d+\s*%|by (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{4}|given\b|during a \d+|within a \d+|at least \d+ times)/i)[0]
    .replace(/^(independently|appropriately|accurately)\s+/i, '')
    .replace(/^demonstrate (?:an |the )?ability to\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s,.;:]+$/, '');
  // Too little left without the criteria ("Communicate"): keep the wording up to the length limit instead.
  if (s.split(' ').length < 3) s = full.replace(/^(independently|appropriately|accurately)\s+/i, '').replace(/[\s,.;:]+$/, '');
  if (s.length > MAX_NAME) s = `${s.slice(0, MAX_NAME).replace(/\s+\S*$/, '').replace(/[\s,;(]+$/, '')}…`;
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Goal';
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// --- Reading the sheet ---

/**
 * The students in a spreadsheet's rows. The header row is the first one with a column for the student's name;
 * rows without a name are skipped.
 */
export function readStudentRows(rows: CellValue[][]): ImportPreview {
  const headerIndex = rows.slice(0, 10).findIndex(row => findColumns(row).has('name'));
  if (headerIndex < 0) throw new Error('No "Student Name" column was found. The first row should have column headings, such as Student Name, IEP Start Date, IEP End Date and Goals.');
  const columns = findColumns(rows[headerIndex]);
  const cell = (row: CellValue[], column: Column) => { const index = columns.get(column)?.[0]; return index === undefined ? null : row[index] ?? null; };

  const students: ImportStudent[] = [];
  const warnings: string[] = [];
  rows.slice(headerIndex + 1).forEach((row, i) => {
    const rowNumber = headerIndex + i + 2;
    if (!row.some(value => value !== null && String(value).trim() !== '')) return;
    const name = String(cell(row, 'name') ?? '').replace(/\s+/g, ' ').trim();
    if (!name) { warnings.push(`Row ${rowNumber} was skipped: it has no student name.`); return; }

    const start = parseDate(cell(row, 'iepDate'));
    const end = parseDate(cell(row, 'annualReviewDate'));
    const reevaluation = parseDate(cell(row, 'reevaluationDate'));
    // Without an end date, the annual review is a year less a day after the IEP started.
    const annualReview = end ?? (start ? yearLessADay(start) : undefined);
    const iep: StudentIep = {
      ...(start ? { iepDate: start } : {}),
      ...(annualReview ? { annualReviewDate: annualReview } : {}),
      ...(reevaluation ? { reevaluationDate: reevaluation } : {}),
      ...parseService(cell(row, 'service')),
    };
    const goalTexts = (columns.get('goals') ?? []).flatMap(index => splitGoals(row[index] ?? null));
    const names = new Map<string, number>();
    const goals = goalTexts.map(({ area, text }): ImportGoal => {
      const { type, wordCategory } = classifyGoal(text, area);
      const direction = goalDirectionFor(type, text);
      let goalNameText = goalName(text);
      const seen = names.get(goalNameText) ?? 0;
      names.set(goalNameText, seen + 1);
      if (seen) goalNameText = `${goalNameText} (${seen + 1})`;
      return {
        name: goalNameText, smartGoal: text, type, target: goalTarget(type, text),
        ...(direction ? { direction } : {}),
        ...(wordCategory ? { wordCategory } : {}),
        // A goal without "by <month>" gets the annual review date when saved, from the IEP dates actually used.
        ...(goalTargetDate(text) ? { targetDate: goalTargetDate(text) } : {}),
      };
    });
    students.push({ row: rowNumber, name, iep, goals, ...(!end && annualReview ? { annualReviewDerived: true } : {}) });
  });

  // Two rows with the same name are different students: the later ones are numbered so they can be told apart.
  const counts = new Map<string, number>();
  for (const s of students) {
    const key = normalize(s.name);
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    if (n > 1) s.name = `${s.name} (${n})`;
  }
  return { students, warnings };
}

// --- IEP at a Glance PDF ---

const PDF_HEADINGS = ['Student Name', 'IEP Start Date', 'IEP End Date', 'Re-evaluation Date', 'Service Time(s)', 'Goals'];
/** Page headers and footers, and the form's other sections, which aren't imported. */
const PDF_SKIP = /^(iep at a glance|student information:?|©|slp ?toolkit$)|copyright \d{4}|\bpage \d+ of \d+$/i;
const PDF_SECTION_END = /^(this student has|testing accommodations|classroom accommodations|equipment needed|case manager|accommodations|notes?:)/i;

/**
 * The students in an "IEP at a Glance" PDF (one student per page or two, as SLP Toolkit makes them), as rows
 * with the same headings as the spreadsheet, so they're read the same way. Each student starts at "Name:".
 */
export function iepGlanceRows(pages: string[][]): CellValue[][] {
  const lines = pages.flat().map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l && !PDF_SKIP.test(l));
  type Entry = { name: string; start: string; end: string; reeval: string; service: string; goals: string[] };
  const entries: Entry[] = [];
  let current: Entry | null = null;
  let inGoals = false;
  // A field's value runs up to the next label on the same line ("Name: … Eligibility: …"). The lookahead for that
  // label scans to the end of the line after every label-like word, so only the first MAX_TEXT_READ characters of
  // a line are read: a form's line is far shorter, and a longer one would otherwise freeze the page.
  const field = (line: string, label: RegExp) => {
    const m = new RegExp(`(?:${label.source})\\s*:?\\s*(.*?)(?=\\s+(?:eligibility|iep start date|iep end date|annual review|re-?evaluation|triennial|case manager|grade|school|dob|date of birth)\\b.*:|$)`, 'i').exec(readable(line));
    return m ? m[1].trim() : null;
  };

  for (const line of lines) {
    const name = /^(?:student )?name\s*:/i.test(line) ? field(line, /^(?:student )?name/) : null;
    if (name !== null) {
      current = { name, start: '', end: '', reeval: '', service: '', goals: [] };
      entries.push(current);
      inGoals = false;
      continue;
    }
    if (!current) continue;
    if (inGoals) {
      if (PDF_SECTION_END.test(line)) { inGoals = false; continue; }
      // "2. …" starts the next goal (only the next number, so a wrapped "2026." isn't taken for one).
      const item = /^(\d{1,2})[.)]\s+(.*)$/.exec(line);
      if (item && Number(item[1]) === current.goals.length + 1) { current.goals.push(item[2]); continue; }
      if (current.goals.length === 0) { current.goals.push(line); continue; }
      const last = current.goals.length - 1;
      // A word broken over two lines with a hyphen ("computer-" / "generated") keeps the hyphen, without a space.
      current.goals[last] += /-$/.test(current.goals[last]) ? line : ` ${line}`;
      continue;
    }
    const start = field(line, /iep start date|start date|iep date|meeting date/);
    if (start !== null && /start|iep date|meeting/i.test(line)) current.start ||= start;
    const end = field(line, /iep end date|end date|annual review(?: date)?/);
    if (end !== null) current.end ||= end;
    const reeval = field(line, /re-?evaluation(?: date)?|triennial(?: date)?/);
    if (reeval !== null) current.reeval ||= reeval;
    const service = /^service(?: time)?(?:\(s\))?s?\s*:\s*(.*)$/i.exec(line);
    if (service) current.service = service[1].trim();
    const goals = /^goals?\s*:\s*(.*)$/i.exec(line);
    if (goals) { inGoals = true; if (goals[1]) current.goals.push(goals[1].replace(/^1[.)]\s+/, '')); }
  }
  return [PDF_HEADINGS, ...entries.map(e => [e.name, e.start, e.end, e.reeval, e.service, e.goals.join(' | ')])];
}

/**
 * Links each imported student to an existing student with the same name (when exactly one has it), and marks the
 * goals that student already has (same goal text) so they aren't added twice.
 */
export function matchExistingStudents(students: ImportStudent[], existing: Pick<Student, 'id' | 'name' | 'goals' | 'iep'>[]): ImportStudent[] {
  return students.map(s => {
    const match = findExistingStudent(s, existing);
    if (!match) return { ...s, existingId: undefined, existingName: undefined, savedIep: undefined, goals: s.goals.map(g => ({ ...g, duplicate: false })) };
    const known = (match.goals ?? []).map(g => g.smartGoal ?? '');
    // The student already has an IEP that started after the file's one (a new IEP saved since): keep it rather
    // than the dates moved from the file, which are only a guess at it.
    const saved = match.iep?.iepDate;
    const fileStart = s.iepFromFile?.iepDate ?? s.iepFromFile?.annualReviewDate;
    const keepSaved = !!saved && !!fileStart && saved > fileStart && saved !== s.iep.iepDate;
    return {
      ...s,
      existingId: match.id,
      existingName: normalize(match.name) === normalize(s.name) ? undefined : match.name,
      savedIep: keepSaved ? { iepDate: saved, ...(match.iep?.annualReviewDate ? { annualReviewDate: match.iep.annualReviewDate } : {}) } : undefined,
      goals: s.goals.map(g => ({ ...g, duplicate: known.some(k => normalize(k) === normalize(g.smartGoal) || goalSimilarity(k, g.smartGoal) >= SAME_GOAL) })),
    };
  });
}

/**
 * The existing student a row is for: the one with the same name, or else the one whose name starts the same way
 * ("Sam (SJ)" for "Sam (SJ) Pemberton", "Nora (2)" for "Nora Lindqvist") and whose IEP started the same day
 * (or, failing that, the only one with a newer IEP saved, up to two years after the file's).
 */
function findExistingStudent<T extends Pick<Student, 'name' | 'iep'>>(s: ImportStudent, existing: T[]): T | undefined {
  const exact = existing.filter(e => normalize(e.name) === normalize(s.name));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1 || !s.iep.iepDate) return undefined;
  const words = (name: string) => normalize(name.replace(/\s*\(\d+\)$/, '')).split(' ');
  const startsLike = (a: string[], b: string[]) => a.length <= b.length && a.every((w, i) => w === b[i]);
  const mine = words(s.name);
  // The IEP start in the file or, when it was moved to the current year, the moved one (either may be stored).
  const starts = [s.iep.iepDate, s.iepFromFile?.iepDate];
  const named = existing.filter(e => !!e.iep?.iepDate && (startsLike(words(e.name), mine) || startsLike(mine, words(e.name))));
  const sameStart = named.filter(e => starts.includes(e.iep!.iepDate));
  if (sameStart.length) return sameStart.length === 1 ? sameStart[0] : undefined;
  // Or the one whose saved IEP started after the file's, within two years: a new IEP saved since the file was made.
  const fileStart = s.iepFromFile?.iepDate ?? s.iep.iepDate;
  const [y, m, d] = fileStart.split('-');
  const twoYearsOn = `${Number(y) + 2}-${m}-${d}`;
  const newer = named.filter(e => e.iep!.iepDate! > fileStart && e.iep!.iepDate! <= twoYearsOn);
  return newer.length === 1 ? newer[0] : undefined;
}

/** Goals with this much of the shorter one's wording in common are the same goal, written out more or less fully. */
const SAME_GOAL = 0.78;

/** The share of the shorter goal's words (3 letters or more) that are also in the other one. */
export function goalSimilarity(a: string, b: string): number {
  const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length >= 3));
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let shared = 0;
  A.forEach(w => { if (B.has(w)) shared++; });
  return shared / Math.min(A.size, B.size);
}

/**
 * The IEP details a student ends up with: the file's (or the dates moved from it) over what is saved, except an
 * annual review the file doesn't give (worked out from its start) and a newer IEP already saved, which are kept.
 */
export function importedIep(s: Pick<ImportStudent, 'iep' | 'annualReviewDerived' | 'savedIep'>, current?: StudentIep): StudentIep {
  const iep: StudentIep = { ...current, ...s.iep };
  // A student whose IEP was edited in the app has a list of services, which replaces the single minutes line: the
  // spreadsheet's minutes (Related Service) go into that list, and the other services stay as they are.
  if (s.iep.serviceMinutes && current?.services?.length) {
    const related = { type: 'related' as const, minutes: s.iep.serviceMinutes, per: s.iep.servicePer ?? 'week' };
    iep.services = current.services.some(line => line.type === 'related')
      ? current.services.map(line => (line.type === 'related' ? related : line))
      : [related, ...current.services];
  }
  if (s.annualReviewDerived && current?.annualReviewDate) iep.annualReviewDate = current.annualReviewDate;
  if (s.savedIep) {
    iep.iepDate = s.savedIep.iepDate;
    if (s.savedIep.annualReviewDate) iep.annualReviewDate = s.savedIep.annualReviewDate;
    else delete iep.annualReviewDate;
  }
  return iep;
}

/** A goal without its own target date ("by Oct 2026") gets the IEP's annual review date. */
const toGoal = (g: ImportGoal, iep: StudentIep): Goal => {
  const targetDate = g.targetDate ?? iep.annualReviewDate;
  return {
    id: generateUUID(),
    name: g.name,
    type: g.type,
    smartGoal: g.smartGoal,
    sessionTargetValue: g.target,
    ...(g.direction ? { targetDirection: g.direction } : {}),
    ...(g.wordCategory ? { wordCategory: g.wordCategory } : {}),
    ...(targetDate ? { targetDate } : {}),
  };
};

/**
 * The student list after the import: new students added; existing ones given the IEP details from the
 * spreadsheet (what it leaves blank is kept, see importedIep) and the goals they don't already have.
 */
export function applyStudentImport(existing: Student[], students: ImportStudent[], userId: string, now = new Date()): { students: Student[]; added: number; updated: number; goals: number } {
  const stamp = now.toISOString();
  const byId = new Map(existing.map(s => [s.id, s]));
  let added = 0, updated = 0, goals = 0;
  const created: Student[] = [];
  for (const s of students) {
    const current = s.existingId ? byId.get(s.existingId) : undefined;
    const iep = importedIep(s, current?.iep);
    const newGoals = s.goals.filter(g => !g.duplicate).map(g => toGoal(g, iep));
    goals += newGoals.length;
    if (current) {
      byId.set(current.id, { ...current, iep, goals: [...(current.goals ?? []), ...newGoals], updatedAt: stamp });
      updated++;
    } else {
      created.push({ id: generateUUID(), name: s.name, goals: newGoals, iep, createdAt: stamp, updatedAt: stamp, userId, isArchived: false });
      added++;
    }
  }
  return { students: [...existing.map(s => byId.get(s.id)!), ...created], added, updated, goals };
}
