import { describe, expect, it } from 'vitest';
import type { CustomGoalType, Goal, GoalTemplate } from '../types';
import { defaultCustomGoalType } from '../goal-types/custom';
import { applyCustomGoalTypeUpdate, customGoalTypeUpdateChangesMeasure, customGoalTypeUpdateFields } from '../custom-goal-types';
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

  it('a narrower rating scale moves the target to the nearest end of it', () => {
    const r1: CustomGoalType = { ...v1, kind: 'rating', rating: { min: 1, max: 10 }, defaultTarget: 8 };
    const rated = { ...goal, customType: r1, sessionTargetValue: 8, baseline: 2 } as Goal;
    const r2: CustomGoalType = { ...r1, version: 2, rating: { min: 1, max: 5 }, defaultTarget: 4 };
    const updated = applyCustomGoalTypeUpdate(rated, r2);
    expect(updated.sessionTargetValue).toBe(5);
    expect(updated.baseline).toBe(2);
    expect(AssignedGoalEditSchema.safeParse(editValues(updated)).success).toBe(true);
  });

  it('changed to response time: the goal takes the type\'s "decrease", and keeps a target that still fits', () => {
    const v2: CustomGoalType = { ...v1, version: 2, kind: 'latency', direction: 'decrease', defaultTarget: 5 };
    const updated = applyCustomGoalTypeUpdate(goal, v2);
    expect(updated.targetDirection).toBe('decrease');
    // 80 is a valid response time (no top), so the IEP target isn't replaced by the type's default.
    expect(updated.sessionTargetValue).toBe(80);
    expect(updated.baseline).toBe(40);
    expect(meetsTarget(updated, 100, 80)).toBe(false);
    expect(meetsTarget(updated, 30, 80)).toBe(true);
  });

  it('a new kind keeps a target and baseline that fit its range (accuracy to trials, both 0-100%)', () => {
    const v2: CustomGoalType = { ...v1, version: 2, kind: 'trials', trials: { count: 10 }, defaultTarget: undefined };
    expect(customGoalTypeUpdateChangesMeasure(goal, v2)).toBe(true);
    const updated = applyCustomGoalTypeUpdate(goal, v2);
    expect(updated.sessionTargetValue).toBe(80);
    expect(updated.baseline).toBe(40);
    expect(updated.targetDirection).toBe('increase');
    // A type default target doesn't replace a target that fits.
    const withDefault = applyCustomGoalTypeUpdate({ ...goal, sessionTargetValue: 90 } as Goal, { ...v2, defaultTarget: 80 });
    expect(withDefault.sessionTargetValue).toBe(90);
    expect(withDefault.baseline).toBe(40);
    expect(AssignedGoalEditSchema.safeParse(editValues(withDefault)).success).toBe(true);
    // Nothing to fix, so only the type (and the direction it sets) is written.
    expect(Object.keys(customGoalTypeUpdateFields(goal, v2)).sort()).toEqual(['customType', 'targetDirection']);
  });

  it('a new kind keeps a baseline that fits even when the target is replaced', () => {
    const v2: CustomGoalType = { ...v1, version: 2, kind: 'rating', rating: { min: 1, max: 5 }, defaultTarget: 4 };
    const updated = applyCustomGoalTypeUpdate({ ...goal, baseline: 2 } as Goal, v2);
    expect(updated.sessionTargetValue).toBe(4);
    expect(updated.baseline).toBe(2);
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
