import type { Goal, SessionData } from './types';

// Vocabulary Growth goals: track new words a student adds to their expressive or receptive vocabulary
// over time (e.g., "add 15 new verbs", "add 20 new descriptive words", "add 25 new nouns", or
// "add 30 new words across word types").
//
// Each session stores the words logged in that session (`words: VocabWordEntry[]`), each with its
// word type (verb, noun, descriptive, preposition, pronoun, core, other) and whether it was prompted.
// Across sessions, unique unprompted words matching the goal's target word type accumulate toward the
// goal's target count (X new words).

export const VOCAB_WORD_CATEGORIES = [
  'verb',
  'noun',
  'descriptive',
  'preposition',
  'pronoun',
  'core',
  'other',
] as const;

export type VocabWordCategory = typeof VOCAB_WORD_CATEGORIES[number];
export type GoalWordCategory = 'all' | VocabWordCategory;

export const GOAL_WORD_CATEGORIES: readonly GoalWordCategory[] = ['all', ...VOCAB_WORD_CATEGORIES];

export interface VocabCategoryMeta {
  label: string;
  shortLabel: string;
  singular: string;
  plural: string;
  placeholder: string;
}

export const VOCAB_CATEGORY_META: Record<GoalWordCategory, VocabCategoryMeta> = {
  all: {
    label: 'All word types',
    shortLabel: 'All types',
    singular: 'word',
    plural: 'words',
    placeholder: 'e.g. jump, big, dog',
  },
  verb: {
    label: 'Verbs (action words)',
    shortLabel: 'Verb',
    singular: 'verb',
    plural: 'verbs',
    placeholder: 'e.g. jump, push, open',
  },
  noun: {
    label: 'Nouns (people, places, things)',
    shortLabel: 'Noun',
    singular: 'noun',
    plural: 'nouns',
    placeholder: 'e.g. dog, cup, park',
  },
  descriptive: {
    label: 'Descriptive words (adjectives / adverbs)',
    shortLabel: 'Descriptive',
    singular: 'descriptive word',
    plural: 'descriptive words',
    placeholder: 'e.g. big, soft, fast',
  },
  preposition: {
    label: 'Prepositions / location words',
    shortLabel: 'Preposition',
    singular: 'preposition',
    plural: 'prepositions',
    placeholder: 'e.g. in, under, behind',
  },
  pronoun: {
    label: 'Pronouns',
    shortLabel: 'Pronoun',
    singular: 'pronoun',
    plural: 'pronouns',
    placeholder: 'e.g. I, my, she, they',
  },
  core: {
    label: 'Core / social words',
    shortLabel: 'Core',
    singular: 'core word',
    plural: 'core words',
    placeholder: 'e.g. more, stop, help',
  },
  other: {
    label: 'Other words',
    shortLabel: 'Other',
    singular: 'word',
    plural: 'words',
    placeholder: 'e.g. because, again',
  },
};

export interface VocabWordEntry {
  word: string;
  category: VocabWordCategory;
  /** True when the word was produced with a model or prompt; false/omitted = spontaneous/independent. */
  prompted?: boolean;
}

/** A word counts as generalized once used unprompted in this many distinct sessions. */
export const VOCAB_GENERALIZED_SESSIONS = 3;
/** Guard against accidentally pasting a huge paragraph into a single session. */
export const MAX_WORDS_PER_SESSION = 200;

export function isVocabWordCategory(value: unknown): value is VocabWordCategory {
  return typeof value === 'string' && (VOCAB_WORD_CATEGORIES as readonly string[]).includes(value);
}

export function isGoalWordCategory(value: unknown): value is GoalWordCategory {
  return value === 'all' || isVocabWordCategory(value);
}

export function goalWordCategory(goal: Pick<Goal, 'wordCategory'> | null | undefined): GoalWordCategory {
  return isGoalWordCategory(goal?.wordCategory) ? goal!.wordCategory : 'all';
}

export function defaultEntryCategory(goal: Pick<Goal, 'wordCategory'> | null | undefined): VocabWordCategory {
  const cat = goalWordCategory(goal);
  return cat === 'all' ? 'other' : cat;
}

