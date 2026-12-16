import { CUSTOM_PERCENT_KINDS, type CustomChartId, type CustomGoalType, type CustomMeasureKind, type TargetDirection } from '../types';
import { BEHAVIOR_FIELDS, DEFAULT_INTERVAL_SETUP, MAX_INTERVALS, finalizeBehaviorData, summarizeDuration, summarizeIntervals, summarizeLatency, type IntervalSetup } from '../goal-constants/behavior';
import { gasLevelLabel, gasLevelText, isGasLevel } from '../gas';
import { itemMasterySummary, listItems } from '../item-mastery';
import { formatSampleLength, languageSampleSummary, sessionSampleUnit } from '../language-sample';
import type { TrialStatus } from '../types';
import { PROMPT_TYPES } from '../promptConstants';
import type { GoalTypeDefinition, MeasuredGoal } from './definition';

export const CUSTOM_TYPE_COLORS = [
  '#b7791f',
  '#2f855a',
  '#2b6cb0',
  '#9b2c2c',
  '#6b46c1',
  '#b83280',
] as const;

export const CUSTOM_MEASURE_KIND_INFO: Record<CustomMeasureKind, { label: string; shortLabel: string; description: string; defaultTarget: number }> = {
  accuracy: {
    label: 'Correct / incorrect',
    shortLabel: 'Accuracy',
    description: 'Tally correct, incorrect (and optionally approximate) responses. Measured as % correct.',
    defaultTarget: 80,
  },
  counter: {
    label: 'Counter',
    shortLabel: 'Counter',
    description: 'Count how many times something happens in the session (optionally reported per minute).',
    defaultTarget: 5,
  },
  timer: {
    label: 'Timer',
    shortLabel: 'Timer',
    description: 'Start and stop a timer for episodes or engaged time. Measured as total minutes.',
    defaultTarget: 10,
  },
  rating: {
    label: 'Rating scale',
    shortLabel: 'Rating scale',
    description: 'Pick a level on your own numeric scale with optional labels for each level.',
    defaultTarget: 4,
  },
  checklist: {
    label: 'Checklist',
    shortLabel: 'Checklist',
    description: 'Check off each step completed in the session. Measured as % of steps completed.',
    defaultTarget: 80,
  },
  yesno: {
    label: 'Yes / no',
    shortLabel: 'Yes / no',
    description: 'Answer a yes/no question each session. Measured as % of sessions met.',
    defaultTarget: 80,
  },
  prompting: {
    label: 'Prompt levels',
    shortLabel: 'Prompt levels',
    description: 'Tally each response by the prompt it needed, Independent through Partial physical (like Prompting). Measured as % independent.',
    defaultTarget: 80,
  },
  trials: {
    label: 'Trial grid',
    shortLabel: 'Trial grid',
    description: 'Score a set number of trials correct, approximate or incorrect on a grid (like Discrete Trials). Measured as % correct.',
    defaultTarget: 80,
  },
  latency: {
    label: 'Response time',
    shortLabel: 'Response time',
    description: 'Start a timer at the cue and stop it at the response (like Response Time). Measured as the average seconds.',
    defaultTarget: 5,
  },
  utterances: {
    label: 'Utterance length',
    shortLabel: 'Utterance length',
    description: 'Tap the length of each utterance in words or morphemes (like Language Sample). Measured as the mean length of utterance (MLU).',
    defaultTarget: 3,
  },
  interval: {
    label: 'Interval recording',
    shortLabel: 'Interval recording',
    description: 'Mark each timed interval + or − for whether it was seen (like Behavior Interval). Measured as % of intervals.',
    defaultTarget: 80,
  },
  gas: {
    label: 'Goal attainment scale',
    shortLabel: 'Attainment scale',
    description: 'Pick a level from -2 to +2, each with your own description (like Goal Attainment Scale). 0 is the expected outcome.',
    defaultTarget: 0,
  },
  items: {
    label: 'Item mastery',
    shortLabel: 'Item mastery',
    description: 'Mark each item on your list correct or incorrect (like Item Mastery). Measured as % of items tried that were correct.',
    defaultTarget: 80,
  },
  opportunities: {
    label: 'Opportunities',
    shortLabel: 'Opportunities',
    description: 'Score each opportunity on a grid, with the prompt it needed (like Communication Opportunities). Measured as % of opportunities.',
    defaultTarget: 80,
  },
};

