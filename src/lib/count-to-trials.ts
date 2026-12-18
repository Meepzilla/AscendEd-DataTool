// Converting a count goal (Behavior Frequency or Communication Count) to a trial goal: Communication
// Opportunities or Communication Trials. A count recorded only how many times something happened, not the misses,
// so each counted time becomes a correct trial (4 times → 4 of 4, 100%). The session keeps its count fields beside
// the trials, so the goal can be switched back to a count and read exactly as before; the trial tools ignore them.
//
// Communication Trials rows also name a mode and a support level, which a count never recorded: converted rows
// use the goal's first counting mode (Multimodal when the goal names none) and Independent, or the support level
// the goal's support criterion counts up to, so they score as the goal reads them. Edit Session can change them.

import type { Goal, SessionData } from '@/lib/types';
import { captureTypeOf, toolTypeOf } from '@/lib/goal-constants/behavior';
import { MAX_TRIALS } from '@/lib/goal-input-logic';
import { PROMPT_TYPES } from '@/lib/promptConstants';
import { commTrials, type CommTrial } from '@/lib/communication-trials';
import { criterionOf, criterionSupportOf } from '@/lib/goal-plan';

const TRIAL_TYPES = new Set(['COMMUNICATION_OPPORTUNITIES', 'COMMUNICATION_TRIALS']);

/** Whether changing a goal's data capture method from `from` to `to` converts its sessions' counts to trials. */
export function convertsCountsToTrials(from: string, to: string): boolean {
  return toolTypeOf(from) === 'BEHAVIOR_FREQUENCY' && TRIAL_TYPES.has(to);
}

/** The session's count, or null when the data holds none (it wasn't recorded as a count). */
function recordedCount(data: Record<string, any> | undefined): number | null {
  const raw = data?.count;
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(MAX_TRIALS, Math.max(0, Math.round(n))) : null;
}

/** The mode and support a converted Communication Trials row is recorded with (see the top of this file). */
export function convertedRowDefaults(goal: Pick<Goal, 'plan'>): Pick<CommTrial, 'mode' | 'support'> {
  return {
    mode: goal.plan?.modes?.[0] ?? 'multimodal',
    support: criterionOf(goal) === 'support' ? criterionSupportOf(goal) : 'I',
  };
}

/**
 * Whether a session's data for this goal is a count still to be converted: the goal is a trial goal and the data
 * has a count above 0, no trials the goal's method can read, and no mark that it was converted. A count of 0 has
 * nothing to convert (it would give no trials, and so be offered again and again), and converted data is marked
 * with the method it was converted to (countConverted), so a session whose rows were later all removed isn't
 * offered again either; one converted to the Opportunities grid can still be converted on to Communication Trials.
 */
export function isUnconvertedCount(goal: Pick<Goal, 'type' | 'dataCaptureType'>, data: Record<string, any> | undefined): boolean {
  if (!TRIAL_TYPES.has(captureTypeOf(goal)) || data?.countConverted === captureTypeOf(goal)) return false;
  if ((recordedCount(data) ?? 0) === 0) return false;
  return captureTypeOf(goal) === 'COMMUNICATION_TRIALS' ? commTrials(data).length === 0 : !isGrid(data?.trials);
}

/** Trials the Opportunities grid can read: a list of trial statuses (Communication Trials rows are objects). */
const isGrid = (trials: unknown): trials is string[] => Array.isArray(trials) && trials.every(t => typeof t === 'string');

// An Opportunities grid trial as a Communication Trials outcome, scored as the grid scores it (an approximation
// isn't a success there); an unscored trial becomes no row.
const GRID_OUTCOME: Record<string, CommTrial['outcome'] | undefined> = { correct: 'correct', approximate: 'incorrect', incorrect: 'incorrect' };

/**
 * One session's count data as the goal's trials, marked with the method it was converted to (countConverted). Communication Opportunities: `count`
 * correct trials on the grid, no prompt levels. Communication Trials: `count` correct
 * rows (see convertedRowDefaults); trials it can't read are kept as previousTrials. At most MAX_TRIALS trials.
 * Data that isn't an unconverted count is returned as it is.
 */