export function vocabUnitWord(category: GoalWordCategory, count: number): string {
  const meta = VOCAB_CATEGORY_META[category] ?? VOCAB_CATEGORY_META.all;
  return count === 1 ? meta.singular : meta.plural;
}

export function normalizeWordKey(word: string): string {
  return word.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function matchesGoalCategory(entryCategory: VocabWordCategory, targetCategory: GoalWordCategory): boolean {
  return targetCategory === 'all' || entryCategory === targetCategory;
}

/** Reads and sanitizes the word entries recorded in one session (deduplicated case-insensitively). */
export function sessionVocabWords(data: Record<string, any> = {}): VocabWordEntry[] {
  const raw = Array.isArray(data.words) ? data.words : [];
  const byKey = new Map<string, VocabWordEntry>();
  for (const item of raw) {
    if (!item) continue;
    let word = '';
    let category: VocabWordCategory = 'other';
    let prompted = false;
    if (typeof item === 'string') {
      word = item.trim().replace(/\s+/g, ' ');
    } else if (typeof item === 'object') {
      word = String((item as Record<string, unknown>).word ?? '').trim().replace(/\s+/g, ' ');
      category = isVocabWordCategory((item as Record<string, unknown>).category)
        ? ((item as Record<string, unknown>).category as VocabWordCategory)
        : 'other';
      prompted = Boolean((item as Record<string, unknown>).prompted);
    }
    if (!word) continue;
    const key = normalizeWordKey(word);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, prompted ? { word, category, prompted: true } : { word, category });
    } else if (existing.prompted && !prompted) {
      // Unprompted use in the same session supersedes prompted use.
      byKey.set(key, { word: existing.word, category: category !== 'other' ? category : existing.category });
    }
    if (byKey.size >= MAX_WORDS_PER_SESSION) break;
  }
  return [...byKey.values()];
}