/** Whether a custom type's measure is a percentage. */
export const isPercentKind = (kind: CustomMeasureKind) => CUSTOM_PERCENT_KINDS.includes(kind);

/** The trial grid's size for a custom trial-grid type (5 when not set). */
export const customTrialCount = (ct: CustomGoalType) =>
  Math.min(100, Math.max(1, Math.floor((ct.kind === 'opportunities' ? ct.opportunities?.count : ct.trials?.count) ?? 5)));

/** The interval setup a custom interval type starts each session with. */
export function customIntervalSetup(ct: CustomGoalType): IntervalSetup {
  const iv = ct.interval;
  const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  return {
    method: iv?.method ?? DEFAULT_INTERVAL_SETUP.method,
    intervalSeconds: positive(iv?.intervalSeconds) ?? DEFAULT_INTERVAL_SETUP.intervalSeconds,
    intervalCount: Math.min(MAX_INTERVALS, Math.round(positive(iv?.intervalCount) ?? DEFAULT_INTERVAL_SETUP.intervalCount)),
  };
}

/** A custom item-mastery type's items, trimmed, without blanks or repeats. */
export const customItems = (ct: CustomGoalType): string[] => listItems({ type: 'CUSTOM', customType: ct });

/** A custom attainment-scale type's level descriptions, in the shape GAS goals keep them (index level + 2). */
export const customGasGoal = (ct: CustomGoalType) => ({ gasLevelDescriptions: ct.gas?.levelDescriptions ?? [] });

/**
 * A goal of a custom attainment-scale type with the level descriptions it reads: the goal's own where it has one,
 * else its type's, else (left blank) the general wording. Any other goal is returned as it is.
 */
export function withCustomGasDescriptions<T extends { type: string; customType?: CustomGoalType; gasLevelDescriptions?: string[] }>(goal: T): T {
  if (goal.type !== 'CUSTOM' || goal.customType?.kind !== 'gas') return goal;
  const fromType = customGasGoal(goal.customType).gasLevelDescriptions;
  const gasLevelDescriptions = Array.from({ length: 5 }, (_, i) => goal.gasLevelDescriptions?.[i]?.trim() || fromType[i]?.trim() || '');
  return { ...goal, gasLevelDescriptions };
}

function trialTally(data: Record<string, any>) {
  const trials: TrialStatus[] = Array.isArray(data.trials) ? data.trials : [];
  const count = (status: TrialStatus) => trials.filter(t => t === status).length;
  return { correct: count('correct'), incorrect: count('incorrect'), approximate: count('approximate') };
}

const round = (n: number, digits = 1) => Number(n.toFixed(digits));
const nonNeg = (v: unknown) => {
  const num = Number(v);
  return Number.isFinite(num) ? Math.max(0, num) : 0;
};

function clearRunningTimers(data: Record<string, any>): Record<string, any> {
  return data.runningSince || data.cueGivenAt || data.timerStartedAt
    ? { ...data, runningSince: null, cueGivenAt: null, timerStartedAt: null }
    : data;
}

function promptCountOf(data: Record<string, any>): number {
  return PROMPT_TYPES.reduce((sum, p) => sum + Math.max(0, Number(data[p]) || 0), 0);
}

/** A deep copy of a CustomGoalType so edits to the library never mutate goals already assigned. */
export function cloneCustomGoalType(ct: CustomGoalType): CustomGoalType {
  return JSON.parse(JSON.stringify(ct));
}

