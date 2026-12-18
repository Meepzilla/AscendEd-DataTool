import { intelligibilitySentences, isIntelligibilityGoal, withIntelligibilitySettings } from './intelligibility';
import type { Goal, SessionData, Student } from './types';
import {
  BEHAVIOR_GOAL_TYPES, INTERVAL_METHODS, captureTypeOf, toolTypeOf, goalDirection, countsCommEmerging, isUnknownCommFunction, measuresCommUses, summarizeAbc, summarizeCommunicationFunctions,
  median, summarizeDuration, summarizeFrequency, summarizeIntervals, summarizeLatency,
  commFunctionsFor, STORY_PARTS, averageStoryPart, STORY_LINKING_WORDS, linkingWordField, topTied, joinWithAnd, type AbcIncident,
} from './goal-constants';
import { goalMeasure, goalMeasureInfo, goalNotes, goalResponses, isLatencyGoal, meetsTarget, sessionMeetsTarget, promptTotals, usesPromptCounters, withoutRunningTimers } from './goal-measures';
import { getGoalTypeDef } from './goal-types';
import { compareSessionsOldestFirst, formatDate, formatDateOnly, formatGoalTarget, goalTypeLabel, parseDateOnly, plural } from './helpers';
import { timePatterns, TIMING_MEASURE_LABELS, WEEKDAY_NAMES } from './behavior-timing';
import { formatGasLevel, isGasGoal } from './gas';
import { formatSampleLength, goalSampleUnit, isSampleGoal, sessionMatchesGoalUnit, sessionSampleUnit, summarizeSample, utteranceLengths } from './language-sample';
import { ITEM_MASTERY_RUN, itemHistory, listItems, type ItemHistory } from './item-mastery';
import { VOCAB_GENERALIZED_SESSIONS, goalWordCategory, vocabUnitWord, vocabularyGrowthHistory } from './vocabulary-growth';
import type { TaskStepScore } from './task-analysis';
import { trendWeight } from './trial-weights';
import { aimStartDate, itemMasteryThroughPeriod, itemsNeedingPractice, vocabularyTotals } from './report-chart-views';
import { AIM_RULE_SESSIONS, aimLine, aimStatus, aimValueAt, masterySessions, type AimLine, type AimStatus } from './aim-line';
import { masteryReached, masteryRuleText, masteryWindow, trialRulesOf } from './goal-plan';
import {
  RANKED_SUPPORT, SUPPORT_CODES, barrierLabel, commTrials, modeLabel, outcomeGroup, studentModes, summarizeCommTrials, type CommMode, type SupportCode,
} from './communication-trials';
import { barrierSummary, cleanSupportsPresent } from './comm-views';

// A written summary of a student's data for a date range, built from fixed sentence patterns (no AI).
// Each goal is analysed once (analyzeGoal): average, range, latest value, how often and how many sessions in
// a row the target was met, and the trend (a straight line fitted through all sessions). The narrative has
// an overview of all goals, then a paragraph per goal (detailed) or one line per goal (brief), with details
// that fit the goal type and, optionally, a suggested next step. The student is referred to by first name.

export type NarrativeStyle = 'detailed' | 'brief';

export interface NarrativeOptions {
  style?: NarrativeStyle;
  /** Add a data-based suggestion per goal (e.g. raise the target after it was met several times in a row). */
  nextSteps?: boolean;
}

const PROMPT_NAMES: Record<string, string> = {
  Visual: 'visual', Verbal: 'verbal', Gestural: 'gestural', PartialPhysical: 'partial physical', Imitation: 'imitation',
};

const round = (n: number, digits = 1) => Number(n.toFixed(digits));
const pct = (n: number) => `${Math.round(n)}%`;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const avg = (values: number[]) => (values.length ? sum(values) / values.length : 0);

/** What the goal's measure is called in a sentence, e.g. "accuracy", "the number of occurrences". */
function measureName(goal: Goal): string {
  return getGoalTypeDef(goal).narrativeNoun(goal);
}

/** Like formatValue, but a GAS level is just its number: used inside brackets and ranges, where the level's
 *  wording in brackets would nest ("range -2 (much less than expected) to +1 (...)"). */
function formatValueShort(goal: Goal, value: number): string {
  return isGasGoal(goal) ? formatGasLevel(round(value)) : formatValue(goal, value);
}

/** A value with the goal's unit, e.g. "72%", "3.5 min", "4 out of 5"; counts are plain numbers. */
function formatValue(goal: Goal, value: number): string {
  return getGoalTypeDef(goal).formatValue(goal, value);
}

/** How much change over the period counts as a real trend: 5 points on a percent scale, otherwise 10%. */
function trendThreshold(goal: Goal, values: number[]): number {
  const info = goalMeasureInfo(goal);
  if (info.unit === '%') return 5;
  if (info.max) return info.max * 0.1;
  return Math.max(0.5, avg(values) * 0.1);
}

// Mastery (the target met in a number of sessions in a row, 3 unless the goal sets it) is masterySessions(goal).
// Fewer sessions than this are too few to call a trend.
const MIN_TREND_SESSIONS = 3;

type TrendKind = 'improving' | 'declining' | 'stable' | 'too few';
type GoalStatus = 'met' | 'improving' | 'declining' | 'stable' | 'too few' | 'no data';

interface GoalAnalysis {
  goal: Goal;
  number: number; // 1-based position in the narrative
  recorded: { session: SessionData; data: Record<string, any>; value: number }[];
  values: number[];
  average: number;
  low: number;
  high: number;
  latest: { date: string; value: number } | null;
  target?: number;
  metCount: number;
  latestMet: boolean | null;
  /** Sessions in a row, ending with the latest, that met the target. */
  streak: number;
  trend: { kind: TrendKind; from: number; to: number };
  status: GoalStatus;
  /** Item mastery goals: each item, mastered or not, counting the sessions before the period too. */
  items?: ItemHistory[];
  /** Latency data with trials but no measure (no response in any trial). */
  unmeasured: Record<string, any>[];
  /** Dates of the sessions in `unmeasured`. */
  unmeasuredDates: string[];
  /** The most recent session is one of those (so `latest` is the most recent session with a measure). */
  latestUnanswered: boolean;
  /** Sessions in a row that count as mastery for this goal. */
  mastery: number;
  /** The aim line (baseline to target by the target date) and where the student is against it. */
  aim: AimLine | null;
  aimStatus: AimStatus | null;
  /** Language-sample sessions counted in the other unit (excluded from stats & MLU pooling). */
  excludedSampleCount: number;
  /** Communication Trials sessions with attempts but nothing scored (only declined, inaccessible or another
   *  mode): no measure, but their attempts are still reported. */
  unscored: Record<string, any>[];
  /** The sessions of `unscored`. */
  unscoredSessions: SessionData[];
}

/**
 * The trend as a straight line fitted through every session (least squares), with x as elapsed days
 * from the first session, so sessions a month apart count more than sessions a day apart. Reported
 * as the line's value at the first and last session dates, unclamped: a steep line through few
 * sessions can overshoot the values actually recorded (e.g. 108% or -2 occurrences), and those ends
 * are the fitted values at those dates, not observed ones.
 */
