import * as secureStore from './secure-store';
import { CUSTOM_CHART_IDS, CUSTOM_GAS_LEVEL_COUNT, CUSTOM_MEASURE_KINDS, CUSTOM_PERCENT_KINDS, type CustomGoalType, type Goal, type GoalTemplate, type TargetDirection } from './types';
import { cloneCustomGoalType, makeCustomDef } from './goal-types/custom';
import type { MeasuredGoal } from './goal-types/definition';
import { HEX_COLOR, isReservedKey } from './helpers';
import { KEY_PREFIX } from './storage-names';

const KEY_BASE = `${KEY_PREFIX}custom_goal_types_v1_`;
export const customGoalTypesKey = (userId: string | undefined) => KEY_BASE + (userId || 'guest');
export const CUSTOM_GOAL_TYPES_EVENT = 'tallymetrics-custom-goal-types';
const DAMAGED_MESSAGE = 'The saved custom goal types could not be read, so they were not changed. Restore a backup in Settings to replace them.';

const VALID_KINDS = new Set<string>(CUSTOM_MEASURE_KINDS);
const VALID_CHART_IDS = new Set<string>(CUSTOM_CHART_IDS);

// The checks below mirror CustomGoalTypeSchema in ./schemas.ts field by field — the standard the
// import and backup paths apply. They are hand-rolled here on purpose: this module is imported
// statically by Settings and the goal-type hook, and importing the Zod schema would pull Zod back
// into those pages' first load, undoing the bundle split. Keep the two in step when either changes
// (review findings A8/D3: the stored list once applied a weaker standard than import).
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const labelOk = (v: unknown, max: number) => typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= max;
const intIn = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