/** Starting field values for the Custom Goal Type builder dialog. */
export function defaultCustomGoalType(id = ''): CustomGoalType {
  const now = new Date().toISOString();
  return {
    id,
    version: 1,
    name: '',
    description: '',
    color: CUSTOM_TYPE_COLORS[0],
    kind: 'accuracy',
    accuracy: { correctLabel: 'Correct', incorrectLabel: 'Incorrect', approximate: true },
    counter: { label: 'Occurrences', perMinute: false },
    timer: { label: 'Duration' },
    rating: { min: 1, max: 5, levelLabels: ['Emerging', 'Developing', 'Approaching', 'Consistent', 'Mastered'] },
    checklist: { steps: ['Step 1', 'Step 2', 'Step 3'] },
    yesno: { question: 'Met the criterion this session?' },
    prompting: { label: 'Responses' },
    trials: { count: 10 },
    latency: { label: 'Response' },
    utterances: { unit: 'words' },
    interval: { label: 'On task', ...DEFAULT_INTERVAL_SETUP },
    gas: { levelDescriptions: ['', '', '', '', ''] },
    itemList: { items: ['Item 1', 'Item 2', 'Item 3'] },
    opportunities: { label: 'Opportunities', count: 10 },
    defaultTarget: 80,
    direction: 'increase',
    extras: { promptLevel: false, notes: true },
    createdAt: now,
  };
}

/** A short summary of how a custom goal type is measured, e.g. "1–4 scale", "4 steps", "Counter". */
export function customTypeSummary(ct: CustomGoalType): string {
  switch (ct.kind) {
    case 'accuracy':
      return `${ct.accuracy?.correctLabel || 'Correct'} / ${ct.accuracy?.incorrectLabel || 'Incorrect'}${ct.accuracy?.approximate ? ' / Approx.' : ''}`;
    case 'counter':
      return `${ct.counter?.label || 'Count'}${ct.counter?.perMinute ? ' per minute' : ''}`;
    case 'timer':
      return `${ct.timer?.label || 'Timer'} (min)`;
    case 'rating':
      return `${ct.rating?.min ?? 1}–${ct.rating?.max ?? 5} scale`;
    case 'checklist':
      return `${ct.checklist?.steps?.length ?? 0} ${(ct.checklist?.steps?.length ?? 0) === 1 ? 'step' : 'steps'}`;
    case 'yesno':
      return 'Yes / no';
    case 'prompting':
      return `${ct.prompting?.label || 'Responses'} by prompt level`;
    case 'trials':
      return `${customTrialCount(ct)}-trial grid`;
    case 'latency':
      return `${ct.latency?.label || 'Response'} time (s)`;
    case 'utterances':
      return `MLU (${ct.utterances?.unit === 'morphemes' ? 'morphemes' : 'words'})`;
    case 'interval': {
      const setup = customIntervalSetup(ct);
      const length = setup.intervalSeconds < 60 ? `${setup.intervalSeconds} s` : `${setup.intervalSeconds / 60} min`;
      return `${setup.intervalCount} × ${length} intervals`;
    }
    case 'gas':
      return '-2 to +2 scale';
    case 'items': {
      const n = customItems(ct).length;
      return `${n} ${n === 1 ? 'item' : 'items'}`;
    }
    case 'opportunities':
      return `${customTrialCount(ct)} ${(ct.opportunities?.label || 'opportunities').toLowerCase()}`;
  }
}