/** Splits comma- or newline-separated input into clean individual word/phrase tokens. */
export function parseWordInput(input: string): string[] {
  return input
    .split(/[,\n;]+/)
    .map(part => part.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

/** Adds one or more words to a session's word list (updating category/prompted if already present). */
export function addVocabWords(
  data: Record<string, any>,
  rawInput: string,
  category: VocabWordCategory,
  prompted = false,
): Record<string, any> {
  const tokens = parseWordInput(rawInput);
  if (tokens.length === 0) return data;
  const list = sessionVocabWords(data);
  const indexByKey = new Map(list.map((w, i) => [normalizeWordKey(w.word), i]));
  for (const token of tokens) {
    const key = normalizeWordKey(token);
    const existingIdx = indexByKey.get(key);
    if (existingIdx !== undefined) {
      const prev = list[existingIdx];
      // Re-entering as unprompted upgrades a prompted entry; otherwise update category if requested.
      const nextPrompted = prompted && Boolean(prev.prompted);
      list[existingIdx] = nextPrompted
        ? { word: prev.word, category, prompted: true }
        : { word: prev.word, category };
    } else if (list.length < MAX_WORDS_PER_SESSION) {
      indexByKey.set(key, list.length);
      list.push(prompted ? { word: token, category, prompted: true } : { word: token, category });
    }
  }
  return { ...data, words: list };
}

/** Removes one word by index from a session's word list. */
export function removeVocabWord(data: Record<string, any>, index: number): Record<string, any> {
  const list = sessionVocabWords(data);
  if (index < 0 || index >= list.length) return data;
  return { ...data, words: list.filter((_, i) => i !== index) };
}

/** Toggles whether a word in the session was prompted or spontaneous/independent. */
export function toggleVocabWordPrompted(data: Record<string, any>, index: number): Record<string, any> {
  const list = sessionVocabWords(data);
  const item = list[index];
  if (!item) return data;
  const next: VocabWordEntry = item.prompted
    ? { word: item.word, category: item.category }
    : { word: item.word, category: item.category, prompted: true };
  const updated = [...list];
  updated[index] = next;
  return { ...data, words: updated };
}

/** Changes a word's category in the session. */
export function setVocabWordCategory(data: Record<string, any>, index: number, category: VocabWordCategory): Record<string, any> {
  const list = sessionVocabWords(data);
  const item = list[index];
  if (!item) return data;
  const updated = [...list];
  updated[index] = item.prompted ? { word: item.word, category, prompted: true } : { word: item.word, category };
  return { ...data, words: updated };
}

/** Single-session summary of vocabulary words logged for a goal. */
export function vocabularySessionSummary(
  goal: Pick<Goal, 'wordCategory'> | null | undefined,
  data: Record<string, any> = {},
) {
  const targetCat = goalWordCategory(goal);
  const all = sessionVocabWords(data);
  const matching = all.filter(w => matchesGoalCategory(w.category, targetCat));
  const unprompted = matching.filter(w => !w.prompted);
  const prompted = matching.filter(w => Boolean(w.prompted));
  const hasContent = all.length > 0 || data.recorded === true;
  return {
    all,
    matching,
    unprompted,
    prompted,
    unpromptedCount: unprompted.length,
    promptedCount: prompted.length,
    totalCount: matching.length,
    measure: hasContent ? unprompted.length : null,
  };
}

export interface VocabSessionPoint {
  sessionIndex: number;
  date: string;
  label: string;
  /** Unique matching unprompted words newly acquired in this session. */
  newWords: string[];
  /** Unique matching unprompted words used in this session that were already acquired earlier. */
  repeatWords: string[];
  /** Matching prompted words used in this session (not yet unprompted in this session). */
  promptedWords: string[];
  newCount: number;
  repeatCount: number;
  promptedCount: number;
  /** Running total of unique matching unprompted words acquired up to and including this session. */
  cumulativeTotal: number;
}

export interface VocabWordRecord {
  word: string;
  category: VocabWordCategory;
  firstSessionIndex: number;
  firstDate: string;
  sessionsUsed: number;
  unpromptedSessions: number;
  promptedSessions: number;
  acquired: boolean;
  generalized: boolean;
  matchesGoal: boolean;
  /**
   * Used unprompted in the goal's category at least once: the words the goal's total counts. `acquired` is any
   * unprompted use, in any category, so a word used as a noun but only prompted as a verb is acquired but doesn't
   * count toward a verb goal.
   */
  countsForGoal: boolean;
  /** Used unprompted in the goal's category in at least VOCAB_GENERALIZED_SESSIONS sessions. */
  generalizedForGoal: boolean;
}

export interface VocabCategoryBreakdown {
  category: VocabWordCategory;
  label: string;
  shortLabel: string;
  unprompted: number;
  promptedOnly: number;
  total: number;
}

export interface VocabularyGrowthHistory {
  targetCategory: GoalWordCategory;
  perSession: VocabSessionPoint[];
  /** Total unique matching unprompted words across all sessions. */
  totalUnique: number;
  /** Total unique matching words that have only been prompted so far. */
  totalPromptedOnly: number;
  /** Every unique word logged across all sessions, newest-acquired or alphabetically sorted. */
  wordBank: VocabWordRecord[];
  /** Breakdown of unique words across word types. */
  byCategory: VocabCategoryBreakdown[];
}

/**
 * Computes chronological cumulative vocabulary growth, per-session new vs. repeated words,
 * word-type breakdown, and a cumulative word bank across recorded sessions (oldest first).
 */
export function vocabularyGrowthHistory(
  goal: Pick<Goal, 'wordCategory'> | null | undefined,
  sessions: { date: string; label?: string; data: Record<string, any> }[],
): VocabularyGrowthHistory {
  const targetCategory = goalWordCategory(goal);
  const acquiredKeys = new Set<string>();
  /** Unprompted uses in the goal's category, per word. */
  const goalUnprompted = new Map<string, number>();
  const wordRecords = new Map<string, VocabWordRecord>();

  const perSession: VocabSessionPoint[] = sessions.map((s, idx) => {
    const entries = sessionVocabWords(s.data);
    const newWords: string[] = [];
    const repeatWords: string[] = [];
    const promptedWords: string[] = [];

    for (const entry of entries) {
      const key = normalizeWordKey(entry.word);
      const matches = matchesGoalCategory(entry.category, targetCategory);
      let rec = wordRecords.get(key);
      if (!rec) {
        rec = {
          word: entry.word,
          category: entry.category,
          firstSessionIndex: idx,
          firstDate: s.date,
          sessionsUsed: 0,
          unpromptedSessions: 0,
          promptedSessions: 0,
          acquired: false,
          generalized: false,
          matchesGoal: matches,
          countsForGoal: false,
          generalizedForGoal: false,
        };
        wordRecords.set(key, rec);
      } else {
        if (rec.category === 'other' && entry.category !== 'other') rec.category = entry.category;
        if (matches) rec.matchesGoal = true;
      }

      rec.sessionsUsed += 1;
      if (entry.prompted) {
        rec.promptedSessions += 1;
        if (matches) promptedWords.push(entry.word);
      } else {
        rec.unpromptedSessions += 1;
        rec.acquired = true;
        rec.generalized = rec.unpromptedSessions >= VOCAB_GENERALIZED_SESSIONS;
        if (matches) {
          goalUnprompted.set(key, (goalUnprompted.get(key) ?? 0) + 1);
          rec.countsForGoal = true;
          rec.generalizedForGoal = goalUnprompted.get(key)! >= VOCAB_GENERALIZED_SESSIONS;
          if (!acquiredKeys.has(key)) {
            acquiredKeys.add(key);
            newWords.push(entry.word);
          } else {
            repeatWords.push(entry.word);
          }
        }
      }
    }

    return {
      sessionIndex: idx,
      date: s.date,
      label: s.label ?? s.date,
      newWords,
      repeatWords,
      promptedWords,
      newCount: newWords.length,
      repeatCount: repeatWords.length,
      promptedCount: promptedWords.length,
      cumulativeTotal: acquiredKeys.size,
    };
  });

  const wordBank = [...wordRecords.values()].sort(
    (a, b) => a.firstSessionIndex - b.firstSessionIndex || a.word.localeCompare(b.word),
  );

  const matchingBank = wordBank.filter(r => r.matchesGoal);
  const totalUnique = matchingBank.filter(r => r.countsForGoal).length;
  const totalPromptedOnly = matchingBank.filter(r => !r.countsForGoal && r.promptedSessions > 0).length;

  const byCategory: VocabCategoryBreakdown[] = VOCAB_WORD_CATEGORIES.map(category => {
    const items = wordBank.filter(r => r.category === category);
    const unprompted = items.filter(r => r.acquired).length;
    const promptedOnly = items.filter(r => !r.acquired && r.promptedSessions > 0).length;
    return {
      category,
      label: VOCAB_CATEGORY_META[category].label,
      shortLabel: VOCAB_CATEGORY_META[category].shortLabel,
      unprompted,
      promptedOnly,
      total: unprompted + promptedOnly,
    };
  }).filter(row => row.total > 0);

  return {
    targetCategory,
    perSession,
    totalUnique,
    totalPromptedOnly,
    wordBank,
    byCategory,
  };
}

/** Unique matching unprompted words previously recorded for a student's goal across saved sessions. */
export function priorVocabularyWords(
  goal: Pick<Goal, 'id' | 'wordCategory'>,
  sessions: SessionData[],
  studentId: string,
  excludeSessionId?: string,
): VocabWordEntry[] {
  const targetCategory = goalWordCategory(goal);
  const relevant = sessions
    .filter(s => s.studentId === studentId && !s.missed && s.sessionId !== excludeSessionId)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
  const seen = new Map<string, VocabWordEntry>();
  for (const session of relevant) {
    const gd = (session.goals ?? []).find(g => g.goalId === goal.id);
    if (!gd?.data) continue;
    for (const entry of sessionVocabWords(gd.data)) {
      if (entry.prompted || !matchesGoalCategory(entry.category, targetCategory)) continue;
      const key = normalizeWordKey(entry.word);
      if (!seen.has(key)) seen.set(key, entry);
    }
  }
  return [...seen.values()];
}
