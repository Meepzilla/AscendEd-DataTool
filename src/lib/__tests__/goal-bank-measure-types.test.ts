import { describe, expect, it } from 'vitest';
import { DEFAULT_GOAL_TEMPLATES, applyDefaultTemplateUpdates } from '../goal-constants/seed-bank';

const byBankId = (id: string) => DEFAULT_GOAL_TEMPLATES.find(t => t.bankId === id)!;

describe('goal bank goals matched to their measure types', () => {
  it('uses Language Sample, Communication Count and Response Time where the goal describes that measure', () => {
    expect(byBankId('bank-0239')).toMatchObject({ type: 'LANGUAGE_SAMPLE', sessionTargetValue: 3 });
    for (const id of ['bank-0897', 'bank-0898', 'bank-0899', 'bank-0900']) {
      expect(byBankId(id), id).toMatchObject({ type: 'COMMUNICATION_COUNT', sessionTargetValue: 3, targetDirection: 'increase' });
    }
    expect(byBankId('bank-0283')).toMatchObject({ type: 'RESPONSE_TIME', sessionTargetValue: 5, targetDirection: 'decrease' });
    // Several functions at once stay Communication Functions.
    for (const id of ['bank-0896', 'bank-0901', 'bank-0902', 'bank-0903']) expect(byBankId(id).type, id).toBe('COMMUNICATION_FUNCTIONS');
  });

  it('updates stored copies still on the old type and leaves ones the user retyped', () => {
    const stored = (id: string, type: string, sessionTargetValue: number) =>
      ({ id, name: byBankId(id).name, type, isDefault: true, sessionTargetValue, smartGoalPrompt: '', generatedSmartGoal: '', createdAt: new Date(), userId: 'u' });
    const { templates, changed } = applyDefaultTemplateUpdates([
      stored('bank-0239', 'LANGUAGE_EXPRESSION', 80),
      stored('bank-0897', 'DISCRETE_TRIALS', 80),
      stored('bank-0283', 'LANGUAGE_COMPREHENSION', 80),
      stored('bank-0898', 'AAC', 80),
    ] as never[]);
    expect(changed).toBe(true);
    expect(templates.map((t: { type: string; sessionTargetValue?: number; targetDirection?: string }) => [t.type, t.sessionTargetValue, t.targetDirection])).toEqual([
      ['LANGUAGE_SAMPLE', 3, undefined],
      ['COMMUNICATION_COUNT', 3, 'increase'],
      ['RESPONSE_TIME', 5, 'decrease'],
      ['AAC', 80, undefined],
    ]);
  });

  it('measures the "at least 3 times" Communication Functions goals by total uses, and updates stored copies on the old default', () => {
    for (const id of ['bank-0896', 'bank-0901', 'bank-0902', 'bank-0903']) expect(byBankId(id), id).toMatchObject({ commMeasure: 'uses', sessionTargetValue: 3 });
    const stored = (id: string, extra: Record<string, unknown> = {}) =>
      ({ id, name: byBankId(id).name, bankId: id, type: 'COMMUNICATION_FUNCTIONS', isDefault: true, sessionTargetValue: 3, smartGoalPrompt: '', generatedSmartGoal: '', createdAt: new Date(), userId: 'u', ...extra });
    const { templates, changed } = applyDefaultTemplateUpdates([
      stored('bank-0896'),
      // Chosen by the user: left alone.
      stored('bank-0901', { commMeasure: 'functions' }),
      stored('bank-0902', { dataCaptureType: 'COMMUNICATION_COUNT' }),
      // Not a default copy: left alone.
      stored('bank-0903', { isDefault: false }),
    ] as never[]);
    expect(changed).toBe(true);
    expect(templates.map((t: { commMeasure?: string }) => t.commMeasure)).toEqual(['uses', 'functions', undefined, undefined]);
    // A second pass changes nothing.
    expect(applyDefaultTemplateUpdates(templates).changed).toBe(false);
  });
});