export function countDataAsTrials(data: Record<string, any> = {}, goal: Pick<Goal, 'type' | 'dataCaptureType' | 'plan'>): Record<string, any> {
  if (!isUnconvertedCount(goal, data)) return data;
  const count = recordedCount(data) ?? 0;
  if (captureTypeOf(goal) === 'COMMUNICATION_TRIALS') {
    const defaults = convertedRowDefaults(goal);
    const previous = Array.isArray(data.trials) && data.trials.length ? { previousTrials: data.trials } : {};
    // Converted to the Opportunities grid first: the grid as it is now (it may have been edited since), not the
    // count it started from.
    if (data.countConverted === 'COMMUNICATION_OPPORTUNITIES' && isGrid(data.trials)) {
      const rows = data.trials.flatMap(status => {
        const outcome = GRID_OUTCOME[status];
        return outcome ? [{ ...defaults, outcome, at: null } satisfies CommTrial] : [];
      });
      return { ...data, ...previous, trials: rows, countConverted: 'COMMUNICATION_TRIALS' };
    }
    // Under a repair criterion only repaired and not-yet rows are scored: each counted time is a repair.
    const row: CommTrial = { ...defaults, outcome: criterionOf(goal) === 'repair' ? 'repaired' : 'correct', at: null };
    return { ...data, ...previous, trials: Array.from({ length: count }, () => ({ ...row })), countConverted: 'COMMUNICATION_TRIALS' };
  }
  // Rows recorded as Communication Trials are kept aside, as the grid's trials replace them.
  const previous = Array.isArray(data.trials) && data.trials.length && !isGrid(data.trials) ? { previousTrials: data.trials } : {};
  return {
    ...data,
    ...previous,
    numberOfTrials: Math.max(1, count),
    trials: count > 0 ? Array(count).fill('correct') : ['untouched'],
    ...Object.fromEntries(PROMPT_TYPES.map(p => [p, 0])),
    countConverted: 'COMMUNICATION_OPPORTUNITIES',
  };
}

/**
 * A session with the goal's count data converted to trials and the goal's header (the goal as recorded) set to
 * the goal, so Edit Session shows the trials; the session itself when it has no count to convert for the goal.
 */
export function sessionWithCountsAsTrials(session: SessionData, goal: Goal): SessionData {
  // A missed session's data isn't read anywhere, so it is left as it is (unconvertedCountSessions skips it too).
  if (session.missed || !session.goals?.some(g => g.goalId === goal.id && (isUnconvertedCount(goal, g.data) || isZeroCount(goal, g.data)))) return session;
  return {
    ...session,
    goals: session.goals.map(g => (g.goalId !== goal.id ? g : {
      ...g,
      data: isZeroCount(goal, g.data) ? zeroCountAsTrials(g.data, goal) : countDataAsTrials(g.data, goal),
    })),
    ...(session.originalGoalHeaders
      ? { originalGoalHeaders: session.originalGoalHeaders.map(h => (h.id === goal.id ? goal : h)) }
      : {}),
  };
}

/**
 * A recorded count of 0 on a trial goal, not marked as converted: there is nothing to convert (and it isn't offered),
 * but converting the goal's sessions still marks it, with no scored trials, so the session reads as the trial
 * method it is now shown with, and switching back to the count reads its 0 again.
 */
function isZeroCount(goal: Pick<Goal, 'type' | 'dataCaptureType'>, data: Record<string, any> | undefined): boolean {
  if (!TRIAL_TYPES.has(captureTypeOf(goal)) || data?.countConverted === captureTypeOf(goal) || recordedCount(data) !== 0) return false;
  return captureTypeOf(goal) === 'COMMUNICATION_TRIALS' ? commTrials(data).length === 0 : !isGrid(data?.trials);
}

function zeroCountAsTrials(data: Record<string, any>, goal: Pick<Goal, 'type' | 'dataCaptureType'>): Record<string, any> {
  const previous = Array.isArray(data.trials) && data.trials.length ? { previousTrials: data.trials } : {};
  return captureTypeOf(goal) === 'COMMUNICATION_TRIALS'
    ? { ...data, ...previous, trials: [], countConverted: 'COMMUNICATION_TRIALS' }
    : { ...data, ...previous, numberOfTrials: 1, trials: ['untouched'], ...Object.fromEntries(PROMPT_TYPES.map(p => [p, 0])), countConverted: 'COMMUNICATION_OPPORTUNITIES' };
}

/** How many of these sessions hold a count for the goal that the goal (as given) would convert. */
export function unconvertedCountSessions(sessions: SessionData[], goal: Pick<Goal, 'id' | 'type' | 'dataCaptureType'>): number {
  return sessions.filter(s => !s.missed && s.goals?.some(g => g.goalId === goal.id && isUnconvertedCount(goal, g.data))).length;
}

/**
 * How many of these sessions the goal (as given) would convert from a count above MAX_TRIALS (converted as
 * MAX_TRIALS trials).
 */
export function countsOverTrialLimit(sessions: SessionData[], goal: Pick<Goal, 'id' | 'type' | 'dataCaptureType'>): number {
  return sessions.filter(s => !s.missed && s.goals?.some(g => g.goalId === goal.id && isUnconvertedCount(goal, g.data) && Number(g.data?.count) > MAX_TRIALS)).length;
}