function localDayTime(raw: string): number {
  const d = parseDateOnly(raw);
  return Number.isNaN(d.getTime()) ? NaN : new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function fitTrend(goal: Goal, points: { date: string; value: number; weight?: number }[]): GoalAnalysis['trend'] {
  const sorted = [...points].sort((a, b) => {
    const ta = parseDateOnly(a.date).getTime();
    const tb = parseDateOnly(b.date).getTime();
    if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
    if (Number.isNaN(ta)) return 1;
    if (Number.isNaN(tb)) return -1;
    return ta - tb;
  });
  const values = sorted.map(p => p.value);
  const n = values.length;
  if (n < MIN_TREND_SESSIONS) return { kind: 'too few', from: values[0] ?? 0, to: values[n - 1] ?? 0 };
  const rawTimes = sorted.map(p => parseDateOnly(p.date).getTime());
  const first = rawTimes[0];
  // Elapsed days from the first session; falls back to session order if a date does not parse.
  const xs = rawTimes.some(Number.isNaN)
    ? sorted.map((_, i) => i)
    : rawTimes.map(t => (t - first) / 86400000);
  // Each session counts by its weight: its opportunities for a trial-based goal (trendWeight), so a session with
  // 1 response out of 1 pulls the line a fifth as much as one with 5 out of 5. Equal weights give the plain fit.
  const raw = sorted.map(p => (p.weight !== undefined && Number.isFinite(p.weight) ? Math.max(p.weight, 0) : 1));
  const weights = raw.some(w => w > 0) ? raw : raw.map(() => 1);
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const wavg = (nums: number[]) => nums.reduce((sum, v, i) => sum + v * weights[i], 0) / totalWeight;
  const meanX = wavg(xs);
  const meanY = wavg(values);
  // All sessions on the same local calendar day: no multi-day span to fit against, so the line is flat at the mean.
  const dayTimes = sorted.map(p => localDayTime(p.date));
  const allSameLocalDay = !dayTimes.some(Number.isNaN) && dayTimes[n - 1] - dayTimes[0] <= 0;
  if (allSameLocalDay || xs[n - 1] - xs[0] <= 0) return { kind: 'stable', from: meanY, to: meanY };
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += weights[i] * (x - meanX) * (values[i] - meanY); den += weights[i] * (x - meanX) ** 2; });
  const slope = den ? num / den : 0;
  const from = meanY + slope * (xs[0] - meanX);
  const to = meanY + slope * (xs[n - 1] - meanX);
  if (Math.abs(to - from) < trendThreshold(goal, values)) return { kind: 'stable', from, to };
  const better = goalDirection(goal) === 'decrease' ? to < from : to > from;
  return { kind: better ? 'improving' : 'declining', from, to };
}

function analyzeGoal(goal: Goal, number: number, sessions: SessionData[], history?: SessionData[]): GoalAnalysis {
  const rawWithData = sessions
    .map(session => {
      const data = session.goals?.find(g => g.goalId === goal.id)?.data;
      if (!data) return { session, data: undefined };
      // Intelligibility sessions saved before their settings were stamped read their defaults from the goal as it
      // was recorded (the session's own goal header), not from today's goal text.
      const recordedAs = isIntelligibilityGoal(goal) ? session.originalGoalHeaders?.find(h => h.id === goal.id) ?? goal : null;
      return { session, data: withoutRunningTimers(recordedAs ? withIntelligibilitySettings(recordedAs, data) : data) };
    })
    .filter((r): r is { session: SessionData; data: Record<string, any> } => !!r.data);
  const sampleGoal = isSampleGoal(goal);
  const excludedSampleCount = sampleGoal
    ? rawWithData.filter(r => utteranceLengths(r.data).length > 0 && !sessionMatchesGoalUnit(r.data, goal)).length
    : 0;
  const withData = (sampleGoal ? rawWithData.filter(r => sessionMatchesGoalUnit(r.data, goal)) : rawWithData)
    .map(r => ({ ...r, value: goalMeasure(goal, r.data) }));
  const recorded = withData
    .filter((r): r is typeof r & { value: number } => r.value !== null)
    // Oldest first, whatever order the caller passed the sessions in, so the latest session, the
    // target streak and the trend all read the sessions in date order.
    .sort((x, y) => compareSessionsOldestFirst(x.session, y.session));
  const isVocabGrowth = captureTypeOf(goal) === 'VOCABULARY_GROWTH';
  if (isVocabGrowth && recorded.length > 0) {
    // Words used before the period count toward the running total but aren't new again in it.
    const totals = vocabularyTotals(goal, recorded, history);
    recorded.forEach((r, i) => { r.value = totals[i]; });
  }
  // Latency sessions where the student never responded have no time to average, but they are data (and a
  // target can't have been met in them).
  const unmeasuredRows = isLatencyGoal(goal)
    ? withData.filter(r => r.value === null && summarizeLatency(r.data).trialCount > 0)
    : [];
  const unmeasured = unmeasuredRows.map(r => r.data);
  const unscoredRows = captureTypeOf(goal) === 'COMMUNICATION_TRIALS'
    ? withData.filter(r => r.value === null && commTrials(r.data).length > 0)
    : [];
  const unscored = unscoredRows.map(r => r.data);
  const lastRow = [...recorded, ...unmeasuredRows].sort((x, y) => compareSessionsOldestFirst(x.session, y.session)).pop();
  const latestUnanswered = !!lastRow && lastRow.value === null;
  const values = recorded.map(r => r.value);
  const target = goal.sessionTargetValue;
  const met = recorded.map(r =>
    target !== undefined && (isVocabGrowth ? meetsTarget(goal, r.value, target) : sessionMeetsTarget(goal, r.data, target)),
  );
  // The streak runs back from the latest session over every session with data, in date order: a latency
  // session with no response (no time to chart) still breaks it, since the target can't have been met in it.
  const timeline = [...recorded.map((r, i) => ({ session: r.session, met: met[i] })), ...unmeasuredRows.map(r => ({ session: r.session, met: false }))]
    .sort((x, y) => compareSessionsOldestFirst(x.session, y.session));
  let streak = 0;
  for (let i = timeline.length - 1; i >= 0 && timeline[i].met; i--) streak++;
  const trend = fitTrend(goal, recorded.map(r => ({ date: r.session.date, value: r.value, weight: trendWeight(goal, r.data) })));
  const last = recorded[recorded.length - 1];
  const mastery = masterySessions(goal);
  const status: GoalStatus = recorded.length === 0 ? 'no data'
    // Mastery: the target met in X sessions in a row, or in X of the last Y when the goal plan sets a window.
    : target !== undefined && masteryReached(goal, mastery, timeline.map(t => t.met)) ? 'met'
    : trend.kind;
  // Without a baseline date the aim line starts at this goal's first recorded session (in the whole history, not
  // just this period), as on the Reports chart.
  const aim = aimLine(goal, aimStartDate(goal, recorded[0]?.session.date, history));
  const points = recorded.map(r => ({ date: r.session.date, value: r.value }));
  return {
    mastery, aim, aimStatus: aimStatus(goal, aim, points),
    excludedSampleCount,
    items: isItemMasteryGoal(goal) ? itemMasteryThroughPeriod(goal, recorded, history).items : undefined,
    goal, number, recorded, values, target, streak, trend, status, unmeasured, unscored,
    unscoredSessions: unscoredRows.map(r => r.session),
    unmeasuredDates: unmeasuredRows.map(r => r.session.date),
    latestUnanswered,
    average: avg(values),
    low: values.length ? Math.min(...values) : 0,
    high: values.length ? Math.max(...values) : 0,
    latest: last ? { date: last.session.date, value: last.value } : null,
    metCount: met.filter(Boolean).length,
    latestMet: target === undefined || !last ? null : latestUnanswered ? false : met[met.length - 1],
  };
}