/** Builds a GoalTypeDefinition from a stored CustomGoalType. */
export function makeCustomDef(ct: CustomGoalType): GoalTypeDefinition {
  const promptFields = ct.extras?.promptLevel
    ? Object.fromEntries(PROMPT_TYPES.map(p => [p, 0]))
    : {};

  const sampleGoal = { sampleUnit: ct.utterances?.unit === 'morphemes' ? 'morphemes' as const : 'words' as const };
  const intervalFallback = customIntervalSetup(ct);
  const gasGoal = customGasGoal(ct);
  const responses = (data: Record<string, any> = {}) => {
    if (ct.kind === 'trials' || ct.kind === 'opportunities') return trialTally(data);
    if (ct.kind !== 'accuracy') return null;
    return {
      correct: nonNeg(data.correct),
      incorrect: nonNeg(data.incorrect),
      approximate: ct.accuracy?.approximate ? nonNeg(data.approximate) : 0,
    };
  };

  return {
    key: `CUSTOM:${ct.id}`,
    label: ct.name || 'Custom Goal',
    description: ct.description,
    defaultDirection: ct.direction || 'increase',
    usesPromptCounters: !!ct.extras?.promptLevel || ct.kind === 'prompting' || ct.kind === 'opportunities',
    isPercent: () => isPercentKind(ct.kind),

    initialData: () => {
      const notes = ct.extras?.notes !== false ? { notes: '' } : {};
      switch (ct.kind) {
        case 'accuracy':
          return {
            correct: 0,
            incorrect: 0,
            ...(ct.accuracy?.approximate ? { approximate: 0 } : {}),
            ...notes,
            ...promptFields,
          };
        case 'counter':
          return {
            count: 0,
            occurrenceTimes: [],
            ...(ct.counter?.perMinute ? { observationMinutes: '' } : {}),
            ...notes,
            ...promptFields,
          };
        case 'timer':
          return {
            episodeSeconds: [],
            episodeStarts: [],
            runningSince: null,
            totalSeconds: 0,
            episodeCount: 0,
            ...notes,
            ...promptFields,
          };
        case 'rating':
          return {
            rating: undefined,
            ...notes,
            ...promptFields,
          };
        case 'checklist': {
          const steps = ct.checklist?.steps?.length ? ct.checklist.steps : ['Step 1'];
          return {
            steps: steps.map(() => false),
            ...notes,
            ...promptFields,
          };
        }
        case 'yesno':
          return {
            met: null,
            ...notes,
            ...promptFields,
          };
        case 'prompting':
          return { ...Object.fromEntries(PROMPT_TYPES.map(p => [p, 0])), ...notes };
        case 'trials': {
          const n = customTrialCount(ct);
          return { numberOfTrials: n, trials: Array(n).fill('untouched'), ...notes, ...promptFields };
        }
        case 'latency':
          return { ...JSON.parse(JSON.stringify(BEHAVIOR_FIELDS.BEHAVIOR_LATENCY)), ...notes, ...promptFields };
        case 'utterances':
          return { utterances: [], unit: sampleGoal.sampleUnit, ...notes, ...promptFields };
        case 'interval':
          return { ...JSON.parse(JSON.stringify(BEHAVIOR_FIELDS.BEHAVIOR_INTERVAL)), ...intervalFallback, ...notes, ...promptFields };
        case 'gas':
          return { gasLevel: undefined, ...notes, ...promptFields };
        case 'items':
          return { items: customItems(ct).map(label => ({ label, result: '' })), ...notes, ...promptFields };
        case 'opportunities': {
          const n = customTrialCount(ct);
          return { numberOfTrials: n, trials: Array(n).fill('untouched'), ...notes, ...Object.fromEntries(PROMPT_TYPES.map(p => [p, 0])) };
        }
      }
    },

    finalizeData: (data: Record<string, any>, now = Date.now()) => {
      if (ct.kind === 'timer') {
        return finalizeBehaviorData('BEHAVIOR_DURATION', data, now);
      }
      if (ct.kind === 'latency') {
        return finalizeBehaviorData('BEHAVIOR_LATENCY', data, now);
      }
      if (ct.kind === 'interval') {
        // The type's setup fills in what the session didn't choose, so the saved session records the setup it used.
        return finalizeBehaviorData('BEHAVIOR_INTERVAL', { ...intervalFallback, ...data }, now);
      }
      return data;
    },

    responses,

    accuracyText: (data: Record<string, any> = {}) => {
      switch (ct.kind) {
        case 'accuracy': {
          const r = responses(data)!;
          const total = r.correct + r.incorrect + r.approximate;
          return total === 0 ? 'N/A (0%)' : `${((r.correct / total) * 100).toFixed(1)}% (${r.correct}/${total})`;
        }
        case 'counter': {
          const count = nonNeg(data.count);
          if (ct.counter?.perMinute) {
            const mins = Number(data.observationMinutes);
            if (Number.isFinite(mins) && mins > 0) {
              return `${(count / mins).toFixed(2)}/min (${count} in ${mins} min)`;
            }
          }
          return `${count} ${(ct.counter?.label || 'occurrences').toLowerCase()}`;
        }
        case 'timer': {
          const summary = summarizeDuration(data);
          return `${(summary.totalSeconds / 60).toFixed(1)} min (${summary.episodeCount} ${summary.episodeCount === 1 ? 'period' : 'periods'})`;
        }
        case 'rating': {
          const min = ct.rating?.min ?? 1;
          const max = ct.rating?.max ?? 5;
          if (data.rating === undefined || data.rating === null || data.rating === '') return 'N/A (no rating selected)';
          const r = Number(data.rating);
          const label = ct.rating?.levelLabels?.[r - min];
          return label ? `${r} out of ${max} (${label})` : `${r} out of ${max}`;
        }
        case 'checklist': {
          const stepLabels = ct.checklist?.steps?.length ? ct.checklist.steps : ['Step 1'];
          const steps: boolean[] = Array.isArray(data.steps) ? data.steps : [];
          const done = steps.slice(0, stepLabels.length).filter(Boolean).length;
          return `${((done / stepLabels.length) * 100).toFixed(1)}% (${done}/${stepLabels.length} steps)`;
        }
        case 'yesno':
          if (data.met === true) return 'Yes (100%)';
          if (data.met === false) return 'No (0%)';
          return 'N/A (not answered yet)';
        case 'prompting': {
          const total = promptCountOf(data);
          const independent = nonNeg(data.Independent);
          return total === 0 ? 'N/A (0% independent)' : `${((independent / total) * 100).toFixed(1)}% independent (${independent}/${total})`;
        }
        case 'trials': {
          const r = trialTally(data);
          const total = r.correct + r.incorrect + r.approximate;
          return total === 0 ? 'N/A (0%)' : `${((r.correct / total) * 100).toFixed(1)}% (${r.correct}/${total})`;
        }
        case 'latency': {
          const s = summarizeLatency(data);
          if (s.trialCount === 0) return 'N/A (no trials yet)';
          return s.averageSeconds === null
            ? `No response (${s.trialCount} ${s.trialCount === 1 ? 'trial' : 'trials'})`
            : `${s.averageSeconds.toFixed(1)} s average (${s.respondedCount} of ${s.trialCount} responded)`;
        }
        case 'utterances': {
          const s = languageSampleSummary(data);
          return s.mlu === null ? 'N/A (no utterances yet)' : `MLU ${formatSampleLength(s.mlu, sessionSampleUnit(data, sampleGoal))} (${s.utterances} utterances)`;
        }
        case 'interval': {
          const s = summarizeIntervals(data, Date.now(), intervalFallback);
          return s.percent === null ? 'N/A (no intervals scored)' : `${s.percent.toFixed(1)}% of intervals (${s.occurred}/${s.scored})`;
        }
        case 'gas':
          return isGasLevel(data.gasLevel) ? gasLevelText(gasGoal, data.gasLevel) : 'N/A (no level selected)';
        case 'items': {
          const s = itemMasterySummary(data);
          return s.percent === null ? 'N/A (no items tried)' : `${s.percent.toFixed(1)}% (${s.correct}/${s.tried} items)`;
        }
        case 'opportunities': {
          const r = trialTally(data);
          const total = r.correct + r.incorrect + r.approximate;
          return total === 0 ? 'N/A (0%)' : `${((r.correct / total) * 100).toFixed(1)}% of opportunities (${r.correct}/${total})`;
        }
      }
    },

    measureInfo: () => {
      switch (ct.kind) {
        case 'accuracy':
          return { label: 'Accuracy', unit: '%', max: 100 };
        case 'counter': {
          const lbl = ct.counter?.label || 'Count';
          return ct.counter?.perMinute
            ? { label: `${lbl} per minute`, unit: '/min' }
            : { label: lbl, unit: '' };
        }
        case 'timer':
          return { label: `${ct.timer?.label || 'Total time'} (minutes)`, unit: ' min' };
        case 'rating': {
          const min = ct.rating?.min ?? 1;
          const max = ct.rating?.max ?? 5;
          return { label: `Rating (${min}-${max})`, unit: '', min, max };
        }
        case 'checklist':
          return { label: '% of steps completed', unit: '%', max: 100 };
        case 'yesno':
          return { label: '% of sessions met', unit: '%', max: 100 };
        case 'prompting':
          return { label: '% independent', unit: '%', max: 100 };
        case 'trials':
          return { label: '% correct', unit: '%', max: 100 };
        case 'latency':
          return { label: 'Average response time (seconds)', unit: ' s' };
        case 'utterances':
          return { label: `MLU (${sampleGoal.sampleUnit})`, unit: '' };
        case 'interval':
          return { label: '% of intervals', unit: '%', max: 100 };
        case 'gas':
          return { label: 'Attainment level', unit: '', min: -2, max: 2 };
        case 'items':
          return { label: '% of items correct', unit: '%', max: 100 };
        case 'opportunities':
          return { label: '% of opportunities', unit: '%', max: 100 };
      }
    },

    measure: (_goal: MeasuredGoal, data: Record<string, any> = {}) => {
      switch (ct.kind) {
        case 'accuracy': {
          const r = responses(data)!;
          const total = r.correct + r.incorrect + r.approximate;
          return total > 0 ? (r.correct / total) * 100 : null;
        }
        case 'counter': {
          const count = nonNeg(data.count);
          const touched = data.recorded === true || count > 0 || String(data.notes || '').trim() !== '' || promptCountOf(data) > 0;
          if (!touched) return null;
          if (ct.counter?.perMinute) {
            const mins = Number(data.observationMinutes);
            return Number.isFinite(mins) && mins > 0 ? count / mins : null;
          }
          return count;
        }
        case 'timer': {
          const cleaned = clearRunningTimers(data);
          const fromEpisodes = Array.isArray(cleaned.episodeSeconds) && cleaned.episodeSeconds.length > 0
            ? summarizeDuration(cleaned).totalSeconds
            : 0;
          const totalSeconds = fromEpisodes > 0
            ? fromEpisodes
            : nonNeg(cleaned.totalSeconds ?? cleaned.seconds);
          const minutes = totalSeconds / 60;
          return data.recorded === true || minutes > 0 ? minutes : null;
        }
        case 'rating': {
          if (data.rating === undefined || data.rating === null || data.rating === '') return null;
          const r = Number(data.rating);
          if (!Number.isFinite(r)) return null;
          const min = ct.rating?.min ?? 1;
          const max = ct.rating?.max ?? 5;
          return Math.min(max, Math.max(min, r));
        }
        case 'checklist': {
          const stepLabels = ct.checklist?.steps?.length ? ct.checklist.steps : ['Step 1'];
          const total = stepLabels.length;
          if (total === 0) return null;
          const steps: boolean[] = Array.isArray(data.steps) ? data.steps : [];
          const checked = steps.slice(0, total).filter(Boolean).length;
          const touched = data.recorded === true || checked > 0 || String(data.notes || '').trim() !== '' || promptCountOf(data) > 0;
          return touched ? (checked / total) * 100 : null;
        }
        case 'yesno': {
          if (typeof data.met !== 'boolean') return null;
          return data.met ? 100 : 0;
        }
        case 'prompting': {
          const total = promptCountOf(data);
          return total > 0 ? (nonNeg(data.Independent) / total) * 100 : null;
        }
        case 'trials': {
          const r = trialTally(data);
          const total = r.correct + r.incorrect + r.approximate;
          return total > 0 ? (r.correct / total) * 100 : null;
        }
        case 'latency':
          return summarizeLatency(clearRunningTimers(data)).averageSeconds;
        case 'utterances':
          return languageSampleSummary(data).mlu;
        case 'interval':
          return summarizeIntervals(data, Date.now(), intervalFallback).percent;
        case 'gas':
          return isGasLevel(data.gasLevel) ? data.gasLevel : null;
        case 'items':
          return itemMasterySummary(data).percent;
        case 'opportunities': {
          const r = trialTally(data);
          const total = r.correct + r.incorrect + r.approximate;
          return total > 0 ? (r.correct / total) * 100 : null;
        }
      }
    },

    formulaText: () => {
      switch (ct.kind) {
        case 'accuracy': {
          const c = ct.accuracy?.correctLabel || 'Correct';
          return `${c} responses ÷ all responses × 100.`;
        }
        case 'counter': {
          const lbl = (ct.counter?.label || 'items').toLowerCase();
          return ct.counter?.perMinute
            ? `The number of ${lbl} counted in the session ÷ observation minutes.`
            : `The number of ${lbl} counted in the session.`;
        }
        case 'timer':
          return `All the timed periods for “${ct.timer?.label || 'Timer'}” in the session added up, in minutes.`;
        case 'rating': {
          const min = ct.rating?.min ?? 1;
          const max = ct.rating?.max ?? 5;
          return `The ${min}–${max} rating given in the session.`;
        }
        case 'checklist': {
          const n = ct.checklist?.steps?.length || 1;
          return `Steps checked ÷ ${n} ${n === 1 ? 'step' : 'steps'} × 100.`;
        }
        case 'yesno':
          return '100% when answered “Yes” in the session, 0% when answered “No” (averages to the percentage of sessions met).';
        case 'prompting':
          return 'Independent ÷ all prompt-level tallies × 100.';
        case 'trials':
          return 'Correct trials ÷ trials scored (correct, approximate or incorrect) × 100. Approximate trials count as not correct.';
        case 'latency':
          return `The average seconds from the cue to the ${(ct.latency?.label || 'response').toLowerCase()}, over the trials with a response.`;
        case 'utterances':
          return `Mean length of utterance: the ${sampleGoal.sampleUnit} in all the utterances recorded in the session ÷ the number of utterances.`;
        case 'interval':
          return `Intervals marked + (${(ct.interval?.label || 'behavior').toLowerCase()} seen) ÷ intervals scored × 100.`;
        case 'gas':
          return 'The attainment level recorded in the session, -2 to +2; 0 is the expected outcome.';
        case 'items':
          return 'Items marked correct ÷ items tried in the session × 100. Items not tried are left out.';
        case 'opportunities':
          return `Correct ${(ct.opportunities?.label || 'opportunities').toLowerCase()} ÷ ${(ct.opportunities?.label || 'opportunities').toLowerCase()} scored (correct, approximate or incorrect) × 100. Approximate counts as not correct.`;
      }
    },

    narrativeNoun: () => {
      switch (ct.kind) {
        case 'accuracy':
          return 'accuracy';
        case 'counter': {
          const lbl = (ct.counter?.label || 'occurrences').toLowerCase();
          return ct.counter?.perMinute ? `the rate of ${lbl} per minute` : `the number of ${lbl}`;
        }
        case 'timer':
          return 'the total time';
        case 'rating':
          return 'the rating';
        case 'checklist':
          return 'the percentage of steps completed';
        case 'yesno':
          return 'the percentage of sessions met';
        case 'prompting':
          return 'the percentage of independent responses';
        case 'trials':
          return 'accuracy';
        case 'latency':
          return 'the average time to respond';
        case 'utterances':
          return 'the mean length of utterance';
        case 'interval':
          return `the percentage of intervals with ${(ct.interval?.label || 'the behavior').toLowerCase()}`;
        case 'gas':
          return 'the attainment level';
        case 'items':
          return 'the percentage of items correct';
        case 'opportunities':
          return 'the percentage of opportunities';
      }
    },

    formatValue: (_goal: MeasuredGoal, value: number) => {
      const v = round(value);
      switch (ct.kind) {
        case 'accuracy':
        case 'checklist':
        case 'yesno':
        case 'prompting':
        case 'trials':
        case 'interval':
        case 'items':
        case 'opportunities':
          return `${v}%`;
        case 'gas':
          return Number.isInteger(v) ? gasLevelText(gasGoal, v) : gasLevelLabel(v);
        case 'latency':
          return `${v} ${v === 1 ? 'second' : 'seconds'}`;
        case 'utterances':
          return formatSampleLength(value, sampleGoal.sampleUnit);
        case 'counter':
          return ct.counter?.perMinute ? `${v}/min` : String(v);
        case 'timer':
          return `${v} min`;
        case 'rating':
          return `${v} out of ${ct.rating?.max ?? 5}`;
      }
    },

    formatTarget: (goal: MeasuredGoal, target: number, direction?: TargetDirection) => {
      const dir = direction ?? goal.targetDirection ?? ct.direction ?? 'increase';
      const sign = dir === 'decrease' ? '≤' : '≥';
      switch (ct.kind) {
        case 'accuracy':
        case 'checklist':
        case 'yesno':
        case 'prompting':
        case 'trials':
        case 'items':
        case 'opportunities':
          return dir === 'decrease' ? `≤ ${target}%` : `${target}%`;
        case 'interval':
          return `${sign} ${target}% of intervals`;
        case 'gas':
          return target === 0 ? 'level 0 (expected outcome)' : `level ${target > 0 ? `+${target}` : target}`;
        case 'latency':
          return `${sign} ${target} s average`;
        case 'utterances':
          return `MLU ${sign} ${formatSampleLength(target, sampleGoal.sampleUnit)}`;
        case 'counter':
          return ct.counter?.perMinute ? `${sign} ${target}/min` : `${sign} ${target} per session`;
        case 'timer':
          return `${sign} ${target} min`;
        case 'rating':
          return dir === 'decrease' ? `≤ ${target} out of ${ct.rating?.max ?? 5}` : `${target} out of ${ct.rating?.max ?? 5}`;
      }
    },
  };
}

