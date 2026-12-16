import { describe, expect, it } from 'vitest';
import type { CustomGoalType, CustomMeasureKind, Goal } from '../types';
import { CustomGoalTypeSchema, AssignedGoalEditSchema, GoalTemplateSchema } from '../schemas';
import { CUSTOM_MEASURE_KIND_INFO, customChartOptions, customTypeSummary, defaultCustomGoalType, makeCustomDef, withCustomGasDescriptions } from '../goal-types/custom';
import { goalMeasure, goalMeasureInfo, goalResponses, usesPromptCounters } from '../goal-measures';
import { formatGoalTarget } from '../helpers';
import { goalAccuracyText } from '../goal-input-logic';
import { isValidStoredCustomGoalType, customGoalTypeUpdateFields } from '../custom-goal-types';
import { listItems } from '../item-mastery';
import { isGasGoal } from '../gas';
import { matchTextToTarget } from '../goal-blanks';

// The builder's measures modeled on four more built-in goal types: interval recording (Behavior Interval), a goal
// attainment scale (Goal Attainment Scale), item mastery (Item Mastery) and opportunities (Communication Opportunities).

const type = (kind: CustomMeasureKind, overrides: Partial<CustomGoalType> = {}): CustomGoalType => ({
  ...defaultCustomGoalType('ct-x'), name: 'Test type', kind, defaultTarget: CUSTOM_MEASURE_KIND_INFO[kind].defaultTarget, ...overrides,
});
const goalOf = (ct: CustomGoalType, target?: number): Goal =>
  ({ id: 'g1', name: 'Goal', type: 'CUSTOM', smartGoal: 'Ada will do it.', customType: ct, sessionTargetValue: target, targetDirection: ct.direction } as Goal);

