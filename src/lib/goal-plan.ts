// The goal plan: what a goal is, where and how it is measured, written once on the goal (Edit Assigned Goal →
// Goal plan) and shown where data is taken. Every field is optional, and a goal without a plan reads as before.
//
// - Opportunity definition: one sentence saying what counts as an opportunity, shown on the goal's data sheet.
// - Goal builder: context (routine and partner), access/support given, the functional response, the modes that
//   count, the criterion, the observation window and the review date.
// - Baseline with context: what the student does now, in which routine, with which modes and support (the
//   numeric baseline and its date stay where they were, on the goal).
// - Data plan: who collects, in which routine, how often, and what is recorded when the student uses another mode.
//   A decline needs no setting: it is always recorded as an attempt and never scored.
//
// Typed criterion (Communication Trials goals; the measure follows it, see criterionMeasure):
//   percent      % of scored opportunities successful (the default, and what goals made before plans use)
//   frequency    successful opportunities in the observation
//   support      % of scored opportunities successful at a given support or less
//   repair       % of breakdowns repaired: repaired ÷ (repaired + incorrect)
//   consistency  successful opportunities in the observation, with mastery read as X of the last Y observations
// Every other goal type keeps its own measure; its plan's window still sets the X-of-Y mastery rule.

import { z } from 'zod';
import type { Goal } from './types';
import {
  CORE_COMM_MODES, RANKED_SUPPORT, summarizeCommTrials, supportLabel, type CommTrialRules, type CommTrialSummary, type SupportCode,
} from './communication-trials';

export const PLAN_TEXT_MAX = 200;

export const CRITERION_KINDS = [
  { id: 'percent', label: 'Percentage of opportunities' },
  { id: 'frequency', label: 'Frequency count' },
  { id: 'support', label: 'Support level' },
  { id: 'repair', label: 'Successful repair' },
  { id: 'consistency', label: 'Consistency across observations' },
] as const;
export type CriterionKind = typeof CRITERION_KINDS[number]['id'];

/** Suggestions for the free-text context fields, so most plans need a tap, not typing. */
export const ROUTINE_SUGGESTIONS = ['Arrival', 'Morning meeting', 'Centers', 'Snack', 'Lunch', 'Recess', 'Transitions', 'Small group', 'Therapy room', 'Play', 'Home routine'];
export const PARTNER_SUGGESTIONS = ['SLP', 'Teacher', 'Paraeducator', 'Peer', 'Family member', 'Unfamiliar adult'];
export const COLLECTOR_SUGGESTIONS = ['SLP', 'Teacher', 'Paraeducator', 'Family member'];

export const PLAN_FREQUENCIES = [
  { id: 'each-session', label: 'Every session' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'every-2-weeks', label: 'Every 2 weeks' },
  { id: 'monthly', label: 'Monthly' },
] as const;
export type PlanFrequency = typeof PLAN_FREQUENCIES[number]['id'];

const text = z.string().max(PLAN_TEXT_MAX).optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const modeIds = z.array(z.string().max(80)).max(40).optional();

/** The stored plan. Unknown keys are dropped on save and in backups; every key is optional. */
export const GoalPlanSchema = z.object({
  opportunity: text,
  routine: text,
  partner: text,
  access: text,
  response: text,
  /** Mode ids that count toward the score; empty means every mode counts. */
  modes: modeIds,
  criterion: z.enum(['percent', 'frequency', 'support', 'repair', 'consistency']).optional(),
  /** Support criterion: successes at this support or less count. */
  criterionSupport: z.enum(['I', 'V', 'G', 'M', 'P']).optional(),
  /** The observation window (Y): mastery is the target met in masterySessions (X) of the last Y observations. */
  window: z.number().int().min(1).max(30).optional(),
  reviewDate: date,
  baselineNow: text,
  baselineRoutine: text,
  baselineModes: modeIds,
  baselineSupport: z.enum(['I', 'V', 'G', 'M', 'P', 'R']).optional(),
  collector: text,
  collectRoutine: text,
  frequency: z.enum(['each-session', 'daily', 'weekly', 'every-2-weeks', 'monthly']).optional(),
  /** A row in a mode outside `modes`: scored like any other ('counts', the default) or an attempt only. */
  otherMode: z.enum(['counts', 'attempt']).optional(),
});
export type GoalPlan = z.infer<typeof GoalPlanSchema>;

/**
 * The plan as it should be stored: text trimmed, empty fields and lists dropped, and undefined when nothing is
 * left. Anything the schema can't read (a hand-edited or newer file) is dropped field by field, not the whole plan.
 */
