// Communication Trials: one row per opportunity to communicate, each with the mode the student used, the least
// support that made the response accessible, and what happened. Built for minimal writing: every field is a
// pick-list.
//
// Rules this module keeps (they override convenience):
// - Every communicative attempt counts, in any mode, including refusal and protest: every row is an attempt.
// - Declined and inaccessible are data, never failures: they are left out of the score's denominator and
//   reported beside it.
// - No mode is hidden or gated: the eight core modes are always offered. A student's legend can relabel them
//   (e.g. AAC → the student's device or board) and add modes, never remove one.
// - Support codes have no physical prompt level, and nothing here measures compliance.
// - Access barriers belong to the session, not to a goal, and never enter a score (accessBarriers on SessionData).

import type { Student } from './types';

/** The eight core communication modes, always offered for every student. */
export const CORE_COMM_MODES = [
  { id: 'speech', label: 'Speech' },
  { id: 'aac', label: 'AAC' },
  { id: 'sign', label: 'Sign' },
  { id: 'gesture', label: 'Gesture' },
  { id: 'point', label: 'Point' },
  { id: 'eye-gaze', label: 'Eye gaze' },
  { id: 'drawing-writing', label: 'Drawing/writing' },
  { id: 'multimodal', label: 'Multimodal' },
] as const;
export type CoreCommModeId = typeof CORE_COMM_MODES[number]['id'];

/** A student's own wording for the modes: relabels of the core modes and added modes (Students → Edit). */
export interface CommModeLegend {
  /** Core mode id → the student's label for it. A blank label uses the core label. */
  labels?: Partial<Record<CoreCommModeId, string>>;
  /** Modes added for this student, after the core modes. */
  extra?: { id: string; label: string }[];
}

export const MAX_MODE_LABEL = 40;
export const MAX_EXTRA_MODES = 8;

export interface CommMode { id: string; label: string; core: boolean }

/** Every mode offered for a student: the eight core modes (with the student's labels), then any added modes. */
export function studentModes(student?: Pick<Student, 'commModes'> | null): CommMode[] {
  const legend = student?.commModes;
  const core = CORE_COMM_MODES.map(m => {
    const custom = legend?.labels?.[m.id]?.trim();
    return { id: m.id, label: custom ? custom.slice(0, MAX_MODE_LABEL) : m.label, core: true };
  });
  const coreIds = new Set<string>(CORE_COMM_MODES.map(m => m.id));
  const seen = new Set<string>();
  const extra = (legend?.extra ?? [])
    .filter(m => m && typeof m.id === 'string' && typeof m.label === 'string' && m.label.trim() && !coreIds.has(m.id))
    .filter(m => (seen.has(m.id) ? false : (seen.add(m.id), true)))
    .slice(0, MAX_EXTRA_MODES)
    .map(m => ({ id: m.id, label: m.label.trim().slice(0, MAX_MODE_LABEL), core: false }));
  return [...core, ...extra];
}

/** A mode's label for a student. An added mode removed from the legend since still reads as a mode, not an id. */
export function modeLabel(modes: CommMode[], id: string | undefined): string {
  if (!id) return '';
  return modes.find(m => m.id === id)?.label ?? CORE_COMM_MODES.find(m => m.id === id)?.label ?? 'Removed mode';
}

/**
 * Support codes, from least to most support. Record the least support that made the response accessible.
 * R (repair, a partner's repair strategy) is recorded on its own and is not ranked: it is not a prompt level.
 */
export const SUPPORT_CODES = [
  { code: 'I', label: 'Independent', chip: 'Independent' },
  { code: 'V', label: 'Visual or environmental support', chip: 'Visual' },
  { code: 'G', label: 'Gesture or point', chip: 'Gesture' },
  { code: 'M', label: 'Model', chip: 'Model' },
  { code: 'P', label: 'Prompt', chip: 'Prompt' },
  { code: 'R', label: 'Repair', chip: 'Repair' },
] as const;
export type SupportCode = typeof SUPPORT_CODES[number]['code'];

/** The ranked codes, least support first. R is left out on purpose (see SUPPORT_CODES). */
export const RANKED_SUPPORT: SupportCode[] = ['I', 'V', 'G', 'M', 'P'];

export const supportLabel = (code: string | undefined) => SUPPORT_CODES.find(s => s.code === code)?.label ?? '';
/** 0 for I up to 4 for P; null for R or anything unknown. */
export const supportRank = (code: string | undefined): number | null => {
  const i = RANKED_SUPPORT.indexOf(code as SupportCode);
  return i < 0 ? null : i;
};

/**
 * What happened on an opportunity. Correct, understood and repaired are successes; incorrect is "not yet";
 * declined and inaccessible are recorded and reported, never scored as failures.
 */