describe('custom measures modeled on more built-in goal types', () => {
  it('are offered by the builder, validate, and pass the stored-list check', () => {
    for (const kind of ['interval', 'gas', 'items', 'opportunities'] as const) {
      const ct = type(kind);
      expect(CUSTOM_MEASURE_KIND_INFO[kind].description).toMatch(/like /);
      expect(CustomGoalTypeSchema.safeParse(ct).success).toBe(true);
      expect(isValidStoredCustomGoalType(ct)).toBe(true);
      expect(customTypeSummary(ct).length).toBeGreaterThan(0);
    }
  });

  it('interval recording: % of intervals marked +, starting from the type\'s setup', () => {
    const ct = type('interval', { interval: { label: 'On task', method: 'whole', intervalSeconds: 30, intervalCount: 4 } });
    const goal = goalOf(ct, 75);
    const fresh = makeCustomDef(ct).initialData();
    expect(fresh).toMatchObject({ method: 'whole', intervalSeconds: 30, intervalCount: 4 });
    expect(goalMeasure(goal, fresh)).toBeNull();
    const data = { ...fresh, intervals: [true, false, true, null] };
    expect(goalMeasure(goal, data)).toBeCloseTo(66.67, 1);
    expect(goalAccuracyText(goal, data)).toBe('66.7% of intervals (2/3)');
    expect(formatGoalTarget(goal, 75)).toBe('≥ 75% of intervals');
    expect(customTypeSummary(ct)).toBe('4 × 30 s intervals');
    // Saving stops the timer and stores the setup and percentage used.
    const saved = makeCustomDef(ct).finalizeData({ intervals: [true, true], timerStartedAt: 1_000 }, 2_000);
    expect(saved).toMatchObject({ method: 'whole', intervalSeconds: 30, intervalCount: 4, timerStartedAt: null, percentIntervals: 100 });
    expect(CustomGoalTypeSchema.safeParse(type('interval', { interval: { label: 'x', method: 'partial', intervalSeconds: 60, intervalCount: 500 } })).success).toBe(false);
  });

  it('goal attainment scale: a level from -2 to +2, read with the type\'s descriptions', () => {
    const descriptions = ['Leaves the group', 'Joins with prompts', 'Joins on cue', '', 'Starts the activity'];
    const ct = type('gas', { gas: { levelDescriptions: descriptions } });
    const goal = goalOf(ct, 0);
    expect(isGasGoal(goal)).toBe(true);
    expect(goalMeasure(goal, { gasLevel: -1 })).toBe(-1);
    expect(goalMeasure(goal, { gasLevel: 7 })).toBeNull();
    expect(goalMeasure(goal, makeCustomDef(ct).initialData())).toBeNull();
    expect(goalMeasureInfo(goal)).toMatchObject({ min: -2, max: 2 });
    expect(goalAccuracyText(goal, { gasLevel: 0 })).toBe('0 (Joins on cue)');
    expect(goalAccuracyText(goal, { gasLevel: 1 })).toBe('+1 (somewhat more than expected)');
    expect(formatGoalTarget(goal, 0)).toBe('level 0 (expected outcome)');
    // A goal's own description wins over the type's, level by level.
    expect(withCustomGasDescriptions({ ...goal, gasLevelDescriptions: ['', '', 'Own words', '', ''] }).gasLevelDescriptions)
      .toEqual(['Leaves the group', 'Joins with prompts', 'Own words', '', 'Starts the activity']);
    expect(customChartOptions(ct).map(o => o.id)).toContain('attainment-levels');
  });

  it('goal attainment scale: targets and baselines below 0 are allowed, above +2 are not', () => {
    expect(CustomGoalTypeSchema.safeParse(type('gas', { defaultTarget: -1 })).success).toBe(true);
    expect(CustomGoalTypeSchema.safeParse(type('gas', { defaultTarget: 3 })).success).toBe(false);
    expect(CustomGoalTypeSchema.safeParse(type('gas', { defaultTarget: 0.5 })).success).toBe(false);
    expect(isValidStoredCustomGoalType(type('gas', { defaultTarget: -2 }))).toBe(true);
    // Other kinds still can't take a negative target.
    expect(CustomGoalTypeSchema.safeParse(type('counter', { defaultTarget: -1 })).success).toBe(false);
    expect(isValidStoredCustomGoalType(type('counter', { defaultTarget: -1 }))).toBe(false);

    const ct = type('gas');
    const edit = { name: 'Goal name', smartGoal: 'Ada will join the group.', dataCaptureType: 'CUSTOM', customType: ct };
    expect(AssignedGoalEditSchema.safeParse({ ...edit, sessionTargetValue: -1, baseline: -2 }).success).toBe(true);
    expect(AssignedGoalEditSchema.safeParse({ ...edit, sessionTargetValue: 3 }).success).toBe(false);
    const template = { name: 'Template', type: 'CUSTOM', customType: ct, smartGoalPrompt: 'Student will join the group.', isDefault: false };
    expect(GoalTemplateSchema.safeParse({ ...template, sessionTargetValue: -1 }).success).toBe(true);
  });

  it('item mastery: % of the items tried that were correct, from the type\'s list', () => {
    const ct = type('items', { itemList: { items: ['cat', 'dog', ' Cat ', 'sun', ''] } });
    const goal = goalOf(ct, 80);
    expect(listItems(goal)).toEqual(['cat', 'dog', 'sun']);
    const fresh = makeCustomDef(ct).initialData();
    expect(fresh.items).toEqual([{ label: 'cat', result: '' }, { label: 'dog', result: '' }, { label: 'sun', result: '' }]);
    expect(goalMeasure(goal, fresh)).toBeNull();
    const data = { items: [{ label: 'cat', result: 'correct' }, { label: 'dog', result: 'incorrect' }, { label: 'sun', result: '' }] };
    expect(goalMeasure(goal, data)).toBe(50);
    expect(goalAccuracyText(goal, data)).toBe('50.0% (1/2 items)');
    expect(customTypeSummary(ct)).toBe('3 items');
    expect(customChartOptions(ct).map(o => o.id)).toContain('items-mastered');
    expect(CustomGoalTypeSchema.safeParse(type('items', { itemList: { items: [] } })).success).toBe(false);
  });

  it('opportunities: a scored grid with the prompt counters always on', () => {
    const ct = type('opportunities', { opportunities: { label: 'Requests', count: 3 }, extras: { promptLevel: false, notes: true } });
    const goal = goalOf(ct, 80);
    const fresh = makeCustomDef(ct).initialData();
    expect(fresh.trials).toEqual(['untouched', 'untouched', 'untouched']);
    expect(fresh.Independent).toBe(0);
    expect(usesPromptCounters(goal)).toBe(true);
    const data = { ...fresh, trials: ['correct', 'incorrect', 'correct', 'correct'] };
    expect(goalMeasure(goal, data)).toBe(75);
    expect(goalResponses(goal, data)).toEqual({ correct: 3, incorrect: 1, approximate: 0 });
    expect(goalAccuracyText(goal, data)).toBe('75.0% of opportunities (3/4)');
    expect(goalMeasureInfo(goal).label).toBe('% of opportunities');
    expect(customTypeSummary(ct)).toBe('3 requests');
  });

  it('percentage kinds keep a goal\'s text in step with its target; an attainment level does not', () => {
    const text = 'Ada will be on task with 80% accuracy.';
    expect(matchTextToTarget(text, goalOf(type('interval'), 70))).toBe('Ada will be on task with 70% accuracy.');
    expect(matchTextToTarget(text, goalOf(type('gas'), 0))).toBe(text);
  });

  it('updating a goal from a percentage kind to an attainment scale resets its target to the type\'s', () => {
    const fields = customGoalTypeUpdateFields(
      { type: 'CUSTOM', customType: type('items'), sessionTargetValue: 80, baseline: 40 },
      { ...type('gas'), version: 2 },
    );
    expect(fields.sessionTargetValue).toBe(0);
    expect(fields.baseline).toBeUndefined();
  });
});
