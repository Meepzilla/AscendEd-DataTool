import { describe, expect, it } from 'vitest';
import {
  goalIntelligibilitySettings, intelligibilityResultText, intelligibilitySentences, intelligibilitySummary, sessionIntelligibilitySettings,
  intelligibilityCount, withIntelligibilitySettings,
} from '../intelligibility';
import { freshStudentState, sessionFromState } from '../data-entry-session';
import { buildNarrative } from '../report-narrative';
import { buildCombinedChartSeries, buildGoalOutcomeComparison } from '../report-chart-views';
import { pooledTrialResponses } from '../goal-measures';
import { summaryExplanations } from '../report-formulas';
import { session } from './helpers';
import type { Goal, Student } from '../types';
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
      'Across all sessions, 13 of 20 utterances Ava said in conversation were fully understood, 1 partly understood (65%).',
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

describe('Intelligibility result text', () => {
  it('reads the listener and task from the goal for a session that stored none', () => {
    const goal = { type: 'INTELLIGIBILITY', smartGoal: 'Ava will be understood by an unfamiliar listener in conversation in 80% of utterances.' };
    const text = getGoalTypeDef(goal as never).accuracyText!({ understood: 8, partly: 0, notUnderstood: 2 }, goal as never);
    expect(text).toMatch(/unfamiliar listener/);
  });
});

describe('Intelligibility settings stay as measured', () => {
  const recordedAs = goal('Ava will be understood by unfamiliar listeners in conversation.');

  it('stamps the resolved settings on a saved session, so a later goal text edit does not change it', () => {
    const state = freshStudentState({ id: 'ava', name: 'Ava', goals: [{ ...recordedAs, id: 'gi' }] } as unknown as Student);
    state.goalData.gi = { ...state.goalData.gi, understood: 8, notUnderstood: 2 };
    const saved = sessionFromState(state, { date: new Date('2026-10-05T09:00:00Z'), time: '09:00', endTime: '09:30' });
    expect(saved.goals[0].data).toMatchObject({ listener: 'unfamiliar', task: 'conversation' });
    // Nothing judged: the data is left as it is.
    expect(withIntelligibilitySettings(recordedAs, { understood: 0 })).toEqual({ understood: 0 });
  });

  it('reads older unstamped sessions with the goal as it was recorded, not today\'s goal text', () => {
    const edited = { ...recordedAs, id: 'gi', smartGoal: 'Ava will be understood by familiar listeners in single words.' };
    const old = session({
      date: '2026-10-01T09:00:00Z',
      goals: [{ goalId: 'gi', goalName: 'Intelligibility', goalType: 'INTELLIGIBILITY', data: { understood: 6, notUnderstood: 4 } }],
      originalGoalHeaders: [{ ...recordedAs, id: 'gi' } as unknown as Goal],
    });
    const text = buildNarrative({ student: { id: 'st1', name: 'Ava Smith', goals: [] } as unknown as Student, goals: [edited as unknown as Goal], sessions: [old] });
    expect(text).toMatch(/an unfamiliar listener/);
  });

  it('is left out of the pooled trial charts and labeled as listener judgments', () => {
    const artic = { ...goal(''), id: 'ga', type: 'ARTICULATION' as const, name: 'Produce /s/' } as unknown as Goal;
    const intel = { ...recordedAs, id: 'gi' } as unknown as Goal;
    const s = session({ date: '2026-10-05T09:00:00Z', goals: [
      { goalId: 'ga', goalName: 'Produce /s/', goalType: 'ARTICULATION', data: { correct: 5, incorrect: 5, approximate: 0 } },
      { goalId: 'gi', goalName: 'Intelligibility', goalType: 'INTELLIGIBILITY', data: { understood: 9, partlyUnderstood: 1, notUnderstood: 0 } },
    ] });
    const [point] = buildCombinedChartSeries([s], [artic, intel], 'session');
    expect(point).toMatchObject({ correct: 5, incorrect: 5, approximate: 0, opportunities: 10 });
    expect(buildGoalOutcomeComparison([s], [artic, intel]).map(r => r.goalId)).toEqual(['ga']);
    expect(pooledTrialResponses(intel)).toBeNull();
    expect(summaryExplanations({ correct: 0, incorrect: 0, approximate: 0, opportunities: 0 }, false).accuracy).toMatch(/Intelligibility goals are left out/);
  });
});

describe('Intelligibility edge cases', () => {
  it('counts whole judged numbers the same way in Data Entry and in charts, ignoring booleans', () => {
    const responses = getGoalTypeDef(goal('')).responses;
    expect(intelligibilitySummary({ understood: 0.5, notUnderstood: 0.5 }).percent).toBeNull();
    expect(responses({ understood: 0.5, notUnderstood: 0.5 })).toEqual({ correct: 0, incorrect: 0, approximate: 0 });
    expect(responses({ understood: true, notUnderstood: '2', partlyUnderstood: -3 })).toEqual({ correct: 0, incorrect: 2, approximate: 0 });
    expect(intelligibilityCount(Infinity)).toBe(0);
    expect(intelligibilityCount('7.9')).toBe(7);
  });

  it('reads the goal text with blanks filled, hyphenated single-word wording, and "multi-word" as a length', () => {
    expect(goalIntelligibilitySettings({ smartGoal: 'understood by ___ listeners', blankFills: ['unfamiliar'] }).listener).toBe('unfamiliar');
    expect(goalIntelligibilitySettings({ smartGoal: 'at the single-word level' })).toMatchObject({ task: 'words', unit: 'words' });
    expect(goalIntelligibilitySettings({ smartGoal: 'word-level productions understood' }).task).toBe('words');
    expect(goalIntelligibilitySettings({ smartGoal: 'multi-word utterances in conversation' }).unit).toBe('utterances');
    expect(goalIntelligibilitySettings({ smartGoal: 'understood when using multi-word phrases' }).unit).toBe('utterances');
  });

  it('reads bank-0295 ("sentence complexity during peer presentations") as conversation', () => {
    const bank = DEFAULT_GOAL_TEMPLATES.find(t => t.bankId === 'bank-0295')!;
    expect(goalIntelligibilitySettings({ name: bank.name, smartGoal: bank.generatedSmartGoal }).task).toBe('conversation');
  });

  it('says "1 of 1 utterance" and names the speech task', () => {
    const [first] = intelligibilitySentences('Ava', goal('80% of utterances in sentences'), [{ understood: 1 }]);
    expect(first).toBe('Across all sessions, 1 of 1 utterance Ava said in sentences was fully understood (100%).');
    const [mixed] = intelligibilitySentences('Ava', goal('80% of utterances'), [{ understood: 1, task: 'sentences' }, { understood: 1, task: 'conversation' }]);
    expect(mixed).toMatch(/said across sentences and conversation were/);
  });
});
