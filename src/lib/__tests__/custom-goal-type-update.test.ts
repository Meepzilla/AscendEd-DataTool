import { describe, expect, it } from 'vitest';
import type { CustomGoalType, Goal, GoalTemplate } from '../types';
import { defaultCustomGoalType } from '../goal-types/custom';
import { customGoalTypeUpdateChangesMeasure, customGoalTypeUpdateFields } from '../custom-goal-types';

const applyCustomGoalTypeUpdate = <T extends Parameters<typeof customGoalTypeUpdateFields>[0]>(item: T, latest: Parameters<typeof customGoalTypeUpdateFields>[1]): T =>
  ({ ...item, ...customGoalTypeUpdateFields(item, latest) });
import { AssignedGoalEditSchema, GoalTemplateSchema } from '../schemas';
import { goalMeasure, meetsTarget } from '../goal-measures';

// "Update N to latest" for a custom goal type used to swap in the new type and nothing else. When the type's kind,
// scale or direction had changed, the goal kept a target the new scale can't reach (80 on a 1-5 rating, which Edit
// Goal then refused to save) and its old direction (a response time "increase" goal, so 30 s met a 5 s target).

const v1: CustomGoalType = { ...defaultCustomGoalType('ct-1'), name: 'Peer play', kind: 'accuracy', direction: 'increase', defaultTarget: 80 };
const goal: Goal = {
  id: 'g1', name: 'Peer play goal', type: 'CUSTOM', smartGoal: 'Student will join peer play with 80% accuracy.',
  customType: v1, sessionTargetValue: 80, targetDirection: 'increase', baseline: 40,
} as Goal;

const editValues = (g: Goal) => ({
  name: g.name, smartGoal: g.smartGoal, dataCaptureType: g.type, customType: g.customType,
  targetDirection: g.targetDirection, sessionTargetValue: g.sessionTargetValue, baseline: g.baseline,
});