export function isValidStoredCustomGoalType(raw: unknown): raw is CustomGoalType {
  if (!isRecord(raw)) return false;
  const ct = raw;
  if (typeof ct.id !== 'string' || ct.id.length < 1 || isReservedKey(ct.id)) return false;
  if (typeof ct.version !== 'number' || !Number.isInteger(ct.version) || ct.version < 1) return false;
  if (typeof ct.name !== 'string' || ct.name.trim().length < 2 || ct.name.trim().length > 60) return false;
  if (ct.description !== undefined && (typeof ct.description !== 'string' || ct.description.length > 240)) return false;
  if (typeof ct.color !== 'string' || !HEX_COLOR.test(ct.color)) return false;
  if (typeof ct.kind !== 'string' || !VALID_KINDS.has(ct.kind)) return false;
  if (ct.direction !== 'increase' && ct.direction !== 'decrease') return false;
  if (!isRecord(ct.extras)) return false;
  if (typeof ct.extras.promptLevel !== 'boolean' || typeof ct.extras.notes !== 'boolean') return false;
  if (typeof ct.createdAt !== 'string') return false;
  if (ct.updatedAt !== undefined && typeof ct.updatedAt !== 'string') return false;
  if (ct.isArchived !== undefined && typeof ct.isArchived !== 'boolean') return false;

  // Kind payloads: each is optional in the schema, but when present it must meet the same caps.
  if (ct.accuracy !== undefined) {
    if (!isRecord(ct.accuracy)) return false;
    if (!labelOk(ct.accuracy.correctLabel, 30) || !labelOk(ct.accuracy.incorrectLabel, 30)) return false;
    if (typeof ct.accuracy.approximate !== 'boolean') return false;
  }
  if (ct.counter !== undefined) {
    if (!isRecord(ct.counter) || !labelOk(ct.counter.label, 40)) return false;
    if (typeof ct.counter.perMinute !== 'boolean') return false;
  }
  if (ct.timer !== undefined && (!isRecord(ct.timer) || !labelOk(ct.timer.label, 40))) return false;
  if (ct.rating !== undefined) {
    if (!isRecord(ct.rating)) return false;
    if (!intIn(ct.rating.min, 0, 9) || !intIn(ct.rating.max, 1, 10)) return false;
    if (ct.rating.levelLabels !== undefined) {
      if (!Array.isArray(ct.rating.levelLabels) || ct.rating.levelLabels.length > 11) return false;
      if (!ct.rating.levelLabels.every(l => typeof l === 'string' && l.length <= 30)) return false;
    }
  }
  if (ct.checklist !== undefined) {
    if (!isRecord(ct.checklist) || !Array.isArray(ct.checklist.steps)) return false;
    if (ct.checklist.steps.length < 1 || ct.checklist.steps.length > 40) return false;
    if (!ct.checklist.steps.every(s => typeof s === 'string' && s.trim().length >= 1 && s.trim().length <= 120)) return false;
  }
  if (ct.yesno !== undefined && (!isRecord(ct.yesno) || !labelOk(ct.yesno.question, 120))) return false;
  if (ct.prompting !== undefined && (!isRecord(ct.prompting) || !labelOk(ct.prompting.label, 40))) return false;
  if (ct.trials !== undefined && (!isRecord(ct.trials) || !intIn(ct.trials.count, 1, 100))) return false;
  if (ct.latency !== undefined && (!isRecord(ct.latency) || !labelOk(ct.latency.label, 40))) return false;
  if (ct.utterances !== undefined) {
    if (!isRecord(ct.utterances) || (ct.utterances.unit !== 'words' && ct.utterances.unit !== 'morphemes')) return false;
  }
  if (ct.interval !== undefined) {
    if (!isRecord(ct.interval) || !labelOk(ct.interval.label, 40)) return false;
    if (ct.interval.method !== 'partial' && ct.interval.method !== 'whole' && ct.interval.method !== 'momentary') return false;
    if (!intIn(ct.interval.intervalSeconds, 1, 3600) || !intIn(ct.interval.intervalCount, 1, 120)) return false;
  }
  if (ct.gas !== undefined) {
    if (!isRecord(ct.gas) || !Array.isArray(ct.gas.levelDescriptions) || ct.gas.levelDescriptions.length > CUSTOM_GAS_LEVEL_COUNT) return false;
    if (!ct.gas.levelDescriptions.every(d => typeof d === 'string' && d.length <= 200)) return false;
  }
  if (ct.itemList !== undefined) {
    if (!isRecord(ct.itemList) || !Array.isArray(ct.itemList.items)) return false;
    if (ct.itemList.items.length < 1 || ct.itemList.items.length > 100) return false;
    if (!ct.itemList.items.every(s => typeof s === 'string' && s.trim().length >= 1 && s.trim().length <= 80)) return false;
  }
  if (ct.opportunities !== undefined) {
    if (!isRecord(ct.opportunities) || !labelOk(ct.opportunities.label, 40) || !intIn(ct.opportunities.count, 1, 100)) return false;
  }
  if (ct.charts !== undefined) {
    if (!isRecord(ct.charts)) return false;
    if (ct.charts.style !== 'line' && ct.charts.style !== 'bar') return false;
    if (!Array.isArray(ct.charts.show) || ct.charts.show.length > CUSTOM_CHART_IDS.length) return false;
    if (!ct.charts.show.every(id => typeof id === 'string' && VALID_CHART_IDS.has(id))) return false;
  }

  // The schema's cross-field rules: a rating type needs its scale, a checklist type its steps,
  // and a default target must sit inside the scale or percentage it applies to.
  if (ct.kind === 'rating') {
    if (!isRecord(ct.rating)) return false;
    const min = ct.rating.min as number;
    const max = ct.rating.max as number;
    if (max <= min || max - min > 9) return false;
    if (ct.defaultTarget !== undefined && (typeof ct.defaultTarget !== 'number' || ct.defaultTarget < min || ct.defaultTarget > max)) return false;
  }
  if (ct.kind === 'checklist' && !isRecord(ct.checklist)) return false;
  if (ct.kind === 'items' && !isRecord(ct.itemList)) return false;
  if (ct.defaultTarget !== undefined) {
    if (typeof ct.defaultTarget !== 'number' || Number.isNaN(ct.defaultTarget)) return false;
    // An attainment-scale target is a level from -2 to +2; every other target is 0 to 1000.
    if (ct.kind === 'gas') {
      if (!Number.isInteger(ct.defaultTarget) || ct.defaultTarget < -2 || ct.defaultTarget > 2) return false;
    } else if (ct.defaultTarget < 0 || ct.defaultTarget > 1000) return false;
    if ((CUSTOM_PERCENT_KINDS as readonly string[]).includes(ct.kind) && ct.defaultTarget > 100) return false;
  }
  return true;
}