export function cleanPlan(value: unknown): GoalPlan | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const field = (GoalPlanSchema.shape as Record<string, z.ZodTypeAny>)[key];
    if (!field) continue;
    let v: unknown = raw;
    if (typeof v === 'string') v = v.trim().slice(0, PLAN_TEXT_MAX);
    if (Array.isArray(v)) v = [...new Set(v.filter(x => typeof x === 'string' && x))];
    if (key === 'window' && typeof v === 'string') v = v === '' ? undefined : Number(v);
    if (v === '' || v === undefined || v === null || (Array.isArray(v) && v.length === 0)) continue;
    const parsed = field.safeParse(v);
    if (parsed.success && parsed.data !== undefined) out[key] = parsed.data;
  }
  return Object.keys(out).length ? (out as GoalPlan) : undefined;
}

type PlannedGoal = Partial<Pick<Goal, 'plan' | 'masterySessions'>>;

export function criterionOf(goal: PlannedGoal | null | undefined): CriterionKind {
  return goal?.plan?.criterion ?? 'percent';
}

/** The support level a support criterion counts up to (V when the plan names none). */
export function criterionSupportOf(goal: PlannedGoal | null | undefined): SupportCode {
  return goal?.plan?.criterionSupport ?? 'V';
}

/** How the goal's rows are read: the modes that count and what a row in another mode is. */
export function trialRulesOf(goal: PlannedGoal | null | undefined): CommTrialRules | undefined {
  const plan = goal?.plan;
  if (!plan?.modes?.length) return undefined;
  return { countModes: plan.modes, otherMode: plan.otherMode ?? 'counts' };
}

/** A Communication Trials session's measure under the goal's criterion. Null when nothing could be scored. */
export function criterionMeasure(goal: PlannedGoal, data: Record<string, unknown> | undefined): number | null {
  const s: CommTrialSummary = summarizeCommTrials(data, trialRulesOf(goal));
  switch (criterionOf(goal)) {
    case 'frequency':
    case 'consistency':
      // A count: 0 is real data once anything was recorded; no rows is no data.
      return s.attempts > 0 ? s.successes : null;
    case 'support':
      return s.scored > 0 ? (s.atOrBelow[criterionSupportOf(goal)] / s.scored) * 100 : null;
    case 'repair': {
      // Only rows in a counted mode: a repair in a mode the goal records as an attempt only is not scored.
      const breakdowns = s.repaired + s.notYet;
      return breakdowns > 0 ? (s.repaired / breakdowns) * 100 : null;
    }
    default:
      return s.percent;
  }
}

export function criterionMeasureInfo(goal: PlannedGoal): { label: string; unit: string; max?: number } {
  switch (criterionOf(goal)) {
    case 'frequency': return { label: 'Successful opportunities', unit: '' };
    case 'consistency': return { label: 'Successful opportunities per observation', unit: '' };
    case 'support': return { label: `% successful at ${criterionSupportOf(goal)} or less support`, unit: '%', max: 100 };
    case 'repair': return { label: '% of breakdowns repaired', unit: '%', max: 100 };
    default: return { label: '% of scored opportunities successful', unit: '%', max: 100 };
  }
}

export function criterionFormula(goal: PlannedGoal): string {
  const tail = ' Declined and inaccessible opportunities are recorded and shown beside the result, never counted as failures. Access barriers are kept with the session and never enter it.';
  const other = goal.plan?.modes?.length && goal.plan.otherMode === 'attempt'
    ? ' Opportunities in a mode the goal does not count are recorded as attempts beside the result, not scored.' : '';
  switch (criterionOf(goal)) {
    case 'frequency': return `The number of opportunities that were correct, understood or repaired.${other}${tail}`;
    case 'consistency': return `The number of opportunities that were correct, understood or repaired; the goal is met when the target is reached in the set number of the last observations.${other}${tail}`;
    case 'support': {
      const code = criterionSupportOf(goal);
      return `Successful opportunities with ${supportLabel(code).toLowerCase()} (${code}) or less support ÷ (successful + incorrect) × 100. Support order: ${RANKED_SUPPORT.join(' → ')}; R (repair) is not a support level.${other}${tail}`;
    }
    case 'repair': return `Opportunities repaired ÷ (repaired + incorrect) × 100: of the breakdowns, how many the student repaired.${other}${tail}`;
    default: return `Opportunities that were correct, understood or repaired ÷ (those + incorrect) × 100.${other}${tail}`;
  }
}