describe('updating a goal to a changed custom goal type', () => {
  it('leaves target, baseline and direction alone when only labels changed', () => {
    const v2 = { ...v1, version: 2, accuracy: { ...v1.accuracy!, correctLabel: 'Yes' } };
    expect(customGoalTypeUpdateChangesMeasure(goal, v2)).toBe(false);
    expect(Object.keys(customGoalTypeUpdateFields(goal, v2))).toEqual(['customType']);
    expect(applyCustomGoalTypeUpdate(goal, v2)).toMatchObject({ sessionTargetValue: 80, baseline: 40, targetDirection: 'increase' });
  });

  it('accuracy changed to a 1-5 rating: takes the type\'s target and clears the baseline, so Edit Goal can save it', () => {
    const v2: CustomGoalType = { ...v1, version: 2, kind: 'rating', rating: { min: 1, max: 5 }, defaultTarget: 4 };
    expect(customGoalTypeUpdateChangesMeasure(goal, v2)).toBe(true);
    const updated = applyCustomGoalTypeUpdate(goal, v2);
    expect(updated.sessionTargetValue).toBe(4);
    expect(updated.baseline).toBeUndefined();
    expect(updated.customType?.kind).toBe('rating');
    expect(AssignedGoalEditSchema.safeParse(editValues(updated)).success).toBe(true);
    // Without a usable default target the target is cleared rather than left impossible.
    const noDefault = applyCustomGoalTypeUpdate(goal, { ...v2, defaultTarget: undefined });
    expect('sessionTargetValue' in noDefault && noDefault.sessionTargetValue).toBe(undefined);
  });

  it('a changed rating scale (narrower, wider or shifted) takes the type\'s target and clears the baseline', () => {
    const r1: CustomGoalType = { ...v1, kind: 'rating', rating: { min: 1, max: 5 }, defaultTarget: 4 };
    const rated = { ...goal, customType: r1, sessionTargetValue: 4, baseline: 2, baselineDate: '2026-09-01' } as Goal;
    for (const [rating, defaultTarget] of [[{ min: 1, max: 10 }, 8], [{ min: 1, max: 3 }, 3], [{ min: 0, max: 4 }, 3]] as const) {
      const r2: CustomGoalType = { ...r1, version: 2, rating, defaultTarget };
      const updated = applyCustomGoalTypeUpdate(rated, r2);
      // 4 of 5 is not 4 of 10: the old number is not kept just because it fits the new scale.
      expect(updated.sessionTargetValue).toBe(defaultTarget);
      expect(updated.baseline).toBeUndefined();
      expect(updated.baselineDate).toBeUndefined();
      expect(AssignedGoalEditSchema.safeParse(editValues(updated)).success).toBe(true);
    }
    // The same scale keeps them.
    const same = applyCustomGoalTypeUpdate(rated, { ...r1, version: 2, direction: 'decrease' });
    expect(same.sessionTargetValue).toBe(4);
  });

  it('changed to response time: the goal takes the type\'s "decrease" and default target, and clears the % baseline', () => {
    const v2: CustomGoalType = { ...v1, version: 2, kind: 'latency', direction: 'decrease', defaultTarget: 5 };
    const updated = applyCustomGoalTypeUpdate(goal, v2);
    expect(updated.targetDirection).toBe('decrease');
    expect(updated.sessionTargetValue).toBe(5);
    expect(updated.baseline).toBeUndefined();
    expect(meetsTarget(updated, 30, 5)).toBe(false);
    expect(meetsTarget(updated, 3, 5)).toBe(true);
  });

  it('a new kind keeps a target and baseline when the unit is the same (accuracy to trials, both 0-100%)', () => {
    const v2: CustomGoalType = { ...v1, version: 2, kind: 'trials', trials: { count: 10 }, defaultTarget: undefined };
    expect(customGoalTypeUpdateChangesMeasure(goal, v2)).toBe(true);
    const updated = applyCustomGoalTypeUpdate(goal, v2);
    expect(updated.sessionTargetValue).toBe(80);
    expect(updated.baseline).toBe(40);
    expect(updated.targetDirection).toBe('increase');
    // A type default target doesn't replace a target that fits in the same unit.
    const withDefault = applyCustomGoalTypeUpdate({ ...goal, sessionTargetValue: 90 } as Goal, { ...v2, defaultTarget: 80 });
    expect(withDefault.sessionTargetValue).toBe(90);
    expect(withDefault.baseline).toBe(40);
    expect(AssignedGoalEditSchema.safeParse(editValues(withDefault)).success).toBe(true);
    // Nothing to fix, so only the type (and the direction it sets) is written.
    expect(Object.keys(customGoalTypeUpdateFields(goal, v2)).sort()).toEqual(['customType', 'targetDirection']);
  });

  it('a new kind with a different unit clears the baseline even when its number would fit the new range', () => {
    const v2: CustomGoalType = { ...v1, version: 2, kind: 'rating', rating: { min: 1, max: 5 }, defaultTarget: 4 };
    const updated = applyCustomGoalTypeUpdate({ ...goal, baseline: 2 } as Goal, v2);
    expect(updated.sessionTargetValue).toBe(4);
    expect(updated.baseline).toBeUndefined();
    expect(AssignedGoalEditSchema.safeParse(editValues(updated)).success).toBe(true);
  });

  it('only the direction changed: the goal follows it', () => {
    const v2: CustomGoalType = { ...v1, version: 2, direction: 'decrease' };
    expect(customGoalTypeUpdateChangesMeasure(goal, v2)).toBe(true);
    const fields = customGoalTypeUpdateFields(goal, v2);
    expect(fields.targetDirection).toBe('decrease');
    expect('sessionTargetValue' in fields).toBe(false);
    expect(goalMeasure(applyCustomGoalTypeUpdate(goal, v2), { correct: 8, incorrect: 2 })).toBe(80);
  });

  it('clears or replaces target and baseline when the unit changes even if the number fits', () => {
    // 80% accuracy -> outbursts counter (decrease, no default target): 80 is not 80 outbursts.
    const toCounter: CustomGoalType = { ...v1, version: 2, kind: 'counter', counter: { label: 'Outbursts', perMinute: false }, direction: 'decrease', defaultTarget: undefined };
    const cleared = applyCustomGoalTypeUpdate(goal, toCounter);
    expect(cleared.targetDirection).toBe('decrease');
    expect(cleared.sessionTargetValue).toBeUndefined();
    expect(cleared.baseline).toBeUndefined();

    // With a default target on the new type, it uses that default instead of keeping 80% as 80 outbursts.
    const toCounterWithDefault: CustomGoalType = { ...toCounter, defaultTarget: 5 };
    const withDefault = applyCustomGoalTypeUpdate(goal, toCounterWithDefault);
    expect(withDefault.sessionTargetValue).toBe(5);
    expect(withDefault.baseline).toBeUndefined();
    expect(meetsTarget(withDefault, 79, withDefault.sessionTargetValue!)).toBe(false);

    // Counter (count) -> counter (per minute): different unit, so count target/baseline are not kept as /min.
    const countType: CustomGoalType = { ...v1, kind: 'counter', counter: { label: 'Requests', perMinute: false }, direction: 'increase', defaultTarget: 5 };
    const countGoal = { ...goal, customType: countType, sessionTargetValue: 5, baseline: 1 } as Goal;
    const rateType: CustomGoalType = { ...countType, version: 2, counter: { label: 'Requests', perMinute: true }, defaultTarget: undefined };
    const toRate = applyCustomGoalTypeUpdate(countGoal, rateType);
    expect(toRate.sessionTargetValue).toBeUndefined();
    expect(toRate.baseline).toBeUndefined();

    // Utterances (words) -> utterances (morphemes): different unit.
    const wordsType: CustomGoalType = { ...v1, kind: 'utterances', utterances: { unit: 'words' }, direction: 'increase', defaultTarget: 4 };
    const wordsGoal = { ...goal, customType: wordsType, sessionTargetValue: 4, baseline: 2 } as Goal;
    const morphType: CustomGoalType = { ...wordsType, version: 2, utterances: { unit: 'morphemes' }, defaultTarget: 5 };
    expect(customGoalTypeUpdateChangesMeasure(wordsGoal, morphType)).toBe(true);
    const toMorph = applyCustomGoalTypeUpdate(wordsGoal, morphType);
    expect(toMorph.sessionTargetValue).toBe(5);
    expect(toMorph.baseline).toBeUndefined();
  });

  it('clears a baseline that ends up on the wrong side of the target when direction flips', () => {
    // Increase (target 80, baseline 40) -> decrease: 40 < 80 is already below the decrease target.
    const toDecrease: CustomGoalType = { ...v1, version: 2, direction: 'decrease' };
    const dec = applyCustomGoalTypeUpdate({ ...goal, baselineDate: '2026-09-01' } as Goal, toDecrease);
    expect(dec.targetDirection).toBe('decrease');
    expect(dec.sessionTargetValue).toBe(80);
    expect(dec.baseline).toBeUndefined();
    expect(dec.baselineDate).toBeUndefined();

    // Decrease (target 2, baseline 10) -> increase: 10 > 2 is already above the increase target.
    const decCounter: CustomGoalType = { ...v1, kind: 'counter', counter: { label: 'Prompts', perMinute: false }, direction: 'decrease', defaultTarget: 2 };
    const decGoal = { ...goal, customType: decCounter, sessionTargetValue: 2, targetDirection: 'decrease', baseline: 10 } as Goal;
    const inc = applyCustomGoalTypeUpdate(decGoal, { ...decCounter, version: 2, direction: 'increase' });
    expect(inc.targetDirection).toBe('increase');
    expect(inc.sessionTargetValue).toBe(2);
    expect(inc.baseline).toBeUndefined();

    // Baseline already on the right side of the new direction is kept.
    const rightSide = applyCustomGoalTypeUpdate({ ...goal, sessionTargetValue: 50, baseline: 70 } as Goal, toDecrease);
    expect(rightSide.baseline).toBe(70);
  });

  it('templates get the same treatment, so goals assigned from them later can be met', () => {
    const template = {
      id: 't1', name: 'Peer play template', type: 'CUSTOM', customType: v1, smartGoalPrompt: 'Peer play at 80% accuracy.',
      generatedSmartGoal: '', sessionTargetValue: 80, targetDirection: 'increase', createdAt: new Date(), isDefault: false,
    } as GoalTemplate;
    const v2: CustomGoalType = { ...v1, version: 2, kind: 'rating', rating: { min: 1, max: 5 }, defaultTarget: 4 };
    const updated = applyCustomGoalTypeUpdate(template, v2);
    expect(updated.sessionTargetValue).toBe(4);
    expect(GoalTemplateSchema.safeParse(updated).success).toBe(true);
  });
});
