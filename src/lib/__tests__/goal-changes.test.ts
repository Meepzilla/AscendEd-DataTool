import { describe, expect, it } from 'vitest';
import { assignedGoalChanges, duplicateGoal, goalTemplateChanges, goalsWithAdded, goalsWithDuplicate, goalsWithUpdated, goalsWithout, withStudentGoals } from '../goal-changes';
import type { Goal, GoalTemplate, Student } from '../types';
import { goal as goalBuilder } from './helpers';

const assigned = (overrides: Partial<Goal> = {}): Goal =>
  goalBuilder({
    name: 'Say hello',
    smartGoal: 'By May, the student will greet a peer.',
    sessionTargetValue: 80,
    targetDate: '2026-05-15',
    baseline: 40,
    baselineDate: '2026-09-01',
    masterySessions: 3,
    dataCaptureType: 'SEQUENCED_TRIALS',
    ...overrides,
  });

const template = (overrides: Partial<GoalTemplate> = {}): GoalTemplate =>
  ({
    id: 't1',
    name: 'Greeting',
    type: 'ARTICULATION',
    dataCaptureType: 'SEQUENCED_TRIALS',
    smartGoalPrompt: 'Student will greet a peer.',
    generatedSmartGoal: 'By [date], the student will greet a peer.',
    sessionTargetValue: 80,
    createdAt: new Date('2026-01-01'),
    isDefault: false,
    ...overrides,
  }) as GoalTemplate;

describe('assignedGoalChanges', () => {
  it('lists nothing when nothing changed', () => {
    const original = assigned();
    expect(assignedGoalChanges(original, {
      name: 'Say hello', smartGoal: 'By May, the student will greet a peer.',
      sessionTargetValue: 80, targetDate: '2026-05-15', baseline: 40, baselineDate: '2026-09-01',
      masterySessions: 3, dataCaptureType: 'SEQUENCED_TRIALS',
    })).toEqual([]);
  });

  it('lists numbers, dates and the capture method old to new', () => {
    const changes = assignedGoalChanges(assigned(), {
      sessionTargetValue: 90, targetDate: '2026-06-01', baseline: '', baselineDate: '',
      dataCaptureType: 'BEHAVIOR_FREQUENCY',
    });
    expect(changes).toEqual([
      { label: 'Data capture method', from: 'Sequenced Trials', to: 'Behavior Frequency' },
      { label: 'Session target', from: '80', to: '90' },
      { label: 'Target date', from: 'May 15, 2026', to: 'Jun 1, 2026' },
      { label: 'Baseline', from: '40', to: 'Not set' },
      { label: 'Baseline date', from: 'Sep 1, 2026', to: 'Not set' },
    ]);
  });

  it('lists a changed GAS level description and a blank fill, and ignores untouched levels', () => {
    const original = assigned({ type: 'GOAL_ATTAINMENT_SCALE', gasLevelDescriptions: ['', '', 'Does it sometimes', '', ''], blankFills: ['peers'] });
    const changes = assignedGoalChanges(original, {
      gasLevelDescriptions: ['', '', 'Does it sometimes', '', 'Does it every time'],
      blankFills: ['teachers'],
    });
    expect(changes).toEqual([
      { label: 'Level +2 description', from: '(blank)', to: 'Does it every time' },
      { label: 'Blank 1 fill', from: 'peers', to: 'teachers' },
    ]);
  });

  it('counts task steps and flags a rewording with the same count', () => {
    const original = assigned({ taskSteps: ['Turn on water', 'Wet hands'] });
    expect(assignedGoalChanges(original, { taskSteps: 'Turn on water\nWet hands\nGet soap' })).toEqual([
      { label: 'Task steps', from: '2 steps', to: '3 steps' },
    ]);
    expect(assignedGoalChanges(original, { taskSteps: 'Turn on tap\nWet hands' })).toEqual([
      { label: 'Task steps', from: '2 steps (reworded)', to: '2 steps (reworded)' },
    ]);
  });

  it('lists archive and direction changes', () => {
    const changes = assignedGoalChanges(assigned({ isArchived: false }), { isArchived: true, targetDirection: 'decrease' });
    expect(changes).toEqual([
      { label: 'Goal direction', from: 'Default for this goal type', to: 'Decrease (target is a maximum)' },
      { label: 'Archived', from: 'No', to: 'Yes' },
    ]);
  });
});

