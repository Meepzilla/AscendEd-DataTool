// Intelligibility goals: how much of the student's speech a listener understands. In a session the clinician (or the
// listener) marks each word or utterance as understood, partly understood or not understood, and the measure is the
// share fully understood: understood ÷ (understood + partly + not understood) × 100. Partly understood counts as not
// understood, the way approximate responses count as not correct elsewhere.
//
// Intelligibility depends on what is judged (words or utterances), who listens (familiar or unfamiliar) and the speech
// task (words, sentences or conversation). Each session stores the ones that were changed in Data Entry; the rest
// follow the goal statement (an "unfamiliar listener" goal starts each session with an unfamiliar listener), so a
// session always says how it was measured without the goal needing its own settings.

import { fillBlanks } from './goal-blanks';

export type IntelligibilityUnit = 'words' | 'utterances';
export type IntelligibilityListener = 'familiar' | 'unfamiliar';
export type IntelligibilityTask = 'words' | 'sentences' | 'conversation';

export const INTELLIGIBILITY_UNITS: { value: IntelligibilityUnit; label: string }[] = [
  { value: 'words', label: 'Words' },
  { value: 'utterances', label: 'Utterances' },
];
export const INTELLIGIBILITY_LISTENERS: { value: IntelligibilityListener; label: string }[] = [
  { value: 'familiar', label: 'Familiar' },
  { value: 'unfamiliar', label: 'Unfamiliar' },
];
export const INTELLIGIBILITY_TASKS: { value: IntelligibilityTask; label: string }[] = [
  { value: 'words', label: 'Single words' },
  { value: 'sentences', label: 'Sentences' },
  { value: 'conversation', label: 'Conversation' },
];

/** The counted fields, in the order Data Entry shows them. */
export const INTELLIGIBILITY_COUNTS = ['understood', 'partlyUnderstood', 'notUnderstood'] as const;

export interface IntelligibilitySettings {
  unit: IntelligibilityUnit;
  listener: IntelligibilityListener;
  task: IntelligibilityTask;
}

/** The goal text the settings are read from. */
export interface IntelligibilityGoalLike {
  name?: string;
  smartGoal?: string;
  blankFills?: string[];
}

// The goal text with its blanks filled (a "___ listeners" blank filled in as "unfamiliar" counts), and words like
// "multi-word" or "two-word" left out: they describe the length of what is said, not judging single words.
const goalText = (goal: IntelligibilityGoalLike | null | undefined) =>
  `${goal?.name ?? ''} ${goal?.smartGoal ? fillBlanks(goal.smartGoal, goal) : ''}`
    .toLowerCase()
    .replace(/\b(?:multi|two|three|four|2|3|4)[- ]words?\b/g, ' ');

/** What the goal statement says: words or utterances, which listener, and the speech task. */
export function goalIntelligibilitySettings(goal: IntelligibilityGoalLike | null | undefined): IntelligibilitySettings {
  const text = goalText(goal);
  const listener: IntelligibilityListener = /\bunfamiliar\b|\bnew listeners?\b|\bstrangers?\b/.test(text) ? 'unfamiliar' : 'familiar';
  const task: IntelligibilityTask = /\bconversation|\bdiscourse\b|\bspontaneous speech\b|\bnarrativ/.test(text)
    ? 'conversation'
    // "Sentence complexity" or "sentence length" describes what is said, not a sentence-level task.
    : /\bsentences?\b(?! (?:complexity|length|structure))|\bphrases?\b/.test(text) ? 'sentences'
      : /\bsingle[- ]words?\b|\bword[- ]level\b|\bpicture naming\b|\bwords? in isolation\b/.test(text) ? 'words' : 'conversation';
  const unit: IntelligibilityUnit = /\butterances?\b/.test(text) ? 'utterances' : task === 'words' || /\bwords?\b/.test(text) ? 'words' : 'utterances';
  return { unit, listener, task };
}

/** How a session was measured: what was chosen in Data Entry, else what the goal statement says. */
export function sessionIntelligibilitySettings(data: Record<string, any> | undefined, goal?: IntelligibilityGoalLike | null): IntelligibilitySettings {
  const fallback = goalIntelligibilitySettings(goal);
  return {
    unit: data?.unit === 'words' || data?.unit === 'utterances' ? data.unit : fallback.unit,
    listener: data?.listener === 'familiar' || data?.listener === 'unfamiliar' ? data.listener : fallback.listener,
    task: data?.task === 'words' || data?.task === 'sentences' || data?.task === 'conversation' ? data.task : fallback.task,
  };
}

/**
 * A judged count: a whole number of 0 or more. Booleans and other non-numbers are 0. The registry's responses (charts,
 * reports) use the same counts, so a fractional imported value can't chart as a percentage that Data Entry shows as N/A.
 */
export function intelligibilityCount(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}
const count = intelligibilityCount;

export interface IntelligibilitySummary {
  understood: number;
  partlyUnderstood: number;
  notUnderstood: number;
  total: number;
  /** Understood ÷ total × 100, or null when nothing was judged. */
  percent: number | null;
}