function parseStoredList(raw: unknown): CustomGoalType[] {
  if (!Array.isArray(raw)) return [];
  const valid: CustomGoalType[] = [];
  for (const item of raw) {
    if (isValidStoredCustomGoalType(item)) valid.push(item);
  }
  return valid;
}

export function getCustomGoalTypes(userId: string | undefined): CustomGoalType[] {
  try {
    const stored = secureStore.getItem(customGoalTypesKey(userId));
    if (!stored || stored === '\u0000damaged') return [];
    return parseStoredList(JSON.parse(stored));
  } catch {
    return [];
  }
}

export function isCustomGoalTypesDamaged(userId: string | undefined): boolean {
  return secureStore.isUndecryptable(customGoalTypesKey(userId));
}

export function saveCustomGoalTypes(userId: string | undefined, types: CustomGoalType[]) {
  if (isCustomGoalTypesDamaged(userId)) throw new Error(DAMAGED_MESSAGE);
  saveCustomGoalTypesNow(userId, types);
}

/** Saves custom goal types even when the saved ones couldn't be read (a restore replacing damaged data). */
export function saveCustomGoalTypesForRestore(userId: string | undefined, types: CustomGoalType[]) {
  secureStore.clearUndecryptable(customGoalTypesKey(userId));
  saveCustomGoalTypesNow(userId, types);
}

function saveCustomGoalTypesNow(userId: string | undefined, types: CustomGoalType[]) {
  try {
    secureStore.setItem(customGoalTypesKey(userId), JSON.stringify(types));
  } catch (error) {
    if (error instanceof Error && error.message === 'Locked') throw error;
    throw new Error('The custom goal types could not be saved on this device (storage is full or unavailable).');
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CUSTOM_GOAL_TYPES_EVENT));
  }
}

/**
 * Whether an assigned goal or template holds an older snapshot of a custom goal type that has since been edited in
 * Settings. Goals keep their own copy so edits don't silently rewrite past sessions, and offer an explicit update.
 */
export function findNewerCustomGoalType(
  goalOrTemplate: Pick<Goal, 'type' | 'customType'> | Pick<GoalTemplate, 'type' | 'customType'>,
  library: CustomGoalType[],
): CustomGoalType | null {
  if (goalOrTemplate.type !== 'CUSTOM' || !goalOrTemplate.customType) return null;
  const latest = library.find(t => t.id === goalOrTemplate.customType!.id);
  if (!latest) return null;
  return latest.version > (goalOrTemplate.customType.version || 1) ? latest : null;
}

/** The unit/measure a custom goal type's numbers are in: two types share it when the same number still means the same thing. */
function customUnitKey(ct: CustomGoalType | undefined): string {
  if (!ct) return '';
  switch (ct.kind) {
    case 'accuracy':
    case 'checklist':
    case 'yesno':
    case 'prompting':
    case 'trials':
    case 'interval':
    case 'items':
    case 'opportunities':
      return 'percent';
    case 'gas':
      return 'gas';
    case 'counter':
      return ct.counter?.perMinute ? 'counter:per-minute' : 'counter:count';
    case 'timer':
      return 'timer:min';
    case 'rating':
      // The scale is part of the unit: 4 on a 1-5 scale is not 4 on a 1-10 (or 0-4) scale.
      return `rating:${ct.rating?.min ?? 1}-${ct.rating?.max ?? 5}`;
    case 'latency':
      return 'latency:s';
    case 'utterances':
      return ct.utterances?.unit === 'morphemes' ? 'utterances:morphemes' : 'utterances:words';
  }
}

/** The parts of a custom goal type that decide what a session's number means: kind, scale and direction. */
function customMeasureKey(ct: CustomGoalType | undefined): string {
  if (!ct) return '';
  const scale = ct.kind === 'rating'
    ? `${ct.rating?.min ?? 1}-${ct.rating?.max ?? 5}`
    : ct.kind === 'counter' ? (ct.counter?.perMinute ? 'per-minute' : 'count')
    : ct.kind === 'utterances' ? (ct.utterances?.unit === 'morphemes' ? 'morphemes' : 'words') : '';
  return `${ct.kind}|${scale}|${ct.direction}`;
}

