import { describe, expect, it } from 'vitest';
import { DEFAULT_GOAL_TEMPLATES, applyDefaultTemplateTextUpdates, applyDefaultTemplateUpdates } from '../goal-constants/seed-bank';
import typeUpdates from '../goal-constants/goal-bank-type-updates.json';
import { fillNameBlanks } from '../goal-blanks';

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

  it('keeps the data capture type, target, direction and wording of a copy the user set to another method', () => {
    const stored = { id: 't', name: byBankId('bank-0239').name, bankId: 'bank-0239', type: 'LANGUAGE_EXPRESSION', dataCaptureType: 'DISCRETE_TRIALS',
      isDefault: true, sessionTargetValue: 90, targetDirection: 'increase', smartGoalPrompt: 'Mine', generatedSmartGoal: '', createdAt: new Date(), userId: 'u' };
    const { templates, changed } = applyDefaultTemplateUpdates([stored] as never[]);
    expect(changed).toBe(true);
    expect(templates[0]).toMatchObject({ type: 'LANGUAGE_SAMPLE', dataCaptureType: 'DISCRETE_TRIALS', sessionTargetValue: 90, targetDirection: 'increase', smartGoalPrompt: 'Mine' });
    expect(applyDefaultTemplateUpdates(templates).changed).toBe(false);
  });

  it('keeps a target the user set when a functions copy moves to total uses', () => {
    const stored = { id: 't', name: byBankId('bank-0896').name, bankId: 'bank-0896', type: 'COMMUNICATION_FUNCTIONS', isDefault: true,
      sessionTargetValue: 5, smartGoalPrompt: '', generatedSmartGoal: '', createdAt: new Date(), userId: 'u' };
    expect(applyDefaultTemplateUpdates([stored] as never[]).templates[0]).toMatchObject({ commMeasure: 'uses', sessionTargetValue: 5 });
  });

  it('names only templates that exist in its type updates (no entry left on an earlier name)', () => {
    const names = new Set(DEFAULT_GOAL_TEMPLATES.map(t => t.name));
    expect((typeUpdates as { name: string }[]).filter(u => !names.has(u.name))).toEqual([]);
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

describe('goal bank wording', () => {
  const bank = DEFAULT_GOAL_TEMPLATES.filter(t => t.bankId);
  const trialOrRating = new Set(['DISCRETE_TRIALS', 'COMMUNICATION_OPPORTUNITIES', 'LANGUAGE_COMPREHENSION', 'LANGUAGE_EXPRESSION', 'AAC',
    'ARTICULATION', 'PHONOLOGICAL_PROCESSES', 'FEEDING_SWALLOWING', 'QUALITATIVE_OBSERVATION', 'COGNITIVE', 'INTELLIGIBILITY']);
  const stated = /\d+\s*%|\b\d+\/\d+\b|___\s*%|\b(\d+|___) (out )?of (\d+|___)\b|at least|no more than|rating|within (\d+|___)|\bMLU\b|(\d+|___) times|accuracy|\d+ (trials|turns|exchanges)|\b(\d+|___) (\w+ )?opportunities/i;

  it('states how success is measured in every opportunity, accuracy and rating goal', () => {
    const missing = bank.filter(t => trialOrRating.has(t.type) && !stated.test(t.generatedSmartGoal)).map(t => t.bankId);
    expect(missing).toEqual([]);
    expect(byBankId('bank-0156').generatedSmartGoal).toContain('preference questions in 4 out of 5 opportunities, as measured by');
    expect(byBankId('bank-0296').generatedSmartGoal).toContain('unfamiliar listeners, with a rating of at least 4 out of 5, as measured by');
    expect(byBankId('bank-0295').generatedSmartGoal).toContain('with at least 80% of their utterances understood, as measured by');
  });

  it('writes every blank as ___ and uses no deficit wording', () => {
    for (const t of bank) {
      expect(t.generatedSmartGoal, t.bankId).not.toMatch(/\b[xX] number\b|\b[xX]%|\bfor X minutes|_{4,}|deficit/);
    }
    expect(byBankId('bank-0359').generatedSmartGoal).toContain('for ___ minutes when given no more than ___ redirections with ___% accuracy');
    expect(byBankId('bank-0374').generatedSmartGoal).toContain('compensate for visual processing differences');
  });

  it('writes every blank in a name as ___ too, so the name\'s blanks fill from the goal\'s', () => {
    for (const t of bank) expect(t.name, t.bankId).not.toMatch(/\b[xX] number\b|\b[xX]%|\bfor X minutes|_{4,}|\[X\]|deficit/);
    for (const id of ['bank-0340', 'bank-0358']) {
      const t = byBankId(id);
      const blanks = (t.name.match(/___/g) ?? []).length;
      expect(blanks, id).toBeGreaterThan(0);
      const fills = Array.from({ length: (t.generatedSmartGoal.match(/___/g) ?? []).length }, (_, i) => `v${i}`);
      const filled = fillNameBlanks({ name: t.name, smartGoal: t.generatedSmartGoal, blankFills: fills } as never);
      expect(filled, id).not.toContain('___');
    }
  });

  it('updates stored copies still in the earlier wording, and keeps text the user edited', () => {
    const current = byBankId('bank-0156');
    const earlier = 'By [date], using multimodal communication, the student will accurately answer “yes/no” questions regarding objective facts (e.g., “Is this a dog?”) rather than just preference questions, as measured by SLP or teacher observation and data collection.';
    const copy = (text: string) => ({ ...current, id: text.length.toString(), createdAt: new Date(), userId: 'u', generatedSmartGoal: text });
    const { templates } = applyDefaultTemplateTextUpdates([copy(earlier), copy(`${earlier} Edited.`)] as never[]);
    expect(templates.map((t: { generatedSmartGoal: string }) => t.generatedSmartGoal)).toEqual([current.generatedSmartGoal, `${earlier} Edited.`]);
  });

  it('gives stored copies of bank-0344 and bank-0350 the target that matches their 10/10 wording', () => {
    const current = byBankId('bank-0344');
    expect(current.sessionTargetValue).toBe(100);
    const earlier = 'By [date], the student will demonstrate a swallow delay of only 1-2 seconds following thermal gustatory stimulation on 10/10 therapeutic trials to reduce the risk of food residue falling into the airway in 4 out of 5 opportunities, as measured by SLP or teacher observation and data collection.';
    const copy = (id: string, extra: object) => ({ ...current, id, createdAt: new Date(), userId: 'u', ...extra });
    const { templates, changed } = applyDefaultTemplateTextUpdates([
      // Still the earlier wording and target: both update.
      copy('a', { generatedSmartGoal: earlier, sessionTargetValue: 80 }),
      // Text already updated by 5.12.4, target left at 80: the target updates.
      copy('b', { sessionTargetValue: 80 }),
      // A target the user chose: kept.
      copy('c', { sessionTargetValue: 90 }),
      // Text the user edited: kept, and so is its target.
      copy('d', { generatedSmartGoal: `${earlier} Edited.`, sessionTargetValue: 80 }),
    ] as never[]);
    expect(changed).toBe(true);
    expect(templates.map((t: { sessionTargetValue?: number }) => t.sessionTargetValue)).toEqual([100, 100, 90, 80]);
    expect((templates[0] as { generatedSmartGoal: string }).generatedSmartGoal).toBe(current.generatedSmartGoal);
    // A second pass changes nothing.
    expect(applyDefaultTemplateTextUpdates(templates).changed).toBe(false);
  });
});
