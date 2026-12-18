import type { CustomGoalType, Goal, TrialStatus } from './types';
import { goalResponses } from './goal-measures';
import { getGoalTypeDef, isCustomGoal } from './goal-types';
import { gasLevelLabel } from './gas';
import { commCountedFunctions, commCountedUses, countsCommEmerging, measuresCommUses, scoreStory, summarizeCommunicationFunctions } from './goal-constants';
import { goalWordCategory, vocabUnitWord, vocabularySessionSummary } from './vocabulary-growth';
import { intelligibilityResultText } from './intelligibility';

/** The most trials a trial grid can have (the Number of Trials input's maximum). */
export const MAX_TRIALS = 100;

// The calculations behind Data Entry's goal inputs (goal-data-input.tsx and goal-inputs/), as plain functions.

/** The data after changing one field, with the fields that follow it: fluency totals and the trial grid's size. */
export function applyFieldChange(captureType: string, data: Record<string, any>, field: string, value: unknown): Record<string, any> {
  const next: Record<string, any> = { ...data, [field]: value };
  // A dysfluent syllable is also a syllable, so changing a dysfluency count changes total syllables by the
  // same amount (up or down, so a mistaken tap taken back leaves the total as it was).
  if (captureType === 'FLUENCY_SYLLABLE_STUTTER' && ['stutteredSyllables', 'blocks', 'repetitions', 'prolongations', 'interjections'].includes(field)) {
    const change = (Number(value) || 0) - (Number(data[field]) || 0);
    next.totalSyllables = Math.max(0, (Number(next.totalSyllables) || 0) + change);
  }
  // A cleared or partly typed count leaves the trials as they are until a number is entered. A number is
  // floored and clamped to the grid's limits and stored as entered, so the stored count and the grid agree;
  // entering 0 gives a 1-trial grid, not the 5-trial fallback.
  if (field === 'numberOfTrials') {
    const raw = typeof value === 'string' ? value.trim() : value;
    const num = Number(raw);
    if (raw !== '' && raw !== null && raw !== undefined && Number.isFinite(num)) {
      const size = Math.min(MAX_TRIALS, Math.max(1, Math.floor(num)));
      next.numberOfTrials = size;
      const old: TrialStatus[] = Array.isArray(data.trials) ? data.trials : [];
      next.trials = Array.from({ length: size }, (_, i) => old[i] ?? 'untouched');
    }
  }
  return next;
}

/**
 * The result line shown under a goal's inputs: accuracy, % fluent, story score or functions used. Count types use
 * goalResponses (the same counting as Reports), so the card and the reports agree.
 */