/**
 * Whether updating a goal or template to `latest` changes how it is measured (the kind, the rating scale, counting
 * per minute, utterance unit, or the direction). Its past sessions are then read the new way, so they can change or
 * drop off the charts, and the update needs an explicit "I understand" (as changing a goal's method in Edit Goal does).
 */
export function customGoalTypeUpdateChangesMeasure(
  item: { customType?: CustomGoalType },
  latest: CustomGoalType,
): boolean {
  return customMeasureKey(item.customType) !== customMeasureKey(latest);
}

type CustomTypedItem = {
  type: string;
  customType?: CustomGoalType;
  targetDirection?: TargetDirection;
  sessionTargetValue?: number;
  baseline?: number;
  baselineDate?: string;
};

/**
 * The fields to change to bring a goal or template to the latest version of its custom goal type. When the way it is
 * measured changed, the direction follows the type. A target and baseline are kept only when the unit/measure stays
 * the same and they still fit: when the unit changed (including any change to a rating scale), the target takes the
 * type's default target (or none) and the baseline is cleared; when the unit stayed the same, a target outside the
 * range moves to the nearest end of it, and a baseline that no longer fits — or ends up on the wrong side of the
 * target after a direction flip — is cleared. A cleared field is present with the value undefined, so spreading the
 * result over the goal clears it.
 */
export type CustomGoalTypeUpdateFields = Partial<Omit<CustomTypedItem, 'type'>>;

export function customGoalTypeUpdateFields(item: CustomTypedItem, latest: CustomGoalType): CustomGoalTypeUpdateFields {
  const fields: CustomGoalTypeUpdateFields = { customType: cloneCustomGoalType(latest) };
  if (!customGoalTypeUpdateChangesMeasure(item, latest)) return fields;
  fields.targetDirection = latest.direction;
  const info = makeCustomDef(latest).measureInfo({ type: 'CUSTOM', customType: latest } as MeasuredGoal);
  const min = info.min ?? 0;
  const max = info.max;
  const fits = (v: number) => v >= min && (max === undefined || v <= max);
  const sameUnit = customUnitKey(item.customType) === customUnitKey(latest);
  const target = item.sessionTargetValue;
  if (typeof target === 'number') {
    if (!sameUnit) {
      // A different unit: 80% is not 80 outbursts or 80 seconds, so take the new type's default target (or none).
      const fallback = latest.defaultTarget;
      const next = typeof fallback === 'number' && fits(fallback) ? fallback : undefined;
      if (next !== target) fields.sessionTargetValue = next;
    } else if (!fits(target)) {
      fields.sessionTargetValue = Math.min(max ?? target, Math.max(min, target));
    }
  }
  const nextTarget = 'sessionTargetValue' in fields ? fields.sessionTargetValue : target;
  const prevDirection = item.targetDirection ?? item.customType?.direction;
  const directionFlipped = prevDirection !== undefined && prevDirection !== latest.direction;
  const wrongSide = directionFlipped
    && typeof item.baseline === 'number'
    && typeof nextTarget === 'number'
    && (latest.direction === 'increase' ? item.baseline > nextTarget : item.baseline < nextTarget);
  if (typeof item.baseline === 'number' && (!sameUnit || !fits(item.baseline) || wrongSide)) {
    fields.baseline = undefined;
    if (item.baselineDate !== undefined) fields.baselineDate = undefined;
  }
  return fields;
}

/** Returns a copy of a goal or template updated to the latest version of its custom goal type (see customGoalTypeUpdateFields). */
export function applyCustomGoalTypeUpdate<T extends CustomTypedItem>(
  item: T,
  latest: CustomGoalType,
): T {
  return { ...item, ...customGoalTypeUpdateFields(item, latest) };
}

/** Formats custom goal types as a shareable JSON file. */
export function exportCustomGoalTypesJson(types: CustomGoalType[]): string {
  return JSON.stringify(
    {
      app: 'Tallymetrics', // informational only: importing ignores it, so files marked 'AscendEd' still import
      kind: 'custom-goal-types',
      version: 1,
      exportedAt: new Date().toISOString(),
      customGoalTypes: types,
    },
    null,
    2,
  );
}