describe('goalTemplateChanges', () => {
  it('lists nothing when nothing changed', () => {
    const original = template();
    expect(goalTemplateChanges(original, {
      name: 'Greeting', type: 'ARTICULATION', dataCaptureType: 'SEQUENCED_TRIALS',
      smartGoalPrompt: 'Student will greet a peer.',
      generatedSmartGoal: 'By [date], the student will greet a peer.', sessionTargetValue: 80,
    })).toEqual([]);
  });

  it('lists a renamed template, a new category and a cleared target', () => {
    const changes = goalTemplateChanges(template(), {
      name: 'Greeting a peer', type: 'LANGUAGE', sessionTargetValue: '',
    });
    expect(changes).toEqual([
      { label: 'Template name', from: 'Greeting', to: 'Greeting a peer' },
      { label: 'Clinical goal category', from: 'Articulation', to: 'Language' },
      { label: 'Session target', from: '80', to: 'No target' },
    ]);
  });

  it('lists a changed GAS level description', () => {
    const original = template({ gasLevelDescriptions: ['', '', 'Does it sometimes', '', ''] });
    const changes = goalTemplateChanges(original, {
      gasLevelDescriptions: ['', '', 'Does it sometimes', '', 'Does it every time'],
    });
    expect(changes).toEqual([
      { label: 'Level +2 description', from: '(blank)', to: 'Does it every time' },
    ]);
  });
});

describe('withStudentGoals (goal changes worked out at the moment of the write)', () => {
  const AT = '2026-11-09T00:00:00.000Z';
  const ava = (goals: Goal[]): Student => ({ id: 's1', name: 'Ava', userId: 'u', createdAt: '2026-01-01', goals }) as Student;

  // The smallest stand-in for the provider's commit machinery: a stored list that each change
  // is worked out from and written back to, the way studentsRef and commitStudents pair up.
  // Each apply() stands for one goal operation run to completion before the next begins, with
  // no re-render in between — the sequence that used to lose the first change, because the
  // operations built their goals lists from the snapshot taken before the first one landed.
  const storedList = (initial: Student[]) => {
    let stored = initial;
    return {
      apply: (studentId: string, change: (goals: Goal[]) => Goal[]) => {
        const next = withStudentGoals(stored, studentId, change, AT);
        if (next) stored = next;
        return next !== null;
      },
      goalsOf: (studentId: string) => stored.find(s => s.id === studentId)?.goals ?? [],
    };
  };

  it('keeps two assigns run back to back', () => {
    const store = storedList([ava([])]);
    expect(store.apply('s1', goals => goalsWithAdded(goals, goalBuilder({ id: 'g1', name: 'First' })))).toBe(true);
    expect(store.apply('s1', goals => goalsWithAdded(goals, goalBuilder({ id: 'g2', name: 'Second' })))).toBe(true);
    expect(store.goalsOf('s1').map(g => g.id)).toEqual(['g1', 'g2']);
  });

  it('keeps an assign and an update run back to back', () => {
    const store = storedList([ava([goalBuilder({ id: 'g1', name: 'Original', sessionTargetValue: 50 })])]);
    store.apply('s1', goals => goalsWithAdded(goals, goalBuilder({ id: 'g2', name: 'Added' })));
    store.apply('s1', goals => goalsWithUpdated(goals, 'g1', { sessionTargetValue: 90 }));
    const goals = store.goalsOf('s1');
    expect(goals.map(g => g.id)).toEqual(['g1', 'g2']);
    expect(goals[0].sessionTargetValue).toBe(90);
  });

  it('keeps a remove and an assign run back to back', () => {
    const store = storedList([ava([goalBuilder({ id: 'g1', name: 'Keep' }), goalBuilder({ id: 'g2', name: 'Drop' })])]);
    store.apply('s1', goals => goalsWithout(goals, 'g2'));
    store.apply('s1', goals => goalsWithAdded(goals, goalBuilder({ id: 'g3', name: 'Added' })));
    expect(store.goalsOf('s1').map(g => g.id)).toEqual(['g1', 'g3']);
  });

  it('marks the record updated, and reports a student who is not there without changing anything', () => {
    const store = storedList([ava([])]);
    expect(store.apply('nobody', goals => goalsWithAdded(goals, goalBuilder()))).toBe(false);
    expect(store.goalsOf('s1')).toEqual([]);
    expect(withStudentGoals([ava([])], 's1', goals => goals, AT)?.[0].updatedAt).toBe(AT);
  });
});

