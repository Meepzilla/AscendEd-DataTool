import type { Goal, SessionData } from './types';
import { compareSessionsOldestFirst } from './helpers';

// Goal Attainment Scaling: five levels, -2 (much less than expected) to +2 (much more than expected),
// with 0 the expected outcome. The composite T-score is a per-student, per-date figure over all the
// student's GAS goals, so it lives here rather than in goalMeasure (which is one number per goal).

export type GasLevel = -2 | -1 | 0 | 1 | 2;

/** One attainment level: the number as shown, its short label, and its generic description. */
export interface GasLevelInfo {
  level: GasLevel;
  label: string;
  description: string;
}

export const GAS_LEVELS: GasLevelInfo[] = [
  { level: -2, label: 'Much less', description: 'Much less than expected' },
  { level: -1, label: 'Somewhat less', description: 'Somewhat less than expected' },
  { level: 0, label: 'Expected', description: 'Expected outcome' },
  { level: 1, label: 'Somewhat more', description: 'Somewhat more than expected' },
  { level: 2, label: 'Much more', description: 'Much more than expected' },
];

/**
 * Whether a goal is measured in attainment levels (-2 to +2): a Goal Attainment Scale goal, or a goal of a custom
 * attainment-scale type.
 */
export function isGasGoal(goal: { type: string; dataCaptureType?: string; customType?: { kind: string } }): boolean {
  const capture = goal.dataCaptureType || goal.type;
  return capture === 'GOAL_ATTAINMENT_SCALE' || (capture === 'CUSTOM' && goal.customType?.kind === 'gas');
}

/** Whether `value` is one of the five levels: a whole number from -2 to +2. */
export function isGasLevel(value: unknown): value is GasLevel {
  return typeof value === 'number' && Number.isInteger(value) && value >= -2 && value <= 2;
}

/**
 * A recorded goal's data without a GAS level that isn't one of the five (from an imported file or a restored
 * backup; Data Entry only records the five). Returns the same object when there is nothing to remove, and
 * the level that was removed, for a note of what was left out.
 */
export function withoutInvalidGasLevel<T extends Record<string, unknown>>(data: T): { data: T; removed?: unknown } {
  if (!Object.prototype.hasOwnProperty.call(data, 'gasLevel') || data.gasLevel === undefined || data.gasLevel === null || isGasLevel(data.gasLevel)) return { data };
  const { gasLevel: removed, ...rest } = data;
  return { data: rest as T, removed };
}

const GAS_LEVEL_BY_VALUE: Record<number, GasLevelInfo> = Object.fromEntries(GAS_LEVELS.map(info => [info.level, info]));

/** The number as shown on a picker button and in the accuracy line: +1, 0, -2. */
export function formatGasLevel(level: number): string {
  return level > 0 ? `+${level}` : `${level}`;
}

/** Short labels for the five attainment levels, for tables, tooltips and tick text. */
export function gasLevelShortLabel(level: number): string {
  return GAS_LEVEL_BY_VALUE[level]?.label ?? '';
}

/** A level with its generic label: "+1 (somewhat more than expected)", "0 (expected outcome)". */
export function gasLevelLabel(level: number): string {
  const info = GAS_LEVEL_BY_VALUE[level];
  return info ? `${formatGasLevel(level)} (${info.description.toLowerCase()})` : formatGasLevel(level);
}

/**
 * Progress (0-100) toward a GAS target, from the bottom of the scale (-2): with the usual target of 0 (the expected
 * outcome), level 0 or above is 100, -1 is 50 and -2 is 0. Never negative.
 */
export function gasProgress(level: number, target = 0): number {
  const floor = -2;
  if (level >= target) return 100;
  if (target <= floor) return 0;
  return Math.max(0, Math.min(100, ((level - floor) / (target - floor)) * 100));
}

/**
 * What a level means for one goal: the goal's own written description where set (an entry in
 * gasLevelDescriptions, index level + 2), falling back to the generic description. This is the
 * goal-specific value representation: reports show this instead of the generic label.
 */
export function gasLevelDescription(goal: { gasLevelDescriptions?: string[] }, level: number): string {
  const custom = goal.gasLevelDescriptions?.[level + 2];
  if (typeof custom === 'string' && custom.trim() !== '') return custom.trim();
  return GAS_LEVEL_BY_VALUE[level]?.description ?? '';
}

/** A level as shown for one goal: "+1 (Uses targeted words on their own...)", or the generic label when the goal has no description for that level. */
export function gasLevelText(goal: { gasLevelDescriptions?: string[] }, level: number): string {
  const custom = goal.gasLevelDescriptions?.[level + 2];
  if (typeof custom === 'string' && custom.trim() !== '') return `${formatGasLevel(level)} (${custom.trim()})`;
  return gasLevelLabel(level);
}

/** The correlation between goals in the T-score formula (Kiresuk & Sherman). */
export const GAS_RHO = 0.3;

/**
 * The composite T-score for a set of attained levels (equal weights, rho = 0.3):
 * T = 50 + 10 * sum(x_i) / sqrt((1 - rho) * n + rho * n^2). Null with no levels yet.
 * One goal at level 0 gives 50; one at +2 gives 70; three goals all at +1 give 63.7.
 */
export function gasTScore(levels: number[]): number | null {
  if (levels.length === 0) return null;
  const n = levels.length;
  const sum = levels.reduce((a, b) => a + b, 0);
  const denominator = Math.sqrt((1 - GAS_RHO) * n + GAS_RHO * n * n);
  return Math.round((50 + (10 * sum) / denominator) * 10) / 10;
}

export interface GasTScorePoint {
  /** The session date (YYYY-MM-DD). */
  date: string;
  /** The composite T-score that day, or null when no GAS goal had a level yet. */
  tScore: number | null;
  /** Each goal's level that day, by goal id. */
  levels: Record<string, number>;
}

/**
 * One T-score per session date, carry-forward: each goal contributes its latest recorded level on or
 * before that date, and goals with no level yet are left out. A goal not worked on in a session keeps
 * its last level rather than dropping out of the composite.
 */
export function gasTScoresOverTime(sessions: SessionData[], gasGoals: Pick<Goal, 'id'>[]): GasTScorePoint[] {
  // One order throughout (day and start time, as everywhere else): "on or before" is "this session or an earlier
  // one in that order". Comparing the stored instants instead disagreed with that order whenever a session's
  // instant and its start time differ, and could leave out a session's own level.
  const ordered = [...sessions].sort(compareSessionsOldestFirst);
  const running: Record<string, number> = {};
  const byDate = new Map<string, Record<string, number>>();
  for (const session of ordered) {
    let recordedAny = false;
    for (const goal of gasGoals) {
      const level = session.goals?.find(g => g.goalId === goal.id)?.data?.gasLevel;
      if (typeof level === 'number' && level >= -2 && level <= 2) {
        running[goal.id] = level;
        recordedAny = true;
      }
    }
    if (recordedAny) byDate.set(session.date, { ...running });
  }
  return [...byDate.keys()].map(date => {
    const levels = byDate.get(date)!;
    return { date, tScore: gasTScore(Object.values(levels)), levels };
  });
}