/** Where the student is against the aim line (from the baseline to the target by the target date). */
function aimSentence(name: string, a: GoalAnalysis): string | null {
  if (!a.aim || !a.aimStatus || !a.latest) return null;
  const expected = aimValueAt(a.aim, a.latest.date);
  const line = `the aim line (from a baseline of ${formatValue(a.goal, a.aim.start.value)} to ${formatValue(a.goal, a.aim.end.value)} by ${formatDate(new Date(a.aim.end.time))})`;
  return a.aimStatus === 'behind'
    ? `The last ${AIM_RULE_SESSIONS} sessions were ${goalDirection(a.goal) === 'decrease' ? 'above' : 'below'} ${line}, which expected about ${formatValue(a.goal, expected)} by now.`
    : `${name} is on track with ${line}, which expected about ${formatValue(a.goal, expected)} by the most recent session.`;
}

function trendSentence(name: string, a: GoalAnalysis): string {
  const { kind, from, to } = a.trend;
  const span = `from about ${formatValueShort(a.goal, from)} at the start of the period to about ${formatValueShort(a.goal, to)} at the end`;
  if (kind === 'too few') return '';
  if (kind === 'stable') return `${name}'s performance stayed fairly steady over the period (about ${formatValueShort(a.goal, avg([from, to]))}).`;
  return `Across all sessions, the trend went ${span}, ${kind === 'improving' ? 'showing progress toward the goal' : 'moving away from the goal'}.`;
}

/**
 * A data-based suggestion for the goal, worded as something to consider. Goals without a target are
 * described against the goal's direction only, never "the target".
 */
function nextStep(a: GoalAnalysis): string | null {
  const hasTarget = a.target !== undefined;
  // For a decrease goal (less behavior is better) a harder target is a lower one, and "short of it" is above it.
  const decrease = goalDirection(a.goal) === 'decrease';
  if (a.status === 'no data') return 'Collect data on this goal to monitor progress.';
  if (a.status === 'met') {
    // A target already at the end of the scale (0 incidents, 100%, a rating of 5) can't be made harder.
    const max = goalMeasureInfo(a.goal).max;
    const atLimit = a.target !== undefined && (decrease ? a.target <= 0 : max !== undefined && a.target >= max);
    const window = masteryWindow(a.goal, a.mastery);
    const how = window === null ? `in ${a.streak} sessions in a row` : `in ${a.mastery} of the last ${window} sessions`;
    return atLimit
      ? `The target was met ${how}; consider moving to the next step for this skill or reducing support.`
      : `The target was met ${how}; consider ${decrease ? 'lowering' : 'raising'} the target or moving to the next step for this skill.`;
  }
  if (a.status === 'too few') return 'More sessions are needed before a trend can be judged.';
  // A goal whose latest session met the target isn't told it is moving away from it, whatever the trend.
  if (a.status === 'declining' && a.latestMet) {
    return 'The target was met in the most recent session, but the overall trend is moving away from the goal; keep monitoring.';
  }
  if (a.status === 'declining') {
    return `Performance is moving away from the goal; consider reviewing supports or activities${hasTarget ? ', or the target' : ''}.`;
  }
  if (a.status === 'stable' && hasTarget && a.latestMet === false && a.values.length >= 5) {
    return `Progress has levelled off ${decrease ? 'above' : 'below'} the target; consider adjusting the approach or the level of support.`;
  }
  if (a.aimStatus === 'behind') return `The last ${AIM_RULE_SESSIONS} sessions were ${decrease ? 'above' : 'below'} the aim line; consider changing the instruction or support for this goal.`;
  if (a.latestMet) return `The target was met in the most recent session; keep monitoring until it is met in ${masteryWindow(a.goal, a.mastery) === null ? `${plural(a.mastery, 'session')} in a row` : `${masteryRuleText(a.goal, a.mastery)} sessions`}.`;
  if (a.status === 'improving') return `Progress is moving ${hasTarget ? 'toward the target' : 'in the right direction'}; continue the current approach and keep monitoring.`;
  return null;
}

/** Task analysis: the steps done independently in the latest session, and the step that most often needed help. */
function taskAnalysisSentence(name: string, data: Record<string, any>[]): string | null {
  const sessions = data
    .map(d => (Array.isArray(d.steps) ? d.steps as TaskStepScore[] : []).filter(s => s && s.level && s.level !== 'NotDone'))
    .filter(s => s.length);
  if (!sessions.length) return null;
  const latest = sessions[sessions.length - 1];
  const independent = latest.filter(s => s.level === 'Independent').length;
  const needed = new Map<string, number>();
  sessions.forEach(steps => steps.filter(s => s.level !== 'Independent').forEach(s => needed.set(s.label, (needed.get(s.label) ?? 0) + 1)));
  const hardest = [...needed.entries()].sort((a, b) => b[1] - a[1])[0];
  const latestText = `In the most recent session, ${name} did ${independent} of ${plural(latest.length, 'step')} independently.`;
  return hardest
    ? `${latestText} The step that most often needed support was "${hardest[0]}" (${plural(hardest[1], 'session')}).`
    : latestText;
}

/** Language sample: utterances sampled, the MLU across the samples and the longest utterance. */
function languageSampleSentence(name: string, goal: Goal, data: Record<string, any>[], excludedFromGoal = 0): string | null {
  const unit = goalSampleUnit(goal);
  // Only samples counted in the goal's current unit are pooled: mixing words and morphemes would
  // manufacture an MLU change out of the unit switch alone. Left-out samples are named as such.
  const sampled = data.filter(d => utteranceLengths(d).length);
  const inUnit = sampled.filter(d => sessionSampleUnit(d, { sampleUnit: unit }) === unit);
  const lengths = inUnit.flatMap(d => utteranceLengths(d));
  if (!lengths.length) return null;
  const summary = summarizeSample(lengths);
  const first = summarizeSample(utteranceLengths(inUnit[0]));
  const last = summarizeSample(utteranceLengths(inUnit[inUnit.length - 1]));
  const change = inUnit.length > 1 && first.mlu !== null && last.mlu !== null
    ? ` The MLU went from ${formatSampleLength(first.mlu, unit)} in the first sample to ${formatSampleLength(last.mlu, unit)} in the most recent one.`
    : '';
  const excluded = excludedFromGoal + (sampled.length - inUnit.length);
  const otherUnit = unit === 'morphemes' ? 'words' : 'morphemes';
  const note = excluded > 0
    ? ` ${plural(excluded, 'sample')} counted in ${otherUnit} ${excluded === 1 ? 'is' : 'are'} not included, because the goal now counts ${unit}.`
    : '';
  return `${plural(summary.utterances, 'utterance')} were sampled, with an overall MLU of ${formatSampleLength(summary.mlu ?? 0, unit)}; the longest utterance was ${formatSampleLength(summary.longest, unit)}.${change}${note}`;
}

/**
 * Item mastery: how many of the items are mastered, which ones, and which still need work (missed at least once).
 * `items` counts the sessions before the period too (see itemMasteryThroughPeriod); without it, just `data`.
 */
/** Item mastery goals, built-in or of a custom item-mastery type. */
const isItemMasteryGoal = (goal: Goal) =>
  captureTypeOf(goal) === 'ITEM_MASTERY' || (captureTypeOf(goal) === 'CUSTOM' && goal.customType?.kind === 'items');