/** The target as worded on the goal, e.g. "80% of scored opportunities" or "5 successful opportunities". */
export function criterionTargetText(goal: PlannedGoal, target: number): string {
  switch (criterionOf(goal)) {
    case 'frequency': return `${target} successful ${target === 1 ? 'opportunity' : 'opportunities'}`;
    case 'consistency': {
      const window = goal.plan?.window;
      const x = goal.masterySessions ?? 3;
      return `${target} successful ${target === 1 ? 'opportunity' : 'opportunities'}${window ? ` in ${x} of ${window} observations` : ''}`;
    }
    case 'support': return `${target}% of scored opportunities at ${criterionSupportOf(goal)} or less support`;
    case 'repair': return `${target}% of breakdowns repaired`;
    default: return `${target}% of scored opportunities`;
  }
}

/**
 * Mastery's observation window, or null for the usual rule (the target met in X sessions in a row). With a
 * window Y the goal is met when the target was met in X of the last Y observations; a window smaller than X
 * can't be met, so it falls back to the usual rule.
 */
export function masteryWindow(goal: PlannedGoal, mastery: number): number | null {
  const y = Math.round(Number(goal.plan?.window));
  return Number.isFinite(y) && y > mastery && y <= 30 ? y : null;
}

/** Whether the latest observations meet mastery, given each observation's met flag, oldest first. */
export function masteryReached(goal: PlannedGoal, mastery: number, met: boolean[]): boolean {
  const window = masteryWindow(goal, mastery);
  if (window === null) return met.length >= mastery && met.slice(-mastery).every(Boolean);
  return met.slice(-window).filter(Boolean).length >= mastery;
}

/** How mastery reads in a short label: "3 in a row" or "4 of the last 5". */
export function masteryRuleText(goal: PlannedGoal, mastery: number): string {
  const window = masteryWindow(goal, mastery);
  return window === null ? `${mastery} in a row` : `${mastery} of the last ${window}`;
}

/** The opportunity line shown on the goal's data sheet, with the context when the plan names one. */
export function opportunityLine(goal: PlannedGoal): { opportunity?: string; context?: string } {
  const plan = goal.plan;
  if (!plan) return {};
  const context = [plan.routine, plan.partner ? `with ${plan.partner}` : ''].filter(Boolean).join(' · ');
  return { opportunity: plan.opportunity || undefined, context: context || undefined };
}

/** Labels for the plan's fields, as the editor and the change summary show them. */
export const PLAN_FIELD_LABELS: Record<keyof GoalPlan, string> = {
  opportunity: 'Opportunity definition',
  routine: 'Routine',
  partner: 'Partner',
  access: 'Access/support given',
  response: 'Functional response',
  modes: 'Modes that count',
  criterion: 'Criterion',
  criterionSupport: 'Criterion support level',
  window: 'Observation window',
  reviewDate: 'Review date',
  baselineNow: 'Baseline: what the student does now',
  baselineRoutine: 'Baseline routine',
  baselineModes: 'Baseline modes',
  baselineSupport: 'Baseline support',
  collector: 'Data plan: who collects',
  collectRoutine: 'Data plan: routine',
  frequency: 'Data plan: how often',
  otherMode: 'Data plan: another mode',
};

function planValueText(key: keyof GoalPlan, value: unknown, modeName: (id: string) => string): string {
  if (value === undefined) return '';
  if (Array.isArray(value)) return value.map(v => modeName(String(v))).join(', ');
  if (key === 'criterion') return CRITERION_KINDS.find(c => c.id === value)?.label ?? String(value);
  if (key === 'frequency') return PLAN_FREQUENCIES.find(f => f.id === value)?.label ?? String(value);
  if (key === 'otherMode') return value === 'attempt' ? 'Recorded as an attempt, not scored' : 'Scored like any mode';
  if (key === 'criterionSupport' || key === 'baselineSupport') return `${value} (${supportLabel(String(value))})`;
  return String(value);
}

/** Each plan field that differs between two plans (both cleaned first), old to new, for the change summary. */
export function planChanges(before: unknown, after: unknown, modeName: (id: string) => string = id => CORE_COMM_MODES.find(m => m.id === id)?.label ?? id): { label: string; from: string; to: string }[] {
  const a = cleanPlan(before) ?? {};
  const b = cleanPlan(after) ?? {};
  const out: { label: string; from: string; to: string }[] = [];
  for (const key of Object.keys(PLAN_FIELD_LABELS) as (keyof GoalPlan)[]) {
    const from = planValueText(key, a[key], modeName);
    const to = planValueText(key, b[key], modeName);
    if (from !== to) out.push({ label: PLAN_FIELD_LABELS[key], from: from || 'Not set', to: to || 'Not set' });
  }
  return out;
}