/** An extra Reports chart a custom goal type can show, with what it shows. */
export interface CustomChartOption { id: CustomChartId; label: string; description: string }

const CHART_OPTIONS: Record<CustomChartId, Omit<CustomChartOption, 'id'>> = {
  responses: { label: 'Responses per session', description: 'Stacked bars of correct, approximate and incorrect responses in each session.' },
  prompts: { label: 'Prompt levels', description: 'How many responses needed each prompt level, over the date range.' },
  'utterance-lengths': { label: 'Utterance lengths', description: 'How many utterances there were of each length, over the date range.' },
  'utterance-sample': { label: 'Sample size and longest utterance', description: 'Each session\'s number of utterances, with its longest one.' },
  'step-completion': { label: 'Steps completed', description: 'How many sessions each checklist step was completed in.' },
  'rating-levels': { label: 'Sessions at each level', description: 'How many sessions were rated at each level of the scale.' },
  'yesno-sessions': { label: 'Yes and no sessions', description: 'How many sessions were answered yes and how many no.' },
  'attainment-levels': { label: 'Sessions at each attainment level', description: 'How many sessions were recorded at each level, -2 to +2.' },
  'items-mastered': { label: 'Items mastered', description: 'Items mastered over time and each item\'s recent results (mastered: correct 3 sessions in a row).' },
};

