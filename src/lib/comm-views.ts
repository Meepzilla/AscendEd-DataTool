// Report views for communication goals, worked out from saved sessions (no new storage beyond two optional
// fields entered with the data):
// - Trial-by-trial: one row per opportunity, with its mode, support and outcome.
// - Frequency: successful opportunities in a routine, beside the session length and the opportunity count.
// - Prompt fading: the least support that led to a success in each session, over time.
// - Generalization: the same goal compared across partner, setting and material. Each observation's context is
//   `context` in the goal's session data (blank parts read as the goal plan's routine and partner); conditions that
//   differ from the reference in more than one variable are flagged, since a change can't then be put down to one.
// - Duration: time engaged, with the supports present (`supportsPresent` in COMMUNICATION_DURATION data).
// Access barriers (session-level) are shown beside each session as context and summarized, never read by a measure;
// declined and inaccessible are shown as counts, never as failures.

import type { Goal, SessionData } from './types';
import { sessionMinutes } from './helpers';
import {
  ACCESS_BARRIERS, RANKED_SUPPORT, SUPPORT_CODES, cleanBarriers, commTrials, modeLabel, outcomeLabel, summarizeCommTrials, supportRank,
  type AccessBarrier, type CommMode, type SupportCode,
} from './communication-trials';
import { criterionMeasure, criterionOf, trialRulesOf } from './goal-plan';

export interface ViewSession { session: Pick<SessionData, 'sessionId' | 'date' | 'time' | 'endTime'> & Partial<Pick<SessionData, 'accessBarriers'>>; data: Record<string, any> }

// ---- Access barriers ----------------------------------------------------------------------------------------

/** The session's access barriers, cleaned (known ids, list order). Context only: never part of a measure. */
export const sessionBarriers = (r: ViewSession): AccessBarrier[] => cleanBarriers(r.session.accessBarriers);

export interface BarrierSummary {
  /** Sessions looked at. */
  sessions: number;
  /** Sessions with at least one barrier noted. */
  withBarriers: number;
  /** Sessions per barrier, most first (list order on ties); barriers never noted are left out. */
  byBarrier: { id: AccessBarrier; count: number }[];
}

/** How often each access barrier was noted over the sessions. */
export function barrierSummary(recorded: ViewSession[]): BarrierSummary {
  const lists = recorded.map(sessionBarriers);
  const byBarrier = ACCESS_BARRIERS
    .map(b => ({ id: b.id as AccessBarrier, count: lists.filter(l => l.includes(b.id)).length }))
    .filter(b => b.count > 0)
    .sort((a, b) => b.count - a.count);
  return { sessions: recorded.length, withBarriers: lists.filter(l => l.length > 0).length, byBarrier };
}

export const CONTEXT_FIELDS = [
  { key: 'partner', label: 'Partner' },
  { key: 'setting', label: 'Setting' },
  { key: 'material', label: 'Material' },
] as const;
export type ContextKey = typeof CONTEXT_FIELDS[number]['key'];
export type ObservationContext = Partial<Record<ContextKey, string>>;
export const CONTEXT_TEXT_MAX = 60;

/** The context saved with one observation, cleaned: trimmed text, unknown keys and blanks dropped. */
export function readContext(value: unknown): ObservationContext {
  if (!value || typeof value !== 'object') return {};
  const out: ObservationContext = {};
  for (const { key } of CONTEXT_FIELDS) {
    const v = (value as Record<string, unknown>)[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, CONTEXT_TEXT_MAX);
  }
  return out;
}

/** The context as stored: undefined when every part is blank, so untouched cards add nothing. */
export function cleanContext(value: unknown): ObservationContext | undefined {
  const c = readContext(value);
  return Object.keys(c).length ? c : undefined;
}

/** What an observation's context reads as: what was entered, else the plan's partner and routine (as setting). */
export function effectiveContext(goal: Pick<Goal, 'plan'>, data: Record<string, any> | undefined): Required<ObservationContext> {
  const c = readContext(data?.context);
  return {
    partner: c.partner ?? goal.plan?.partner ?? '',
    setting: c.setting ?? goal.plan?.routine ?? '',
    material: c.material ?? '',
  };
}