describe('custom goal type swaps', () => {
  it('lists swapping one custom type for another as a data capture change', async () => {
    const { assignedGoalChanges } = await import('../goal-changes');
    const { defaultCustomGoalType } = await import('../goal-types/custom');
    const rating = { ...defaultCustomGoalType('ct-rating'), name: 'Peer rating' };
    const hits = { ...defaultCustomGoalType('ct-hits'), name: 'Hits counter', kind: 'counter' as const };
    const goal = { id: 'g1', name: 'Test goal', type: 'CUSTOM', customType: rating, smartGoal: 'Test Student Ada will …' } as Goal;
    const changes = assignedGoalChanges(goal, { dataCaptureType: 'CUSTOM', customType: hits });
    expect(changes).toEqual([expect.objectContaining({ label: 'Data capture method', from: expect.stringContaining('Peer rating'), to: expect.stringContaining('Hits counter') })]);
    expect(assignedGoalChanges(goal, { dataCaptureType: 'CUSTOM', customType: rating })).toEqual([]);
  });
});

describe('counting emerging forms', () => {
  it('is listed in the summary of changes, and copied from a template', async () => {
    const { assignedGoalChanges } = await import('../goal-changes');
    const { goalFromTemplate } = await import('../goal-templates');
    const goal = { id: 'g1', name: 'Uses functions', type: 'COMMUNICATION_FUNCTIONS', smartGoal: 'Test Student Ada will …' } as Goal;
    expect(assignedGoalChanges(goal, { commCountsEmerging: true })).toEqual([{ label: 'Count emerging forms toward the goal', from: 'No', to: 'Yes' }]);
    expect(assignedGoalChanges(goal, { commCountsEmerging: false })).toEqual([]);
    const template = { id: 't1', name: 'Any means', type: 'COMMUNICATION_FUNCTIONS', smartGoalPrompt: 'p', generatedSmartGoal: 'g', createdAt: new Date(0), isDefault: false, userId: 'u', commCountsEmerging: true } as GoalTemplate;
    expect(goalFromTemplate(template).commCountsEmerging).toBe(true);
  });
});

describe('duplicating a goal', () => {
  const source = assigned({
    id: 'g1', name: 'Say hello', isArchived: true, taskSteps: ['Wave', 'Say hi'], plan: { routine: 'Arrival', modes: ['aac'] },
  });

  it('keeps every setting with a new id and a "(copy)" name, active, and deep-copied', () => {
    const copy = duplicateGoal(source, [source], 'g2');
    expect(copy).toMatchObject({ id: 'g2', name: 'Say hello (copy)', sessionTargetValue: 80, targetDate: '2026-05-15', baseline: 40, taskSteps: ['Wave', 'Say hi'] });
    expect(copy.isArchived).toBeUndefined();
    expect(copy.plan).toEqual(source.plan);
    copy.taskSteps!.push('Smile');
    (copy.plan!.modes as string[]).push('sign');
    expect(source.taskSteps).toEqual(['Wave', 'Say hi']);
    expect(source.plan!.modes).toEqual(['aac']);
  });

  it('numbers further copies, also when copying a copy', () => {
    const first = duplicateGoal(source, [source], 'g2');
    const second = duplicateGoal(source, [source, first], 'g3');
    expect(second.name).toBe('Say hello (copy 2)');
    expect(duplicateGoal(first, [source, first, second], 'g4').name).toBe('Say hello (copy 3)');
  });

  it('places the copy right after its original', () => {
    const a = assigned({ id: 'a' }), b = assigned({ id: 'b' }), c = assigned({ id: 'c' });
    const copy = assigned({ id: 'b2' });
    expect(goalsWithDuplicate([a, b, c], 'b', copy).map(g => g.id)).toEqual(['a', 'b', 'b2', 'c']);
    expect(goalsWithDuplicate([a, c], 'b', copy).map(g => g.id)).toEqual(['a', 'c', 'b2']);
  });
});