function itemMasterySentence(name: string, goal: Goal, data: Record<string, any>[], items?: ItemHistory[]): string | null {
  const history = (items ?? itemHistory(data, listItems(goal))).filter(h => h.tries > 0);
  if (!history.length) return null;
  const total = Math.max(listItems(goal).length, history.length);
  const mastered = history.filter(h => h.mastered).map(h => h.label);
  const working = itemsNeedingPractice(history).slice(0, 5).map(h => h.label);
  const quote = (items: string[]) => items.map(i => `"${i}"`).join(', ');
  const lines = [`${name} has mastered ${mastered.length} of ${plural(total, 'item')} (correct ${ITEM_MASTERY_RUN} sessions in a row)${mastered.length ? `: ${quote(mastered.slice(0, 15))}${mastered.length > 15 ? ' and more' : ''}` : ''}.`];
  if (working.length) lines.push(`Items that most need practice: ${quote(working)}.`);
  return lines.join(' ');
}

function vocabularyGrowthSentence(name: string, goal: Goal, data: Record<string, any>[]): string | null {
  const history = vocabularyGrowthHistory(
    goal,
    data.map((d, i) => ({ date: String(i), data: d })),
  );
  if (history.wordBank.length === 0) return null;
  const targetCat = goalWordCategory(goal);
  // The words the goal's measure counts: used unprompted in the goal's category (see countsForGoal).
  const acquired = history.wordBank.filter(w => w.countsForGoal);
  const generalized = acquired.filter(w => w.generalizedForGoal);
  const lines: string[] = [];
  if (acquired.length > 0) {
    const sample = acquired.slice(-6).map(w => `"${w.word}"`).join(', ');
    lines.push(
      `${name} used ${acquired.length} unique unprompted ${vocabUnitWord(targetCat, acquired.length)} across the period${generalized.length ? ` (${generalized.length} generalized across ${VOCAB_GENERALIZED_SESSIONS}+ sessions)` : ''}, including ${sample}.`,
    );
  }
  if (history.totalPromptedOnly > 0) {
    lines.push(`${history.totalPromptedOnly} additional ${vocabUnitWord(targetCat, history.totalPromptedOnly)} ${history.totalPromptedOnly === 1 ? 'was' : 'were'} used only with a prompt.`);
  }
  if ((targetCat === 'all' || history.byCategory.length > 1) && history.byCategory.length > 0) {
    const parts = history.byCategory
      .filter(c => c.unprompted > 0)
      .map(c => `${c.unprompted} ${vocabUnitWord(c.category, c.unprompted)}`);
    if (parts.length > 1) lines.push(`By word type: ${joinWithAnd(parts)}.`);
  }
  return lines.join(' ') || null;
}

/**
 * Communication Trials over the period: attempts, successes out of the scored opportunities, what was recorded
 * but not scored (declined, inaccessible, another mode: never failures), the modes used and the supports that
 * led to a success. Access barriers are never read.
 */
function commTrialsSentences(name: string, goal: Goal, data: Record<string, any>[], modes: CommMode[]): string[] {
  const rules = trialRulesOf(goal);
  const pooled = { trials: data.flatMap(d => (Array.isArray(d.trials) ? d.trials : [])) };
  const s = summarizeCommTrials(pooled, rules);
  if (s.attempts === 0) return [];
  const lines: string[] = [];
  const scoredPart = s.scored > 0
    ? `${s.successes} of ${(s.scored === 1 ? '1 scored opportunity' : `${s.scored} scored opportunities`)} ${s.successes === 1 ? 'was' : 'were'} successful (${pct((s.successes / s.scored) * 100)})`
    : 'none could be scored';
  lines.push(`${name} made ${plural(s.attempts, 'communication attempt')} in any mode; ${scoredPart}.`);
  const unscored = [
    s.declined ? `${s.declined} declined` : null,
    s.inaccessible ? `${s.inaccessible} inaccessible` : null,
    s.otherMode ? `${s.otherMode} in a mode the goal does not count` : null,
  ].filter((p): p is string => !!p);
  if (unscored.length) lines.push(`Also recorded as attempts and left out of the score: ${joinWithAnd(unscored)}.`);
  const byMode = [...s.byMode].sort((a, b) => b.count - a.count);
  if (byMode.length) lines.push(`${byMode.length === 1 ? 'Mode' : 'Modes'} used: ${joinWithAnd(byMode.map(m => `${modeLabel(modes, m.mode)} (${m.count})`))}.`);

  // Successes by the least support that made them accessible; a row in a mode the goal doesn't count isn't a success.
  const counting = rules?.otherMode === 'attempt' && rules.countModes?.length ? new Set(rules.countModes) : null;
  const successSupport = Object.fromEntries(SUPPORT_CODES.map(c => [c.code, 0])) as Record<SupportCode, number>;
  for (const t of commTrials(pooled)) {
    if (outcomeGroup(t.outcome) !== 'success' || (counting && !counting.has(t.mode))) continue;
    successSupport[t.support]++;
  }
  const supportParts = SUPPORT_CODES.filter(c => successSupport[c.code] > 0).map(c => `${c.label.toLowerCase()} ${successSupport[c.code]}`);
  if (supportParts.length) lines.push(`Successful responses by support: ${joinWithAnd(supportParts)}.`);
  if (s.leastSupport && s.leastSupport !== RANKED_SUPPORT[0]) {
    lines.push(`No success was independent this period; the least support that led to a success was ${SUPPORT_CODES.find(c => c.code === s.leastSupport)!.label.toLowerCase()}.`);
  }
  return lines;
}

/** Goal types whose reports show the session's access barriers beside the data. */
const BARRIER_GOAL_TYPES = new Set(['COMMUNICATION_TRIALS', 'COMMUNICATION_DURATION']);

/**
 * How often access barriers were noted in the goal's sessions, as context for its figures. Barriers belong to the
 * session and never enter a score; this only names them.
 */
function accessBarrierSentence(goal: Goal, sessions: SessionData[]): string | null {
  if (!BARRIER_GOAL_TYPES.has(captureTypeOf(goal))) return null;
  const s = barrierSummary(sessions.map(session => ({ session, data: {} })));
  if (!s.withBarriers) return null;
  const list = joinWithAnd(s.byBarrier.map(b => `${barrierLabel(b.id).toLowerCase()} (${plural(b.count, 'session')})`));
  return `Access barriers were noted in ${s.withBarriers} of ${plural(s.sessions, 'session')}: ${list}. They are reported as context and do not change any score.`;
}

/** Communication Duration: the supports noted as present, by how many sessions had each. */
function commDurationSupportsSentence(data: Record<string, any>[]): string | null {
  const sessions = data.map(d => cleanSupportsPresent(d.supportsPresent));
  const noted = sessions.filter(s => s.length > 0).length;
  if (!noted) return null;
  const parts = SUPPORT_CODES
    .map(c => ({ label: c.label.toLowerCase(), n: sessions.filter(s => s.includes(c.code)).length }))
    .filter(p => p.n > 0)
    .map(p => `${p.label} (${plural(p.n, 'session')})`);
  return `Supports present while engaged: ${joinWithAnd(parts)}.`;
}

