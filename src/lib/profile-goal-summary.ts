import type { Goal, SessionData } from './types';
import { collectRecordedGoalSessions } from './report-chart-views';
import { goalMeasureInfo, meetsTarget, sessionMeetsTarget } from './goal-measures';
import { captureTypeOf, goalDirection } from './goal-constants';
import { masterySessions } from './aim-line';
import { masteryReached, masteryWindow } from './goal-plan';
import { compareSessionsOldestFirst } from './helpers';

// What a goal card on the student profile shows: the latest value, the recent trend, and how close the goal is to
// mastery. The numbers are the ones Reports shows for the goal (collectRecordedGoalSessions, sessionMeetsTarget,
// masteryReached), worked out over every session the student has for it.

/** How many of the latest sessions the card's trend line shows. */
export const PROFILE_TREND_SESSIONS = 10;

export interface ProfileGoalSummary {
  /** Sessions with a measure for the goal. */
  sessions: number;
  /** The latest sessions' measures, oldest first (at most PROFILE_TREND_SESSIONS). */
  trend: number[];
  latest: number | null;
  /** The date (YYYY-MM-DD) of the latest session with a measure. */
  latestDate: string | null;
  unit: string;
  target?: number;
  decrease: boolean;
  /** Whether the latest session met the target (null without a target or data). */
  latestMet: boolean | null;
  /** The target met in the sessions mastery needs (X in a row, or X of the last Y). */
  mastered: boolean;
  /** One line on mastery, e.g. "2 of 3 in a row at target" or "Mastery met: 3 in a row". */
  masteryText: string;
}

const round = (n: number) => Math.round(n * 10) / 10;

export function profileGoalSummary(goal: Goal, studentSessions: SessionData[]): ProfileGoalSummary {
  // The app keeps sessions newest first; the trend, latest value and mastery run oldest to newest.
  const ordered = [...studentSessions].sort(compareSessionsOldestFirst);
  const recorded = collectRecordedGoalSessions(goal, ordered, false, ordered);
  const info = goalMeasureInfo(goal);
  const target = goal.sessionTargetValue;
  const mastery = masterySessions(goal);
  const vocab = captureTypeOf(goal) === 'VOCABULARY_GROWTH';
  // Vocabulary growth is a running total, measured against the target as it stands; other types per session.
  const met = target === undefined ? [] : recorded.map(r => (vocab ? meetsTarget(goal, r.value, target) : sessionMeetsTarget(goal, r.data, target)));
  const last = recorded[recorded.length - 1];
  const mastered = target !== undefined && masteryReached(goal, mastery, met);
  return {
    sessions: recorded.length,
    trend: recorded.slice(-PROFILE_TREND_SESSIONS).map(r => round(r.value)),
    latest: last ? round(last.value) : null,
    latestDate: last ? last.session.date : null,
    unit: info.unit,
    target,
    decrease: goalDirection(goal) === 'decrease',
    latestMet: target === undefined || !last ? null : met[met.length - 1],
    mastered,
    masteryText: masteryText(goal, mastery, met, target !== undefined, mastered, recorded.length),
  };
}

function masteryText(goal: Goal, mastery: number, met: boolean[], hasTarget: boolean, mastered: boolean, sessions: number): string {
  if (!hasTarget) return 'No target set';
  if (!sessions) return 'No data yet';
  const window = masteryWindow(goal, mastery);
  if (window === null) {
    if (mastered) return `Mastery met: ${mastery} in a row`;
    let run = 0;
    for (let i = met.length - 1; i >= 0 && met[i]; i--) run++;
    return run ? `${run} of ${mastery} in a row at target` : `Not at target yet (mastery: ${mastery} in a row)`;
  }
  const hits = met.slice(-window).filter(Boolean).length;
  if (mastered) return `Mastery met: ${mastery} of the last ${window}`;
  return `${hits} of the last ${Math.min(window, met.length)} at target (mastery: ${mastery} of ${window})`;
}

export type ProfileGoalFilter = 'active' | 'mastered' | 'archived';

/** Which filter a goal is listed under: archived goals under Archived, mastered ones under Mastered, the rest Active. */
export function profileGoalFilter(goal: Goal, summary: Pick<ProfileGoalSummary, 'mastered'>): ProfileGoalFilter {
  if (goal.isArchived) return 'archived';
  return summary.mastered ? 'mastered' : 'active';
}
