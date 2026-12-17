// Converting a count goal (Behavior Frequency or Communication Count) to Communication Opportunities. A count
// recorded only how many times something happened, not the misses, so each counted time becomes a correct trial
// (4 times → 4 of 4, 100%). The session keeps its count fields beside the trials, so the goal can be switched back
// to a count and read exactly as before; the trial tool ignores them.

import type { Goal, SessionData } from '@/lib/types';
import { toolTypeOf } from '@/lib/goal-constants/behavior';
import { MAX_TRIALS } from '@/lib/goal-input-logic';
import { PROMPT_TYPES } from '@/lib/promptConstants';

/** Whether changing a goal's data capture method from `from` to `to` converts its sessions' counts to trials. */
export function convertsCountsToTrials(from: string, to: string): boolean {
  return toolTypeOf(from) === 'BEHAVIOR_FREQUENCY' && to === 'COMMUNICATION_OPPORTUNITIES';
}

/**
 * One session's count data as trials: `count` correct trials (at most MAX_TRIALS), no prompt levels. A count of 0
 * gives a one-trial grid with nothing scored, so the session has no percentage. Data that already has trials
 * (converted before) is left as it is.
 */
export function countDataAsTrials(data: Record<string, any> = {}): Record<string, any> {
  if (Array.isArray(data.trials)) return data;
  const count = Math.min(MAX_TRIALS, Math.max(0, Math.round(Number(data.count) || 0)));
  return {
    ...data,
    numberOfTrials: Math.max(1, count),
    trials: count > 0 ? Array(count).fill('correct') : ['untouched'],
    ...Object.fromEntries(PROMPT_TYPES.map(p => [p, 0])),
  };
}

/**
 * A session with the goal's count data converted to trials and the goal's header (the goal as recorded) set to
 * the converted goal, so Edit Session shows the trials; the session itself when it doesn't record the goal.
 */
export function sessionWithCountsAsTrials(session: SessionData, goal: Goal): SessionData {
  if (!session.goals?.some(g => g.goalId === goal.id)) return session;
  return {
    ...session,
    goals: session.goals.map(g => (g.goalId === goal.id ? { ...g, data: countDataAsTrials(g.data) } : g)),
    ...(session.originalGoalHeaders
      ? { originalGoalHeaders: session.originalGoalHeaders.map(h => (h.id === goal.id ? goal : h)) }
      : {}),
  };
}

/** How many of these sessions record a count above MAX_TRIALS for the goal (converted as MAX_TRIALS trials). */
export function countsOverTrialLimit(sessions: SessionData[], goalId: string): number {
  return sessions.filter(s => s.goals?.some(g => g.goalId === goalId && !Array.isArray(g.data?.trials) && Number(g.data?.count) > MAX_TRIALS)).length;
}