/** Extra sentences that fit the goal's type, over the sessions with data. */
function detailSentences(name: string, goal: Goal, data: Record<string, any>[], excludedSampleCount = 0, items?: ItemHistory[], modes: CommMode[] = studentModes()): string[] {
  const type = captureTypeOf(goal);
  // Communication goals recorded with a behavior tool get the tool's figures, in their own words.
  const tool = toolTypeOf(type);
  const communication = tool !== type;
  const episodeWord = communication ? 'period' : 'episode';
  const lines: string[] = [];
  const total = (field: string) => sum(data.map(d => Number(d[field]) || 0));

  if (type === 'TASK_ANALYSIS') {
    const line = taskAnalysisSentence(name, data);
    if (line) lines.push(line);
  }
  if (isSampleGoal(goal)) {
    const line = languageSampleSentence(name, goal, data, excludedSampleCount);
    if (line) lines.push(line);
  }
  if (isItemMasteryGoal(goal)) {
    const line = itemMasterySentence(name, goal, data, items);
    if (line) lines.push(line);
  }
  if (type === 'VOCABULARY_GROWTH') {
    const line = vocabularyGrowthSentence(name, goal, data);
    if (line) lines.push(line);
  }
  if (type === 'COMMUNICATION_TRIALS') lines.push(...commTrialsSentences(name, goal, data, modes));
  if (type === 'INTELLIGIBILITY') lines.push(...intelligibilitySentences(name, goal, data));

  // Intelligibility counts words or utterances understood, said in its own sentences above, not responses.
  const responses = type === 'INTELLIGIBILITY' ? [] : data.map(d => goalResponses(goal, d)).filter((r): r is NonNullable<typeof r> => !!r);
  if (responses.length) {
    const c = sum(responses.map(r => r.correct));
    const i = sum(responses.map(r => r.incorrect));
    const a = sum(responses.map(r => r.approximate));
    const parts = [plural(c, 'correct response'), plural(i, 'incorrect response'), ...(a ? [plural(a, 'approximation')] : [])];
    const list = parts.length === 3 ? `${parts[0]}, ${parts[1]} and ${parts[2]}` : parts.join(' and ');
    lines.push(`Across all trials, ${name} gave ${list} out of ${c + i + a} opportunities.`);
  }

  if (type === 'FLUENCY_SYLLABLE_STUTTER') {
    const syllables = total('totalSyllables');
    const types = [['blocks', total('blocks')], ['repetitions', total('repetitions')], ['prolongations', total('prolongations')], ['interjections', total('interjections')]] as [string, number][];
    const top = types.filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1]);
    lines.push(`${plural(syllables, 'syllable')} were sampled, with ${plural(total('stutteredSyllables'), 'stuttered syllable')}.${top.length ? ` The most frequent dysfluency type was ${top[0][0]} (${top[0][1]}).` : ''}`);
  }

  if (type === 'STORY_ELEMENTS') {
    // Each part's average over the sessions where it was assessed; parts never assessed are left out.
    const parts = STORY_PARTS.flatMap(p => {
      const score = averageStoryPart(data, p.key);
      return score === null ? [] : [{ label: p.label as string, score }];
    });
    const strong = parts.filter(p => p.score >= 1.5).map(p => p.label.toLowerCase());
    const weak = parts.filter(p => p.score < 1).map(p => p.label.toLowerCase());
    if (strong.length) lines.push(`Story parts ${name} included most consistently: ${strong.join(', ')}.`);
    if (weak.length) lines.push(`Story parts that were often missing or partial: ${weak.join(', ')}.`);
    const words = STORY_LINKING_WORDS.map(w => [w, total(linkingWordField(w))] as [string, number]).filter(([, n]) => n > 0);
    if (words.length) lines.push(`${name} used ${plural(sum(words.map(([, n]) => n)), 'linking word')} (${words.map(([w, n]) => `"${w}" ${n}`).join(', ')}).`);
  }

  if (type === 'COMMUNICATION_FUNCTIONS') {
    const summary = data.map(d => summarizeCommunicationFunctions(d));
    const spontaneous = sum(summary.map(s => s.spontaneous));
    const emerging = sum(summary.map(s => s.emerging));
    const prompted = sum(summary.map(s => s.prompted));
    const countsEmerging = countsCommEmerging(goal);
    // Unknown (function couldn't be told) isn't a function the student used: it has its own sentence below.
    const realFunctions = commFunctionsFor(data).filter(f => !isUnknownCommFunction(f.key));
    const bySpontaneous = realFunctions
      .map(f => ({ label: f.label.toLowerCase(), u: total(`${f.key}Spontaneous`) + (countsEmerging ? total(`${f.key}Emerging`) : 0) }))
      .filter(f => f.u > 0).sort((x, y) => y.u - x.u);
    if (emerging > 0) {
      lines.push(`${name} used communicative functions ${spontaneous} times spontaneously, ${emerging} times in an emerging form without a prompt, and ${prompted} times with a prompt.`);
    } else {
      lines.push(`${name} used communicative functions ${spontaneous} times spontaneously and ${prompted} times with a prompt.`);
    }
    if (bySpontaneous.length) lines.push(`The functions used most often ${countsEmerging ? 'without a prompt' : 'spontaneously'} were ${bySpontaneous.slice(0, 3).map(f => `${f.label} (${f.u})`).join(', ')}.`);
    const emergingByFunction = realFunctions
      .map(f => ({ label: f.label.toLowerCase(), e: total(`${f.key}Emerging`) }))
      .filter(f => f.e > 0).sort((x, y) => y.e - x.e);
    if (emergingByFunction.length) {
      lines.push(`Functions used in an emerging form without a prompt (${countsEmerging ? 'counted toward the goal' : 'recorded, but not counted toward the goal'}) included ${emergingByFunction.slice(0, 3).map(f => `${f.label} (${f.e})`).join(', ')}.`);
    }
    const unknownTotal = sum(summary.map(s => s.unknown.total));
    if (unknownTotal > 0) {
      const parts = ([['spontaneous', 'spontaneous'], ['emerging', 'in an emerging form'], ['prompted', 'with a prompt']] as const)
        .map(([k, words]) => [sum(summary.map(s => s.unknown[k])), words] as const)
        .filter(([n]) => n > 0)
        .map(([n, words]) => `${n} ${words}`);
      lines.push(`${name} also communicated ${plural(unknownTotal, 'time')} where the function couldn't be determined (${parts.join(', ')}); these were recorded but not counted toward the goal.`);
    }
  }

  if (type === 'GOAL_ATTAINMENT_SCALE') {
    // The T-score is a per-student composite over all GAS goals, so it is not computed here; the
    // GAS section of the analysis report shows it. This branch names the per-goal picture.
    // The latest level, and how many sessions met the target, are already stated with every goal type's
    // summary, so this only names what 0 means when the target isn't 0 (where "met" differs from "expected").
    const levels = data.map(d => goalMeasure(goal, d)).filter((v): v is number => v !== null);
    if (levels.length && Number(goal.sessionTargetValue ?? 0) !== 0) {
      const atOrAbove = levels.filter(v => v >= 0).length;
      lines.push(`${name} reached or exceeded the expected outcome (level 0) in ${atOrAbove} of ${plural(levels.length, 'session')}.`);
    }
  }

  if (tool === 'BEHAVIOR_FREQUENCY') {
    // Only sessions with an observation time count toward the rate, on both sides of the division (as for duration).
    const observedSessions = data.map(d => summarizeFrequency(d)).filter(s => s.minutes > 0);
    const minutes = sum(observedSessions.map(s => s.minutes));
    const count = sum(observedSessions.map(s => s.count));
    const scope = observedSessions.length < data.length ? ` (in the ${plural(observedSessions.length, 'session')} with an observation time)` : '';
    if (minutes > 0) lines.push(`Over ${round(minutes)} observed minutes${scope}, this is a rate of ${round((count / minutes) * 60)} per hour.`);
  }

  if (type === 'BEHAVIOR_ABC') {
    const perSession = data.map(d => summarizeAbc(d));
    const abc = summarizeAbc({ incidents: data.flatMap(d => (Array.isArray(d.incidents) ? d.incidents : []) as AbcIncident[]) });
    const incidentCount = sum(perSession.map(a => a.incidentCount));
    const problemCount = sum(perSession.map(a => a.problemCount));
    const replacementCount = sum(perSession.map(a => a.replacementCount));
    lines.push(`${plural(incidentCount, 'incident')} ${incidentCount === 1 ? 'was' : 'were'} recorded: ${problemCount} with problem behavior and ${replacementCount} where ${name} used the replacement skill.`);
    // Every choice tied for the most, since an incident can have several of each.
    const most = (tally: [string, number][], one: string, many: string, format = (v: string) => `"${v}"`) => {
      const top = topTied(tally);
      return `${top.length === 1 ? one : many} ${joinWithAnd(top.map(([v]) => format(v)))} (${top[0][1]}${top.length > 1 ? ' each' : ''}).`;
    };
    if (abc.antecedents.length) lines.push(most(abc.antecedents, 'The most common antecedent was', 'The most common antecedents were'));
    if (abc.behaviors.length) lines.push(most(abc.behaviors, 'The most frequent problem behavior was', 'The most frequent problem behaviors were'));
    if (abc.functions.length) lines.push(most(abc.functions, 'Consequences most often suggested a function of', 'Consequences most often suggested functions of', v => v.toLowerCase()));
  }

  if (tool === 'BEHAVIOR_DURATION') {
    const durations = data.map(d => summarizeDuration(d));
    const episodes = sum(durations.map(d => d.episodeCount));
    const totalMinutes = sum(durations.map(d => d.totalMinutes));
    const longest = Math.max(0, ...durations.map(d => d.longestSeconds));
    const allHaveEpisodes = durations.every(d => d.episodeCount === 0 || d.episodes.length > 0 || d.running);
    if (episodes === 1) {
      lines.push(`1 ${episodeWord} was timed, lasting ${round(totalMinutes)} min.`);
    } else if (episodes > 1) {
      const longestSuffix = allHaveEpisodes && longest > 0 ? ` (longest ${round(longest / 60)} min)` : '';
      lines.push(`${plural(episodes, episodeWord)} were timed, averaging ${round(totalMinutes / episodes)} min each${longestSuffix}.`);
    }
    // Only sessions with an observation time count toward the percentage, on both sides of the division.
    const observedSessions = data.map((d, i) => ({ minutes: Number(d.observationMinutes) || 0, behavior: durations[i].totalMinutes })).filter(s => s.minutes > 0);
    const observed = sum(observedSessions.map(s => s.minutes));
    if (observed > 0) {
      const behavior = sum(observedSessions.map(s => s.behavior));
      const scope = observedSessions.length < data.length ? ` (in the ${plural(observedSessions.length, 'session')} with an observation time)` : '';
      lines.push(`${communication ? 'This' : 'The behavior'} took up ${pct(Math.min(100, (behavior / observed) * 100))} of ${round(observed)} observed minutes${scope}.`);
    }
  }
  if (type === 'COMMUNICATION_DURATION') {
    const line = commDurationSupportsSentence(data);
    if (line) lines.push(line);
  }

  if (type === 'BEHAVIOR_INTERVAL') {
    const intervals = data.map(d => summarizeIntervals(d));
    const occurred = sum(intervals.map(i => i.occurred));
    const scored = sum(intervals.map(i => i.scored));
    const methods = [...new Set(intervals.map(i => INTERVAL_METHODS.find(m => m.value === i.method)?.label.toLowerCase()).filter(Boolean))];
    if (scored > 0) lines.push(`Using ${methods.join(' and ') || 'interval recording'}, the behavior was scored in ${occurred} of ${plural(scored, 'interval')} (${pct((occurred / scored) * 100)}).`);
  }

  if (isLatencyGoal(goal)) {
    const latencies = data.map(d => summarizeLatency(d));
    const trials = sum(latencies.map(l => l.trialCount));
    const responded = sum(latencies.map(l => l.respondedCount));
    const noResponse = sum(latencies.map(l => l.noResponseCount));
    const times = latencies.flatMap(l => l.latencies.filter((v): v is number => v !== null)).sort((a, b) => a - b);
    if (trials > 0) {
      const middle = median(times);
      if (times.length === 0 && responded === 0) {
        lines.push(`${name} did not respond in any of the ${plural(trials, 'trial')}.`);
      } else if (times.length > 0 && times.length === responded) {
        lines.push(`${name} responded in ${responded} of ${plural(trials, 'trial')} (median ${plural(round(middle!), 'second')}, fastest ${plural(round(times[0]), 'second')})${noResponse ? ` and did not respond in ${noResponse}` : ''}.`);
      } else if (responded > 0) {
        lines.push(`${name} responded in ${responded} of ${plural(trials, 'trial')}${noResponse ? ` and did not respond in ${noResponse}` : ''}.`);
      }
    }
  }

  if (usesPromptCounters(goal)) {
    const totals = promptTotals();
    data.forEach(d => Object.entries(promptTotals(d)).forEach(([k, v]) => { totals[k] += v; }));
    const all = sum(Object.values(totals));
    if (all > 0) {
      const prompts = Object.entries(totals).filter(([k, n]) => k !== 'Independent' && n > 0).sort((x, y) => y[1] - x[1]);
      lines.push(`${pct((totals.Independent / all) * 100)} of recorded responses were independent${prompts.length ? `; the most frequent prompt was ${PROMPT_NAMES[prompts[0][0]] ?? prompts[0][0]} (${prompts[0][1]})` : ''}.`);
    }
  }
  return lines;
}