export function goalAccuracyText(
  captureTypeOrGoal: string | { type: string; dataCaptureType?: string; customType?: CustomGoalType; commMeasure?: 'functions' | 'uses'; commCountsEmerging?: boolean; wordCategory?: Goal['wordCategory']; name?: string; smartGoal?: string },
  data: Record<string, any>,
): string {
  if (typeof captureTypeOrGoal === 'object' && isCustomGoal(captureTypeOrGoal)) {
    return getGoalTypeDef(captureTypeOrGoal).accuracyText?.(data) ?? 'N/A';
  }
  const captureType = typeof captureTypeOrGoal === 'object'
    ? (captureTypeOrGoal.dataCaptureType || captureTypeOrGoal.type)
    : captureTypeOrGoal;
  switch (captureType) {
    case 'GOAL_ATTAINMENT_SCALE': {
      // No level recorded yet means no data, never a 0: 0 is the expected outcome, a real value.
      const level = data.gasLevel;
      if (
        level === undefined ||
        level === null ||
        level === '' ||
        typeof level === 'boolean' ||
        ![-2, -1, 0, 1, 2].includes(Number(level))
      ) {
        return 'N/A (no level recorded yet)';
      }
      return gasLevelLabel(Number(level));
    }
    case 'FLUENCY_SYLLABLE_STUTTER': {
      const total = Number(data.totalSyllables || 0);
      const dysfluencies = Number(data.stutteredSyllables || 0) + Number(data.blocks || 0) + Number(data.repetitions || 0) + Number(data.prolongations || 0) + Number(data.interjections || 0);
      return total === 0 ? 'N/A (0%)' : `${((Math.max(0, total - dysfluencies) / total) * 100).toFixed(1)}% (${Math.max(0, total - dysfluencies)}/${total})`;
    }
    case 'COMMUNICATION_FUNCTIONS': {
      const summary = summarizeCommunicationFunctions(data);
      const goal = typeof captureTypeOrGoal === 'object' ? captureTypeOrGoal : null;
      // Uses whose function was Unknown are listed after the counted result; they never count toward the goal.
      const unknownNote = summary.unknown.total > 0 ? ` · ${summary.unknown.total} ${summary.unknown.total === 1 ? 'use' : 'uses'} with an unknown function, not counted` : '';
      if (countsCommEmerging(goal)) {
        // This goal counts emerging forms toward the target, with spontaneous uses.
        const uses = commCountedUses(summary, goal);
        const functions = commCountedFunctions(summary, goal);
        if (measuresCommUses(goal)) return `${uses} ${uses === 1 ? 'use' : 'uses'} without a prompt across ${functions} ${functions === 1 ? 'function' : 'functions'} (${summary.spontaneous} spontaneous, ${summary.emerging} emerging; ${summary.prompted} prompted, not counted)${unknownNote}`;
        return `${functions} of ${summary.functionCount} used without a prompt (${summary.spontaneous} spontaneous, ${summary.emerging} emerging; ${summary.prompted} prompted, not counted)${unknownNote}`;
      }
      if (goal && measuresCommUses(goal)) {
        return `${summary.spontaneous} spontaneous ${summary.spontaneous === 1 ? 'use' : 'uses'} across ${summary.functionsUsedSpontaneously} ${summary.functionsUsedSpontaneously === 1 ? 'function' : 'functions'} (also ${summary.emerging} emerging, ${summary.prompted} prompted, not counted)${unknownNote}`;
      }
      return `${summary.functionsUsedSpontaneously} of ${summary.functionCount} used spontaneously (${summary.spontaneous} spontaneous, ${summary.emerging} emerging, ${summary.prompted} prompted; only spontaneous counts)${unknownNote}`;
    }
    case 'STORY_ELEMENTS': {
      const story = scoreStory(data);
      if (story.maxPoints === 0) return 'N/A (no story parts assessed)';
      const skipped = story.notAssessed ? `, ${story.notAssessed} not assessed` : '';
      return `${story.percent.toFixed(1)}% (${story.points}/${story.maxPoints} points${skipped})`;
    }
    case 'INTELLIGIBILITY':
      return intelligibilityResultText(data, typeof captureTypeOrGoal === 'object' ? captureTypeOrGoal : null);
    case 'VOCABULARY_GROWTH': {
      const goalObj = typeof captureTypeOrGoal === 'object' ? captureTypeOrGoal : null;
      const cat = goalWordCategory(goalObj);
      const summary = vocabularySessionSummary(goalObj, data);
      if (summary.totalCount === 0) return `0 ${vocabUnitWord(cat, 0)} logged`;
      return `${summary.unpromptedCount} ${vocabUnitWord(cat, summary.unpromptedCount)} unprompted${summary.promptedCount ? ` (+${summary.promptedCount} prompted)` : ''}`;
    }
  }
  const responses = goalResponses(captureType, data);
  if (!responses) return 'N/A';
  const total = responses.correct + responses.incorrect + responses.approximate;
  // The trial grid shows 0% before any trial is scored; counts show N/A.
  if (total === 0) return captureType === 'DISCRETE_TRIALS' || captureType === 'COMMUNICATION_OPPORTUNITIES' ? '0.0% (0/0)' : 'N/A (0%)';
  return `${((responses.correct / total) * 100).toFixed(1)}% (${responses.correct}/${total})`;
}

// The trial grid (discrete and sequenced trials). Each returns the new trials, or null when nothing changes.

/**
 * A stored trial count as the grid's size: a whole number from 1 to MAX_TRIALS, or the default 5 when it is missing or
 * isn't a number. Saved data can hold any value (a restored backup, an imported file), and Array(5.5) throws while
 * Array(4e9) runs the browser out of memory.
 */
export function storedTrialCount(value: unknown, fallback = 5): number {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return fallback;
  return Math.min(MAX_TRIALS, Math.max(1, Math.floor(n)));
}

const currentTrials = (data: Record<string, any>): TrialStatus[] =>
  Array.isArray(data.trials) ? [...data.trials] : Array(storedTrialCount(data.numberOfTrials)).fill('untouched');

const NEXT_STATUS: Record<TrialStatus, TrialStatus> = { untouched: 'correct', correct: 'approximate', approximate: 'incorrect', incorrect: 'untouched' };

/** Tapping a trial cycles it: not scored → correct → approximate → incorrect → not scored. */
export function cycleTrial(data: Record<string, any>, index: number): TrialStatus[] {
  const trials = currentTrials(data);
  // An out-of-range index changes nothing (it would otherwise extend the grid with holes).
  if (index < 0 || index >= trials.length) return trials;
  trials[index] = NEXT_STATUS[trials[index] || 'untouched'];
  return trials;
}

/** Scores the next unscored trial; null when every trial is scored. */
export function scoreNextTrial(data: Record<string, any>, status: TrialStatus): TrialStatus[] | null {
  const trials = currentTrials(data);
  const next = trials.indexOf('untouched');
  if (next === -1) return null;
  trials[next] = status;
  return trials;
}

/** Clears the last scored trial; null when none is scored. */
export function undoLastTrial(data: Record<string, any>): TrialStatus[] | null {
  const trials: TrialStatus[] = Array.isArray(data.trials) ? [...data.trials] : [];
  const last = trials.map((t, i) => (t !== 'untouched' ? i : -1)).filter(i => i !== -1).pop();
  if (last === undefined) return null;
  trials[last] = 'untouched';
  return trials;
}

/** Every trial back to not scored (the number of trials stays). */
export function clearTrials(data: Record<string, any>): TrialStatus[] {
  return Array((Array.isArray(data.trials) ? data.trials : []).length).fill('untouched');
}