export const TRIAL_OUTCOMES = [
  { id: 'correct', label: 'Correct', group: 'success' },
  { id: 'understood', label: 'Understood', group: 'success' },
  { id: 'repaired', label: 'Repaired', group: 'success' },
  { id: 'incorrect', label: 'Incorrect', group: 'not-yet' },
  { id: 'declined', label: 'Declined', group: 'excluded' },
  { id: 'inaccessible', label: 'Inaccessible', group: 'excluded' },
] as const;
export type TrialOutcome = typeof TRIAL_OUTCOMES[number]['id'];
export type OutcomeGroup = typeof TRIAL_OUTCOMES[number]['group'];

export const outcomeGroup = (id: string | undefined): OutcomeGroup | null => TRIAL_OUTCOMES.find(o => o.id === id)?.group ?? null;
export const outcomeLabel = (id: string | undefined) => TRIAL_OUTCOMES.find(o => o.id === id)?.label ?? '';

/** One opportunity. */
export interface CommTrial {
  mode: string;
  support: SupportCode;
  outcome: TrialOutcome;
  /** When the row was recorded (ISO), for within-session order; absent on rows entered later by hand. */
  at?: string | null;
}

/** Session-level access barriers. Stored on the session, apart from every score, and never read by a measure. */
export const ACCESS_BARRIERS = [
  { id: 'motor-access', label: 'Motor access' },
  { id: 'device-location', label: 'Device location' },
  { id: 'visual-field', label: 'Visual field' },
  { id: 'fatigue', label: 'Fatigue' },
  { id: 'sensory-load', label: 'Sensory load' },
  { id: 'unfamiliar-partner', label: 'Unfamiliar partner' },
  { id: 'other', label: 'Other' },
] as const;
export type AccessBarrier = typeof ACCESS_BARRIERS[number]['id'];
export const barrierLabel = (id: string) => ACCESS_BARRIERS.find(b => b.id === id)?.label ?? id;

/** The barriers known to this version, in list order, without repeats (an unknown id from a file is dropped). */
export function cleanBarriers(value: unknown): AccessBarrier[] {
  if (!Array.isArray(value)) return [];
  const set = new Set(value);
  return ACCESS_BARRIERS.map(b => b.id).filter(id => set.has(id));
}

/** The empty session data for a new Communication Trials goal (GOAL_TYPE_FIELDS). */
export const COMMUNICATION_TRIALS_FIELDS: Record<string, Record<string, any>> = { COMMUNICATION_TRIALS: { trials: [] } };

/** A stored row as a CommTrial, or null when it can't be read (a damaged or hand-edited file). */
function readTrial(raw: unknown): CommTrial | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  if (typeof t.mode !== 'string' || !t.mode) return null;
  if (!SUPPORT_CODES.some(s => s.code === t.support)) return null;
  if (!TRIAL_OUTCOMES.some(o => o.id === t.outcome)) return null;
  return { mode: t.mode, support: t.support as SupportCode, outcome: t.outcome as TrialOutcome, at: typeof t.at === 'string' ? t.at : null };
}

/** The readable rows of a session's data, in order. */
export function commTrials(data: Record<string, unknown> | undefined): CommTrial[] {
  const raw = data && Array.isArray(data.trials) ? data.trials : [];
  return raw.map(readTrial).filter((t): t is CommTrial => t !== null);
}

export interface CommTrialSummary {
  /** Every row: every communicative attempt, in any mode, refusals and protests included. */
  attempts: number;
  successes: number;
  notYet: number;
  declined: number;
  inaccessible: number;
  /** Successes + not yet: the score's denominator. */
  scored: number;
  /** successes ÷ scored × 100, or null when nothing was scorable (no rows, or only declined/inaccessible). */
  percent: number | null;
  /** Rows per outcome id. */
  byOutcome: Record<TrialOutcome, number>;
  /** Rows per mode id, in first-use order. */
  byMode: { mode: string; count: number }[];
  /** Rows per support code. */
  bySupport: Record<SupportCode, number>;
  /** The least ranked support on a successful row (I best), or null when no success had a ranked support. */
  leastSupport: SupportCode | null;
  /** Rows in a mode outside the goal's counting modes, when the goal records those as attempts only (never failures). */
  otherMode: number;
  /** Scored rows that were successful at each ranked support or less: atOrBelow.V counts I and V successes. */
  atOrBelow: Record<SupportCode, number>;
  /** Repaired rows in a mode the goal counts (byOutcome.repaired also has rows in other modes). */
  repaired: number;
}

/**
 * How a goal's plan asks rows to be read: the modes that count toward the score and what a row in any other
 * mode is. 'counts' (the default) scores it like any row; 'attempt' records it as an attempt beside the score,
 * like declined, never as a failure. Without counting modes every mode counts.
 */
export interface CommTrialRules {
  countModes?: string[];
  otherMode?: 'counts' | 'attempt';
}