/** When the behavior happened most (or, for latency, when responses were slowest), if there is enough data. */
function timingSentence(type: string, recorded: { session: SessionData; data: Record<string, any> }[]): string | null {
  const patterns = timePatterns(type, recorded);
  if (patterns.eventCount < 3 || !patterns.peakHour) return null;
  const unit = TIMING_MEASURE_LABELS[patterns.measure].unit;
  const latency = patterns.measure === 'seconds';
  const day = patterns.peakWeekday && patterns.byWeekday.filter(d => d.value > 0).length > 1
    ? ` and on ${WEEKDAY_NAMES[patterns.peakWeekday.name]}s (${patterns.peakWeekday.value}${unit}${latency ? '' : ' per session'})`
    : '';
  const basis = patterns.exactShare < 0.5 ? ' (mostly based on session start times)' : '';
  return latency
    ? `Responses were slowest around ${patterns.peakHour.name} (${patterns.peakHour.value}${unit} on average)${day}${basis}.`
    : `${toolTypeOf(type) === type ? 'The behavior' : 'This'} was recorded most around ${patterns.peakHour.name} (${patterns.peakHour.value}${unit})${day}${basis}.`;
}

function goalHeading(a: GoalAnalysis): string {
  return `Goal ${a.number}: ${a.goal.name} (${goalTypeLabel(a.goal)}${a.target !== undefined ? `; target ${isGasGoal(a.goal) ? `level ${formatGasLevel(a.target)}` : formatGoalTarget(a.goal, a.target, a.goal.targetDirection, a.goal.sessionTargetUses)}` : ''})`;
}