const norm = (s: string) => s.trim().toLowerCase();

// ---- Trial-by-trial -----------------------------------------------------------------------------------------

export interface TrialTableSession {
  sessionId: string;
  date: string;
  rows: { n: number; mode: string; support: SupportCode; supportLabel: string; outcome: string; outcomeId: string }[];
  barriers: AccessBarrier[];
}

export function trialTable(recorded: ViewSession[], modes: CommMode[]): TrialTableSession[] {
  return recorded
    .map(r => ({
      sessionId: r.session.sessionId,
      date: r.session.date,
      rows: commTrials(r.data).map((t, i) => ({
        n: i + 1,
        mode: modeLabel(modes, t.mode),
        support: t.support,
        supportLabel: SUPPORT_CODES.find(s => s.code === t.support)?.label ?? t.support,
        outcome: outcomeLabel(t.outcome),
        outcomeId: t.outcome,
      })),
      barriers: sessionBarriers(r),
    }))
    .filter(s => s.rows.length > 0);
}

// ---- Frequency ----------------------------------------------------------------------------------------------

export interface FrequencyRow {
  sessionId: string;
  date: string;
  routine: string;
  minutes: number | null;
  opportunities: number;
  successes: number;
  declined: number;
  inaccessible: number;
  /** Successes per minute, when the session has a length. */
  perMinute: number | null;
  barriers: AccessBarrier[];
}

export function frequencyRows(goal: Pick<Goal, 'plan'>, recorded: ViewSession[]): FrequencyRow[] {
  const rules = trialRulesOf(goal);
  return recorded.flatMap(r => {
    const s = summarizeCommTrials(r.data, rules);
    if (s.attempts === 0) return [];
    const minutes = sessionMinutes(r.session);
    return [{
      sessionId: r.session.sessionId,
      date: r.session.date,
      routine: effectiveContext(goal, r.data).setting,
      minutes,
      opportunities: s.attempts,
      successes: s.successes,
      declined: s.declined,
      inaccessible: s.inaccessible,
      perMinute: minutes ? Math.round((s.successes / minutes) * 100) / 100 : null,
      barriers: sessionBarriers(r),
    }];
  });
}

// ---- Prompt fading ------------------------------------------------------------------------------------------

export interface FadingPoint {
  sessionId: string;
  date: string;
  /** The least ranked support on a success: 0 (I) to 4 (P). Null when no success had a ranked support. */
  rank: number | null;
  code: SupportCode | null;
  /** Successes at each ranked support in the session. */
  successesBySupport: Record<string, number>;
  barriers: AccessBarrier[];
}

export function promptFading(goal: Pick<Goal, 'plan'>, recorded: ViewSession[]): FadingPoint[] {
  const rules = trialRulesOf(goal);
  return recorded.flatMap(r => {
    const trials = commTrials(r.data);
    if (!trials.length) return [];
    const s = summarizeCommTrials(r.data, rules);
    const counting = rules?.otherMode === 'attempt' && rules.countModes?.length ? new Set(rules.countModes) : null;
    const bySupport: Record<string, number> = Object.fromEntries(RANKED_SUPPORT.map(c => [c, 0]));
    for (const t of trials) {
      if (counting && !counting.has(t.mode)) continue;
      if (!['correct', 'understood', 'repaired'].includes(t.outcome)) continue;
      if (supportRank(t.support) !== null) bySupport[t.support]++;
    }
    return [{ sessionId: r.session.sessionId, date: r.session.date, rank: supportRank(s.leastSupport ?? undefined), code: s.leastSupport, successesBySupport: bySupport, barriers: sessionBarriers(r) }];
  });
}

