import { describe, expect, it } from 'vitest';
import {
  goalIntelligibilitySettings, intelligibilityResultText, intelligibilitySentences, intelligibilitySummary, sessionIntelligibilitySettings,
} from '../intelligibility';
import { INTELLIGIBILITY_TEMPLATES } from '../goal-constants/intelligibility';
import { DEFAULT_GOAL_TEMPLATES, applyDefaultTemplateUpdates } from '../goal-constants/seed-bank';
import { GOAL_TYPES, GOAL_TYPES_WITHOUT_PROMPT_COUNTERS } from '../goal-constants';
import { getGoalTypeDef } from '../goal-types';
import { goalAccuracyText } from '../goal-input-logic';
import { applyGoalHotkey } from '../data-entry-hotkeys';
import { formatGoalTarget } from '../helpers';

const goal = (smartGoal: string) => ({ type: 'INTELLIGIBILITY' as const, name: 'Intelligibility', smartGoal });

describe('intelligibility goal type', () => {
  it('is a built-in type, without the prompt counters', () => {
    expect(GOAL_TYPES.INTELLIGIBILITY).toBe('INTELLIGIBILITY');
    expect(GOAL_TYPES_WITHOUT_PROMPT_COUNTERS).toContain('INTELLIGIBILITY');
    const def = getGoalTypeDef('INTELLIGIBILITY');
    expect(def.label).toBe('Intelligibility');
    expect(def.defaultDirection).toBe('increase');
    expect(def.usesPromptCounters).toBe(false);
    expect(def.initialData()).toEqual({ understood: 0, partlyUnderstood: 0, notUnderstood: 0, notes: '' });
  });

  it('measures the share fully understood; partly understood counts as not understood', () => {
    const def = getGoalTypeDef('INTELLIGIBILITY');
    const g = goal('');
    expect(def.measure(g, { understood: 0, partlyUnderstood: 0, notUnderstood: 0 })).toBeNull();
    expect(def.measure(g, { understood: 15, partlyUnderstood: 2, notUnderstood: 3 })).toBe(75);
    expect(def.measure(g, { understood: 0, notUnderstood: 4 })).toBe(0);
    expect(def.isPercent(g)).toBe(true);
    expect(def.measureInfo(g)).toEqual({ label: '% intelligible', unit: '%', max: 100 });
    expect(def.narrativeNoun(g)).toBe('intelligibility');
    expect(def.formatTarget(g, 80)).toBe('80% intelligible');
    expect(formatGoalTarget(g, 80)).toBe('80% intelligible');
    expect(def.formulaText(g)).toMatch(/Partly understood counts as not understood/);
    expect(intelligibilitySummary({ understood: '3', partlyUnderstood: -2, notUnderstood: 'x' })).toEqual({ understood: 3, partlyUnderstood: 0, notUnderstood: 0, total: 3, percent: 100 });
  });

  it('reads what is judged, the listener and the speech task from the goal statement', () => {
    expect(goalIntelligibilitySettings(goal('understood by an unfamiliar listener in 70% of utterances in conversation')))
      .toEqual({ unit: 'utterances', listener: 'unfamiliar', task: 'conversation' });
    expect(goalIntelligibilitySettings(goal('single words during picture naming understood by a familiar listener with 90% of words understood')))
      .toEqual({ unit: 'words', listener: 'familiar', task: 'words' });
    expect(goalIntelligibilitySettings(goal('produce sentences that are understood in 80% of utterances')))
      .toEqual({ unit: 'utterances', listener: 'familiar', task: 'sentences' });
    expect(goalIntelligibilitySettings(goal('speak in conversation with 75% of words understood by an unfamiliar listener')))
      .toEqual({ unit: 'words', listener: 'unfamiliar', task: 'conversation' });
    // A session's own choices win over the goal statement.
    expect(sessionIntelligibilitySettings({ listener: 'familiar', unit: 'words' }, goal('unfamiliar listener, utterances, conversation')))
      .toEqual({ unit: 'words', listener: 'familiar', task: 'conversation' });
    expect(sessionIntelligibilitySettings({ listener: 'someone' }, goal('unfamiliar listener')).listener).toBe('unfamiliar');
  });

  it('has built-in goals whose statements match the measure and its settings', () => {
    expect(INTELLIGIBILITY_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    const expected: Record<string, ReturnType<typeof goalIntelligibilitySettings>> = {
      'Speak intelligibly in conversation with familiar listeners': { unit: 'utterances', listener: 'familiar', task: 'conversation' },
      'Speak intelligibly in conversation with unfamiliar listeners': { unit: 'utterances', listener: 'unfamiliar', task: 'conversation' },
      'Speak intelligibly in sentences': { unit: 'utterances', listener: 'familiar', task: 'sentences' },
      'Produce intelligible single words': { unit: 'words', listener: 'familiar', task: 'words' },
      'Increase words understood in connected speech (unfamiliar listener)': { unit: 'words', listener: 'unfamiliar', task: 'conversation' },
    };
    for (const t of INTELLIGIBILITY_TEMPLATES) {
      expect(DEFAULT_GOAL_TEMPLATES.some(d => d.name === t.name && d.type === 'INTELLIGIBILITY'), t.name).toBe(true);
      expect(t.generatedSmartGoal, t.name).toContain(`${t.sessionTargetValue}%`);
      expect(t.generatedSmartGoal.startsWith('By [date], the student will'), t.name).toBe(true);
      expect(goalIntelligibilitySettings({ name: t.name, smartGoal: t.generatedSmartGoal }), t.name).toEqual(expected[t.name]);
    }
  });

  it('shows the result with how it was measured', () => {
    const g = goal('understood by an unfamiliar listener in conversation, 70% of utterances');
    expect(goalAccuracyText(g, { understood: 0, partlyUnderstood: 0, notUnderstood: 0 })).toBe('N/A (no utterances judged yet) · unfamiliar listener, conversation');
    expect(goalAccuracyText(g, { understood: 6, partlyUnderstood: 1, notUnderstood: 1 })).toBe('75.0% of utterances understood (6/8, 1 partly) · unfamiliar listener, conversation');
    expect(intelligibilityResultText({ understood: 9, notUnderstood: 1, unit: 'words', task: 'words', listener: 'familiar' }))
      .toBe('90.0% of words understood (9/10) · familiar listener, single words');
  });

  it('works with the Data Entry keys: C understood, N not understood, B partly', () => {
    const data = { understood: 0, partlyUnderstood: 0, notUnderstood: 0 };
    expect(applyGoalHotkey('INTELLIGIBILITY', 'C', data)).toMatchObject({ understood: 1 });
    expect(applyGoalHotkey('INTELLIGIBILITY', 'N', data)).toMatchObject({ notUnderstood: 1 });
    expect(applyGoalHotkey('INTELLIGIBILITY', 'B', data)).toMatchObject({ partlyUnderstood: 1 });
  });

  it('describes the sessions in reports, comparing listeners when both were used', () => {
    const g = goal('in conversation, 80% of utterances');
    expect(intelligibilitySentences('Ava', g, [{ understood: 0, notUnderstood: 0 }])).toEqual([]);
    expect(intelligibilitySentences('Ava', g, [
      { understood: 8, notUnderstood: 2, listener: 'familiar' },
      { understood: 5, partlyUnderstood: 1, notUnderstood: 4, listener: 'unfamiliar' },
    ])).toEqual([
      'Across all sessions, 13 of 20 utterances Ava said were fully understood, 1 partly understood (65%).',
      'With familiar listeners, intelligibility averaged 80% (1 session); with unfamiliar listeners, 50% (1 session).',
    ]);
    expect(intelligibilitySentences('Ava', g, [{ understood: 3, notUnderstood: 1 }, { understood: 4, notUnderstood: 0 }])[1])
      .toBe('Speech was judged by a familiar listener in every session.');
  });

  it('switches the goal bank goals about being understood, and updates stored copies of them', () => {
    const typeOf = (name: string) => DEFAULT_GOAL_TEMPLATES.find(t => t.name === name);
    const switched = [
      'Maintain clear intelligibility while increasing their speech rate and sentence complexity…',
      'Use pacing strategies (e.g., pacing board, tapping) to maintain an intelligible speaking…',
      'Use clear slow speech and pausing to gather their thoughts to improve their…',
    ];
    for (const name of switched) expect(typeOf(name), name).toMatchObject({ type: 'INTELLIGIBILITY', sessionTargetValue: 80 });
    // Scored by a sound's accuracy, so articulation (it was a 1-5 rating).
    expect(typeOf('Successfully produce final consonants in CVC words')).toMatchObject({ type: 'ARTICULATION', sessionTargetValue: 80 });

    const stored = [
      { id: 't1', name: switched[0], type: 'QUALITATIVE_OBSERVATION', isDefault: true, sessionTargetValue: 4, smartGoalPrompt: '', generatedSmartGoal: '', createdAt: new Date(), userId: 'u' },
      { id: 't2', name: switched[2], type: 'ARTICULATION', isDefault: true, sessionTargetValue: 80, smartGoalPrompt: '', generatedSmartGoal: '', createdAt: new Date(), userId: 'u' },
      // Changed to another type by the user: left alone.
      { id: 't3', name: switched[1], type: 'COGNITIVE', isDefault: true, sessionTargetValue: 4, smartGoalPrompt: '', generatedSmartGoal: '', createdAt: new Date(), userId: 'u' },
    ] as never[];
    const { templates, changed } = applyDefaultTemplateUpdates(stored);
    expect(changed).toBe(true);
    expect(templates.map((t: { type: string; sessionTargetValue?: number }) => [t.type, t.sessionTargetValue])).toEqual([
      ['INTELLIGIBILITY', 80], ['INTELLIGIBILITY', 80], ['COGNITIVE', 4],
    ]);
  });
});