/** The extra charts that fit a custom type's measure (and its prompt-level option). */
export function customChartOptions(ct: CustomGoalType): CustomChartOption[] {
  const ids: CustomChartId[] = [];
  if (ct.kind === 'accuracy' || ct.kind === 'trials' || ct.kind === 'opportunities') ids.push('responses');
  if (ct.kind === 'gas') ids.push('attainment-levels');
  if (ct.kind === 'items') ids.push('items-mastered');
  if (ct.kind === 'utterances') ids.push('utterance-lengths', 'utterance-sample');
  if (ct.kind === 'checklist') ids.push('step-completion');
  if (ct.kind === 'rating') ids.push('rating-levels');
  if (ct.kind === 'yesno') ids.push('yesno-sessions');
  if (ct.kind === 'prompting' || ct.kind === 'opportunities' || ct.extras?.promptLevel) ids.push('prompts');
  return ids.map(id => ({ id, ...CHART_OPTIONS[id] }));
}

/** Whether a custom type's Reports show this extra chart: every fitting chart until the type chooses. */
export function customChartShown(ct: CustomGoalType, id: CustomChartId): boolean {
  if (!customChartOptions(ct).some(o => o.id === id)) return false;
  return ct.charts ? ct.charts.show.includes(id) : true;
}

/** The progress chart's style for a custom type (a line unless the type chose bars). */
export function customChartStyle(ct: CustomGoalType | undefined): 'line' | 'bar' {
  return ct?.charts?.style === 'bar' ? 'bar' : 'line';
}