export function summarizeCommTrials(data: Record<string, unknown> | undefined, rules?: CommTrialRules): CommTrialSummary {
  const trials = commTrials(data);
  const byOutcome = Object.fromEntries(TRIAL_OUTCOMES.map(o => [o.id, 0])) as Record<TrialOutcome, number>;
  const bySupport = Object.fromEntries(SUPPORT_CODES.map(s => [s.code, 0])) as Record<SupportCode, number>;
  const atOrBelow = Object.fromEntries(SUPPORT_CODES.map(s => [s.code, 0])) as Record<SupportCode, number>;
  const modeCounts = new Map<string, number>();
  const counting = rules?.otherMode === 'attempt' && rules.countModes?.length ? new Set(rules.countModes) : null;
  let least: number | null = null;
  let otherMode = 0;
  let successes = 0;
  let notYet = 0;
  let repaired = 0;
  for (const t of trials) {
    byOutcome[t.outcome]++;
    bySupport[t.support]++;
    modeCounts.set(t.mode, (modeCounts.get(t.mode) ?? 0) + 1);
    const group = outcomeGroup(t.outcome);
    // A row in a mode the goal doesn't count is an attempt on record, never a failure; declined and
    // inaccessible stay in their own counts whatever the mode.
    if (counting && !counting.has(t.mode) && group !== 'excluded') { otherMode++; continue; }
    if (group === 'not-yet') notYet++;
    if (group !== 'success') continue;
    successes++;
    if (t.outcome === 'repaired') repaired++;
    const rank = supportRank(t.support);
    if (rank === null) continue;
    if (least === null || rank < least) least = rank;
    for (let r = rank; r < RANKED_SUPPORT.length; r++) atOrBelow[RANKED_SUPPORT[r]]++;
  }
  const scored = successes + notYet;
  return {
    attempts: trials.length,
    successes,
    notYet,
    declined: byOutcome.declined,
    inaccessible: byOutcome.inaccessible,
    scored,
    percent: scored > 0 ? (successes / scored) * 100 : null,
    byOutcome,
    byMode: [...modeCounts].map(([mode, count]) => ({ mode, count })),
    bySupport,
    leastSupport: least === null ? null : RANKED_SUPPORT[least],
    otherMode,
    atOrBelow,
    repaired,
  };
}

/** The result line on the Data Entry card, e.g. "75% (6/8) · 2 declined · 1 inaccessible · 11 attempts". */
export function commTrialsResultText(data: Record<string, unknown> | undefined, rules?: CommTrialRules): string {
  const s = summarizeCommTrials(data, rules);
  if (s.attempts === 0) return 'No opportunities recorded yet';
  const parts = [s.percent === null ? 'Not scored' : `${Math.round(s.percent * 10) / 10}% (${s.successes}/${s.scored})`];
  if (s.otherMode) parts.push(`${s.otherMode} in another mode`);
  if (s.declined) parts.push(`${s.declined} declined`);
  if (s.inaccessible) parts.push(`${s.inaccessible} inaccessible`);
  parts.push(`${s.attempts} ${s.attempts === 1 ? 'attempt' : 'attempts'}`);
  return parts.join(' · ');
}

/** The stored rows exactly as they are, readable or not. */
const rawTrials = (data: Record<string, any> | undefined): unknown[] => (data && Array.isArray(data.trials) ? data.trials : []);

/**
 * The session data with one more row (a copy). Rows this version can't read (from a newer version or a
 * hand-edited file) are kept as they are, never dropped by an edit.
 */
export function addCommTrial(data: Record<string, any>, trial: CommTrial): Record<string, any> {
  return { ...data, trials: [...rawTrials(data), trial] };
}

/**
 * The session data without the readable row at `index` (as commTrials numbers them); unchanged when there is
 * no such row. Unreadable rows stay.
 */
export function removeCommTrial(data: Record<string, any>, index: number): Record<string, any> {
  const raw = rawTrials(data);
  let seen = -1;
  const at = raw.findIndex(r => readTrial(r) !== null && ++seen === index);
  if (at < 0) return data;
  return { ...data, trials: raw.filter((_, i) => i !== at) };
}

/**
 * A legend ready to save from what was typed: blank labels and labels equal to the core label are dropped (the
 * core label shows), added modes need a label, and each label is cut to MAX_MODE_LABEL. Undefined when nothing is
 * customized, so a student without changes stores nothing. Core modes can't be removed: there is no field for it.
 */
export function cleanModeLegend(labels: Partial<Record<string, string>>, extra: { id: string; label: string }[]): CommModeLegend | undefined {
  const cleanLabels: Partial<Record<CoreCommModeId, string>> = {};
  for (const m of CORE_COMM_MODES) {
    const label = (labels[m.id] ?? '').trim().slice(0, MAX_MODE_LABEL);
    if (label && label !== m.label) cleanLabels[m.id] = label;
  }
  const coreIds = new Set<string>(CORE_COMM_MODES.map(m => m.id));
  const cleanExtra = extra
    .map(m => ({ id: m.id, label: m.label.trim().slice(0, MAX_MODE_LABEL) }))
    .filter(m => m.id && m.label && !coreIds.has(m.id))
    .slice(0, MAX_EXTRA_MODES);
  const legend: CommModeLegend = {
    ...(Object.keys(cleanLabels).length ? { labels: cleanLabels } : {}),
    ...(cleanExtra.length ? { extra: cleanExtra } : {}),
  };
  return Object.keys(legend).length ? legend : undefined;
}