function targetSentence(a: GoalAnalysis): string | null {
  if (a.target === undefined || !a.latest) return null;
  // Latency sessions without any response count as sessions where the target wasn't met.
  const sessions = a.values.length + a.unmeasured.length;
  const streak = a.streak >= 2 ? `, including the last ${a.streak} sessions in a row` : '';
  const latest = sessions > 1 && a.streak < 2 ? `, and ${a.latestMet ? 'was' : 'was not'} met in the most recent session` : '';
  return `The target was met in ${a.metCount} of ${plural(sessions, 'session')}${streak}${latest}.`;
}

function goalParagraph(name: string, a: GoalAnalysis, options: Required<NarrativeOptions>, modes?: CommMode[]): string {
  const heading = goalHeading(a);
  if (!a.latest) {
    // Latency trials with no response at all have no time to average, but they are still data.
    const pending = [...a.unmeasured, ...a.unscored];
    const unanswered = pending.length ? detailSentences(name, a.goal, pending, a.excludedSampleCount, undefined, modes) : [];
    const barriers = a.unscoredSessions.length ? accessBarrierSentence(a.goal, a.unscoredSessions) : null;
    if (barriers) unanswered.push(barriers);
    const unit = isSampleGoal(a.goal) ? goalSampleUnit(a.goal) : null;
    const otherUnit = unit === 'morphemes' ? 'words' : 'morphemes';
    const excludedNote = a.excludedSampleCount > 0 && unit
      ? ` ${plural(a.excludedSampleCount, 'sample')} counted in ${otherUnit} ${a.excludedSampleCount === 1 ? 'is' : 'are'} not included, because the goal now counts ${unit}.`
      : '';
    const text = unanswered.length ? unanswered.join(' ') : `No data were recorded for this goal during this period.${excludedNote}`;
    return `${heading}\n${text}${options.nextSteps && !unanswered.length ? `\nSuggested next step: ${nextStep(a)}` : ''}`;
  }

  const goal = a.goal;
  const type = captureTypeOf(goal);
  const sentences: string[] = [];
  const measure = measureName(goal);
  const capitalized = measure.charAt(0).toUpperCase() + measure.slice(1);
  if (a.values.length === 1) {
    sentences.push(`Data were recorded in 1 session (${formatDateOnly(a.latest.date)}). ${capitalized} was ${formatValue(goal, a.latest.value)}.`);
  } else if (type === 'VOCABULARY_GROWTH') {
    // A running total: its average means nothing, so say where it started and ended.
    const first = a.values[0];
    sentences.push(round(first) === round(a.latest.value)
      ? `Across ${a.values.length} sessions with data, ${measure} stayed at ${formatValue(goal, first)}.`
      : `Across ${a.values.length} sessions with data, ${measure} grew from ${formatValue(goal, first)} to ${formatValue(goal, a.latest.value)}.`);
  } else {
    const range = round(a.low) === round(a.high) ? 'the same in every session' : `range ${formatValueShort(goal, a.low)} to ${formatValueShort(goal, a.high)}`;
    sentences.push(`Across ${a.values.length} sessions with data, ${measure} averaged ${formatValue(goal, a.average)} (${range}).`);
    sentences.push(`In the most recent session${a.latestUnanswered ? ' with a response' : ''} (${formatDateOnly(a.latest.date)}), ${measure} was ${formatValue(goal, a.latest.value)}.`);
  }
  const targetText = targetSentence(a);
  if (targetText) sentences.push(targetText);
  const trend = trendSentence(name, a);
  if (trend) sentences.push(trend);
  const aimText = aimSentence(name, a);
  if (aimText) sentences.push(aimText);
  if (a.unmeasured.length) {
    const n = a.unmeasured.length;
    sentences.push(`In ${n === 1 ? '1 more session' : `${n} more sessions`} (${a.unmeasuredDates.map(d => formatDateOnly(d)).join(', ')}), ${name} did not respond in any trial; ${n === 1 ? 'it is' : 'they are'} not included in the average time.`);
  }
  sentences.push(...detailSentences(name, goal, [...a.recorded.map(r => r.data), ...a.unmeasured, ...a.unscored], a.excludedSampleCount, a.items, modes));
  const barriers = accessBarrierSentence(goal, [...a.recorded.map(r => r.session), ...a.unscoredSessions]);
  if (barriers) sentences.push(barriers);
  if (BEHAVIOR_GOAL_TYPES.includes(toolTypeOf(type))) {
    const timing = timingSentence(type, a.recorded);
    if (timing) sentences.push(timing);
  }
  const notes = a.recorded.map(r => ({ date: r.session.date, text: goalNotes(r.data) })).filter(n => n.text).slice(-2);
  if (notes.length) sentences.push(`Session notes: ${notes.map(n => `${formatDateOnly(n.date)}: "${n.text}"`).join('; ')}.`);

  const step = options.nextSteps ? nextStep(a) : null;
  return `${heading}\n${sentences.join(' ')}${step ? `\nSuggested next step: ${step}` : ''}`;
}

const TREND_WORDS: Record<TrendKind, string> = { improving: 'improving', declining: 'moving away from the goal', stable: 'steady', 'too few': 'too few sessions for a trend' };

/** One line per goal: average, latest against the target, and the trend. */
function briefLine(a: GoalAnalysis, options: Required<NarrativeOptions>): string {
  const label = `Goal ${a.number} – ${a.goal.name}`;
  if (!a.latest) return `${label}: no data this period.${options.nextSteps ? ` ${nextStep(a)}` : ''}`;
  const goal = a.goal;
  const parts = [
    a.values.length > 1
      ? (captureTypeOf(goal) === 'VOCABULARY_GROWTH'
        ? `reached ${formatValue(goal, a.latest.value)} over ${plural(a.values.length, 'session')}`
        : `averaged ${formatValue(goal, a.average)} over ${plural(a.values.length, 'session')}`)
      : `${formatValue(goal, a.latest.value)} in 1 session`,
    a.values.length > 1 ? `latest ${formatValue(goal, a.latest.value)}` : null,
    a.target !== undefined ? `target met in ${a.metCount} of ${a.values.length + a.unmeasured.length}${a.streak >= a.mastery ? ` (last ${a.streak} in a row)` : ''}` : null,
    a.aimStatus === 'behind' ? 'behind the aim line' : a.aimStatus === 'on-track' ? 'on track with the aim line' : null,
    TREND_WORDS[a.trend.kind],
  ].filter(Boolean);
  const step = options.nextSteps ? nextStep(a) : null;
  return `${label}: ${parts.join('; ')}.${step ? ` ${step}` : ''}`;
}

/** Where every goal stands, so the reader sees the whole picture before the details. */
function overview(analyses: GoalAnalysis[]): string | null {
  if (analyses.length < 2) return null;
  const groups: [GoalStatus, string][] = [
    ['met', 'met their mastery criteria'],
    ['improving', 'are improving'],
    ['stable', 'are steady'],
    ['declining', 'are moving away from the goal'],
    ['too few', 'have too few sessions to show a trend'],
    ['no data', 'had no data'],
  ];
  const parts = groups
    .map(([status, words]) => {
      const numbers = analyses.filter(a => a.status === status).map(a => a.number);
      if (!numbers.length) return null;
      const which = numbers.length === analyses.length ? '' : ` (Goal${numbers.length > 1 ? 's' : ''} ${numbers.join(', ')})`;
      const verb = numbers.length === 1 ? words.replace(/^are /, 'is ').replace(/^have /, 'has ') : words;
      return `${numbers.length === analyses.length ? 'all' : numbers.length} ${verb}${which}`;
    })
    .filter(Boolean);
  return `Overview: of the ${analyses.length} goals, ${parts.join('; ')}.`;
}