/** Whether support is fading: the latest session's least support is lower than the first's (null with too few). */
export function fadingDirection(points: FadingPoint[]): 'fading' | 'steady' | 'increasing' | null {
  const ranked = points.filter(p => p.rank !== null);
  if (ranked.length < 2) return null;
  const first = ranked[0].rank as number;
  const last = ranked[ranked.length - 1].rank as number;
  return last < first ? 'fading' : last > first ? 'increasing' : 'steady';
}

// ---- Generalization -----------------------------------------------------------------------------------------

export interface GeneralizationCondition {
  key: string;
  context: Required<ObservationContext>;
  sessions: number;
  attempts: number;
  /**
   * The goal's measure in this condition: for a percentage criterion, over every row in the condition pooled; for a
   * count criterion (frequency, consistency), the average per session, so a condition seen more often doesn't look
   * better just for having more sessions.
   */
  measure: number | null;
  declined: number;
  inaccessible: number;
  /** The variables that differ from the reference condition. */
  changed: ContextKey[];
  isReference: boolean;
}

/** True when the goal's criterion measures a count per session (frequency, consistency), not a percentage. */
export function isCountCriterion(goal: Pick<Goal, 'plan'>): boolean {
  const c = criterionOf(goal);
  return c === 'frequency' || c === 'consistency';
}

function averagePerSession(goal: Pick<Goal, 'plan'>, data: Record<string, any>[]): number | null {
  const values = data.map(d => criterionMeasure(goal, d)).filter((v): v is number => v !== null);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

/**
 * One row per condition (partner × setting × material), in first-seen order. The reference is the plan's context
 * when a session matches it, else the first condition recorded; `changed` lists what differs from it.
 */
export function generalization(goal: Pick<Goal, 'plan'>, recorded: ViewSession[]): GeneralizationCondition[] {
  const groups = new Map<string, { context: Required<ObservationContext>; data: Record<string, any>[] }>();
  for (const r of recorded) {
    if (!commTrials(r.data).length) continue;
    const context = effectiveContext(goal, r.data);
    const key = CONTEXT_FIELDS.map(f => norm(context[f.key])).join('|');
    const group = groups.get(key) ?? { context, data: [] };
    group.data.push(r.data);
    groups.set(key, group);
  }
  if (!groups.size) return [];
  const planKey = [norm(goal.plan?.partner ?? ''), norm(goal.plan?.routine ?? ''), ''].join('|');
  const referenceKey = groups.has(planKey) ? planKey : groups.keys().next().value as string;
  const reference = groups.get(referenceKey)!.context;
  const count = isCountCriterion(goal);
  return [...groups].map(([key, g]) => {
    const pooled = { trials: g.data.flatMap(d => (Array.isArray(d.trials) ? d.trials : [])) };
    const s = summarizeCommTrials(pooled, trialRulesOf(goal));
    return {
      key,
      context: g.context,
      sessions: g.data.length,
      attempts: s.attempts,
      measure: count ? averagePerSession(goal, g.data) : criterionMeasure(goal, pooled),
      declined: s.declined,
      inaccessible: s.inaccessible,
      changed: CONTEXT_FIELDS.map(f => f.key).filter(k => norm(g.context[k]) !== norm(reference[k])),
      isReference: key === referenceKey,
    };
  });
}

// ---- Duration -----------------------------------------------------------------------------------------------

/** The supports present, as stored on a duration session: known ranked codes and R, in order, without repeats. */
export function cleanSupportsPresent(value: unknown): SupportCode[] {
  if (!Array.isArray(value)) return [];
  const set = new Set(value);
  return SUPPORT_CODES.map(s => s.code).filter(c => set.has(c));
}

export interface DurationRow { sessionId: string; date: string; minutes: number; supports: SupportCode[]; barriers: AccessBarrier[] }

/** Each duration session's minutes engaged and the supports present. Needs the goal's own measure for minutes. */
export function durationRows(recorded: (ViewSession & { value: number })[]): DurationRow[] {
  return recorded.map(r => ({ sessionId: r.session.sessionId, date: r.session.date, minutes: r.value, supports: cleanSupportsPresent(r.data.supportsPresent), barriers: sessionBarriers(r) }));
}