export function intelligibilitySummary(data: Record<string, any> | undefined): IntelligibilitySummary {
  const understood = count(data?.understood);
  const partlyUnderstood = count(data?.partlyUnderstood);
  const notUnderstood = count(data?.notUnderstood);
  const total = understood + partlyUnderstood + notUnderstood;
  return { understood, partlyUnderstood, notUnderstood, total, percent: total > 0 ? (understood / total) * 100 : null };
}

/** "word" / "words", "utterance" / "utterances". */
export function unitWord(unit: IntelligibilityUnit, n: number): string {
  const singular = unit === 'words' ? 'word' : 'utterance';
  return n === 1 ? singular : `${singular}s`;
}

const LISTENER_PHRASE: Record<IntelligibilityListener, string> = { familiar: 'a familiar listener', unfamiliar: 'an unfamiliar listener' };
const TASK_PHRASE: Record<IntelligibilityTask, string> = { words: 'single words', sentences: 'sentences', conversation: 'conversation' };

/** The result line under the counts: "75.0% of words understood (15/20) · familiar listener, conversation". */
export function intelligibilityResultText(data: Record<string, any> | undefined, goal?: IntelligibilityGoalLike | null): string {
  const s = intelligibilitySummary(data);
  const settings = sessionIntelligibilitySettings(data, goal);
  const context = `${settings.listener === 'familiar' ? 'familiar' : 'unfamiliar'} listener, ${TASK_PHRASE[settings.task]}`;
  if (s.total === 0) return `N/A (no ${settings.unit} judged yet) · ${context}`;
  const partly = s.partlyUnderstood ? `, ${s.partlyUnderstood} partly` : '';
  return `${s.percent!.toFixed(1)}% of ${settings.unit} understood (${s.understood}/${s.total}${partly}) · ${context}`;
}

/** A plain description of how a session was measured, for reports: "words judged by a familiar listener in conversation". */
export function settingsPhrase(settings: IntelligibilitySettings): string {
  return `${settings.unit} judged by ${LISTENER_PHRASE[settings.listener]} in ${TASK_PHRASE[settings.task]}`;
}

/** Whether the goal's data is entered as intelligibility. */
export function isIntelligibilityGoal(goal: { type?: string; dataCaptureType?: string } | null | undefined): boolean {
  return !!goal && (goal.dataCaptureType || goal.type) === 'INTELLIGIBILITY';
}

/**
 * A session's data with how it was measured written in. A setting left at the goal statement's default is otherwise
 * read from the goal each time, so editing the goal text would change how past sessions read; stamping the resolved
 * settings at save keeps them as they were measured. Data with nothing judged is left as it is.
 */
export function withIntelligibilitySettings(
  goal: (IntelligibilityGoalLike & { type?: string; dataCaptureType?: string }) | null | undefined,
  data: Record<string, any>,
): Record<string, any> {
  if (!isIntelligibilityGoal(goal) || intelligibilitySummary(data).total === 0) return data;
  return { ...data, ...sessionIntelligibilitySettings(data, goal) };
}

const round1 = (n: number) => Number(n.toFixed(1));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The report sentences for an intelligibility goal: what was judged in all, and, when sessions had both kinds of
 * listener, the average with each (intelligibility to unfamiliar listeners is usually the harder, more telling one).
 */
export function intelligibilitySentences(name: string, goal: IntelligibilityGoalLike | null | undefined, sessions: Record<string, any>[]): string[] {
  const judged = sessions.map(data => ({ s: intelligibilitySummary(data), settings: sessionIntelligibilitySettings(data, goal) })).filter(x => x.s.total > 0);
  if (!judged.length) return [];
  const lines: string[] = [];
  const units = new Set(judged.map(x => x.settings.unit));
  const understood = judged.reduce((sum, x) => sum + x.s.understood, 0);
  const partly = judged.reduce((sum, x) => sum + x.s.partlyUnderstood, 0);
  const total = judged.reduce((sum, x) => sum + x.s.total, 0);
  const what = units.size === 1 ? unitWord([...units][0], total) : 'words and utterances';
  const partlyText = partly ? `, ${partly} partly understood` : '';
  const tasks = [...new Set(judged.map(x => TASK_PHRASE[x.settings.task]))];
  const taskText = tasks.length === 1 ? ` in ${tasks[0]}` : ` across ${tasks.slice(0, -1).join(', ')} and ${tasks[tasks.length - 1]}`;
  lines.push(`Across all sessions, ${understood} of ${total} ${what} ${name} said${taskText} ${total === 1 ? 'was' : 'were'} fully understood${partlyText} (${round1((understood / total) * 100)}%).`);
  const byListener = (listener: IntelligibilityListener) => judged.filter(x => x.settings.listener === listener);
  const familiar = byListener('familiar');
  const unfamiliar = byListener('unfamiliar');
  if (familiar.length && unfamiliar.length) {
    const avg = (xs: typeof judged) => round1(xs.reduce((sum, x) => sum + x.s.percent!, 0) / xs.length);
    lines.push(`With familiar listeners, intelligibility averaged ${avg(familiar)}% (${plural(familiar.length, 'session')}); with unfamiliar listeners, ${avg(unfamiliar)}% (${plural(unfamiliar.length, 'session')}).`);
  } else {
    lines.push(`Speech was judged by ${LISTENER_PHRASE[judged[0].settings.listener]}${(familiar.length ? familiar : unfamiliar).length > 1 ? ' in every session' : ''}.`);
  }
  return lines;
}