export interface NarrativeInput {
  student: Student;
  goals: Goal[]; // the goals to include, in order
  sessions: SessionData[]; // the student's sessions in the date range, oldest first
  /** Every session of the student, any date: the aim line's start and vocabulary totals count from the first. */
  history?: SessionData[];
  rangeLabel?: string; // e.g. "Oct 1, 2026 to Oct 28, 2026"; defaults to the sessions' dates
  options?: NarrativeOptions;
}

export function buildNarrative({ student, goals, sessions, history, rangeLabel, options = {} }: NarrativeInput): string {
  const settings: Required<NarrativeOptions> = { style: options.style ?? 'detailed', nextSteps: options.nextSteps ?? false };
  const name = student.name.trim().split(/\s+/)[0] || student.name;
  const sorted = [...sessions].sort(compareSessionsOldestFirst);
  const period = rangeLabel
    ?? (sorted.length ? `${formatDateOnly(sorted[0].date)} to ${formatDateOnly(sorted[sorted.length - 1].date)}` : 'the selected period');

  if (sorted.length === 0) {
    return [`Progress Summary: ${student.name}`, `No sessions were recorded for ${name} ${rangeLabel ? `from ${period}` : 'in the selected period'}.`].join('\n\n');
  }

  const analyses = goals.map((goal, i) => analyzeGoal(goal, i + 1, sorted, history));
  const modes = studentModes(student);
  // Sessions where something was recorded for at least one of these goals (not every session in the range).
  const sessionsWithData = sorted.filter(session => goals.some(goal => {
    const data = session.goals?.find(g => g.goalId === goal.id)?.data;
    if (!data) return false;
    const saved = withoutRunningTimers(data);
    if (isSampleGoal(goal) && !sessionMatchesGoalUnit(saved, goal)) return false;
    return goalMeasure(goal, saved) !== null || (isLatencyGoal(goal) && summarizeLatency(saved).trialCount > 0);
  })).length;
  const intro = `This summary covers ${plural(sessionsWithData, 'session')} with ${name} from ${period}, for ${plural(goals.length, 'goal')}.`;
  const body = settings.style === 'brief'
    ? [analyses.map(a => briefLine(a, settings)).join('\n')]
    : analyses.map(a => goalParagraph(name, a, settings, modes));
  return [`Progress Summary: ${student.name}`, intro, overview(analyses), ...body].filter(Boolean).join('\n\n');
}

// ---- Printable progress report (Reports → Progress Report) ----

/** Where a goal stands for the reporting period, in the words IEP progress reports use. */
export type ProgressStatus = 'mastered' | 'progressing' | 'limited' | 'not-progressing' | 'too-few' | 'not-addressed';

export const PROGRESS_STATUS_LABELS: Record<ProgressStatus, string> = {
  mastered: 'Goal met',
  progressing: 'Making progress',
  limited: 'Limited progress',
  'not-progressing': 'Not making progress',
  'too-few': 'Too few sessions to judge',
  'not-addressed': 'Not addressed this period',
};

export interface GoalProgress {
  goal: Goal;
  number: number;
  typeLabel: string;
  targetLabel: string | null;
  /** One point per session with a measure, oldest first. For COMMUNICATION_FUNCTIONS, also carries the
   *  emerging functions (or uses), shown beside the value but not counted toward the goal; value is spontaneous only. */
  points: { date: string; value: number; spontaneous?: number; emerging?: number }[];
  /** Average, range and latest, already formatted with the goal's unit (null without data). */
  average: string | null;
  range: string | null;
  latest: string | null;
  latestDate: string | null;
  target: number | undefined;
  metCount: number;
  sessionCount: number;
  streak: number;
  trend: 'improving' | 'declining' | 'stable' | 'too few';
  status: ProgressStatus;
  /** The goal's paragraph from the narrative (without its heading line). */
  comment: string;
  nextStep: string | null;
  /** Mastery criteria, baseline and aim line (null when the goal doesn't set them). */
  mastery: number;
  baseline: string | null;
  aim: AimLine | null;
  aimStatus: AimStatus | null;
  /** The measure's name, unit and scale, for the chart. */
  measureLabel: string;
  unit: string;
  max?: number;
}

function progressStatus(a: GoalAnalysis): ProgressStatus {
  switch (a.status) {
    case 'met': return 'mastered';
    case 'improving': return 'progressing';
    // Steady at or above the target in the latest session still counts as progress toward it.
    case 'stable': return a.latestMet ? 'progressing' : 'limited';
    case 'declining': return a.latestMet ? 'limited' : 'not-progressing';
    case 'too few': return 'too-few';
    default: return 'not-addressed';
  }
}

/** Per-goal figures, status and comment for the printable progress report. */
export function buildProgressReport({ student, goals, sessions, history }: Omit<NarrativeInput, 'rangeLabel' | 'options'>): GoalProgress[] {
  const name = student.name.trim().split(/\s+/)[0] || student.name;
  const sorted = [...sessions].sort(compareSessionsOldestFirst);
  const settings: Required<NarrativeOptions> = { style: 'detailed', nextSteps: false };
  const modes = studentModes(student);
  return goals.map((goal, i) => {
    const a = analyzeGoal(goal, i + 1, sorted, history);
    const type = captureTypeOf(goal);
    const info = goalMeasureInfo(goal);
    const has = !!a.latest;
    return {
      goal,
      number: a.number,
      typeLabel: goalTypeLabel(goal),
      targetLabel: a.target !== undefined ? formatGoalTarget(goal, a.target, goal.targetDirection, goal.sessionTargetUses) : null,
      points: a.recorded.map(r => {
        if (type === 'COMMUNICATION_FUNCTIONS') {
          const s = summarizeCommunicationFunctions(r.data);
          const byUses = measuresCommUses(goal);
          return {
            date: r.session.date,
            value: r.value,
            spontaneous: byUses ? s.spontaneous : s.functionsUsedSpontaneously,
            emerging: byUses ? s.emerging : s.functionsUsedEmerging,
          };
        }
        return { date: r.session.date, value: r.value };
      }),
      // A vocabulary total is a running total: no average (its range is where it started and ended).
      average: captureTypeOf(goal) === 'VOCABULARY_GROWTH' ? null
        : has && a.values.length > 1 ? formatValue(goal, a.average) : has ? formatValue(goal, a.latest!.value) : null,
      range: has && a.values.length > 1 && round(a.low) !== round(a.high) ? `${formatValue(goal, a.low)} – ${formatValue(goal, a.high)}` : null,
      latest: has ? formatValue(goal, a.latest!.value) : null,
      latestDate: a.latest?.date ?? null,
      target: a.target,
      metCount: a.metCount,
      sessionCount: a.values.length + a.unmeasured.length,
      streak: a.streak,
      trend: a.trend.kind,
      status: progressStatus(a),
      comment: goalParagraph(name, a, settings, modes).split('\n').slice(1).join(' ').trim(),
      nextStep: nextStep(a),
      mastery: a.mastery,
      baseline: typeof goal.baseline === 'number' && Number.isFinite(goal.baseline) ? formatValue(goal, goal.baseline) : null,
      aim: a.aim,
      aimStatus: a.aimStatus,
      measureLabel: info.label,
      unit: info.unit,
      max: info.max,
    };
  });
}
