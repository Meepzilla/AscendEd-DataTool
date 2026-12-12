import { describe, expect, it } from 'vitest';
import { planSessionImport, type ImportedSession } from '../session-import';
import type { Student } from '../types';

// Two goals with the same name in one imported session are different goals: each keeps its own data.
const imported = (goals: { goalId: string; goalName: string; correct: number }[], sourceSessionId = 'sX'): ImportedSession => ({
  studentId: 'other-device-id', studentName: 'Ava', date: '2026-08-01', time: '09:00', endTime: '09:30', activity: '', notes: '',
  originalGoalHeaders: [], sourceSessionId,
  goals: goals.map(g => ({ goalId: g.goalId, goalName: g.goalName, goalType: 'ARTICULATION', data: { correct: g.correct } })),
}) as ImportedSession;
const student = (goals: { id: string; name: string }[] = []) =>
  ({ id: 'st1', name: 'Ava', userId: 'u', createdAt: '2026-01-01T00:00:00.000Z', goals: goals.map(g => ({ ...g, type: 'ARTICULATION', smartGoal: '' })) }) as unknown as Student;

describe('importing sessions with two goals of the same name', () => {
  it('adds a goal for each, instead of filing both under the first', () => {
    const plan = planSessionImport([student()], [], [imported([{ goalId: 'gA', goalName: 'Articulation', correct: 5 }, { goalId: 'gB', goalName: 'Articulation', correct: 1 }])], 'u');
    expect(plan.students[0].goals.map(g => g.id)).toEqual(['gA', 'gB']);
    expect(plan.sessions[0].goals.map(g => g.goalId)).toEqual(['gA', 'gB']);
    expect(plan.addedGoalCount).toBe(2);
  });

  it('matches each to a different goal the student already has', () => {
    const plan = planSessionImport([student([{ id: 'd1', name: 'Articulation' }, { id: 'd2', name: 'Articulation' }])], [],
      [imported([{ goalId: 'gA', goalName: 'Articulation', correct: 5 }, { goalId: 'gB', goalName: 'Articulation', correct: 1 }])], 'u');
    expect(plan.sessions[0].goals.map(g => g.goalId)).toEqual(['d1', 'd2']);
    expect(plan.addedGoalCount).toBe(0);
  });

  it('adds a goal when the only same-named goal is already used, and reuses both in a later session', () => {
    const plan = planSessionImport([student([{ id: 'd1', name: 'Articulation' }])], [], [
      imported([{ goalId: 'gA', goalName: 'Articulation', correct: 5 }, { goalId: 'gB', goalName: 'Articulation', correct: 1 }], 's1'),
      { ...imported([{ goalId: 'gA', goalName: 'Articulation', correct: 2 }, { goalId: 'gB', goalName: 'Articulation', correct: 3 }], 's2'), date: '2026-08-02' },
    ], 'u');
    const ids = plan.students[0].goals.map(g => g.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const s of plan.sessions) expect(new Set(s.goals.map(g => g.goalId)).size).toBe(2);
    expect(plan.addedGoalCount).toBe(1);
  });

  it('a goal matched by id is not taken by an earlier goal with its name', () => {
    const plan = planSessionImport([student([{ id: 'd1', name: 'Articulation' }])], [],
      [imported([{ goalId: 'other', goalName: 'Articulation', correct: 5 }, { goalId: 'd1', goalName: 'Articulation', correct: 1 }])], 'u');
    expect(plan.sessions[0].goals.map(g => g.goalId)[1]).toBe('d1');
    expect(plan.sessions[0].goals[0].goalId).not.toBe('d1');
  });

  // Two same-name goals each recorded in a different session: one goal's data used to be filed under the other,
  // because the name fallback (or the pending-goal lookup) picked a goal the file gives a different Goal ID.
  const acrossSessions = () => [
    { ...imported([{ goalId: 'gB', goalName: 'Articulation', correct: 1 }], 's1'), date: '2026-08-01' },
    { ...imported([{ goalId: 'gA', goalName: 'Articulation', correct: 5 }], 's2'), date: '2026-08-02' },
    { ...imported([{ goalId: 'gA', goalName: 'Articulation', correct: 6 }, { goalId: 'gB', goalName: 'Articulation', correct: 2 }], 's3'), date: '2026-08-03' },
  ];
  const goalOf = (plan: ReturnType<typeof planSessionImport>, date: string, correct: number) =>
    plan.sessions.find(s => s.date === date)?.goals.find(g => g.data?.correct === correct)?.goalId;

  it('keeps two same-name goals apart when each is in a different session', () => {
    const plan = planSessionImport([student()], [], acrossSessions(), 'u');
    expect(plan.students[0].goals.map(g => g.id).sort()).toEqual(['gA', 'gB']);
    expect(plan.addedGoalCount).toBe(2);
    expect(goalOf(plan, '2026-08-01', 1)).toBe('gB');
    expect(goalOf(plan, '2026-08-02', 5)).toBe('gA');
    expect(goalOf(plan, '2026-08-03', 6)).toBe('gA');
    expect(goalOf(plan, '2026-08-03', 2)).toBe('gB');
  });

  it('keeps them apart when the first session is skipped as already here', () => {
    const first = planSessionImport([student()], [], [acrossSessions()[0]], 'u');
    // The goal was deleted since, so the skipped session's goal waits as a pending goal.
    const plan = planSessionImport([student()], first.sessions, acrossSessions(), 'u');
    expect(plan.duplicateCount).toBe(1);
    expect(goalOf(plan, '2026-08-02', 5)).toBe('gA');
    expect(goalOf(plan, '2026-08-03', 6)).toBe('gA');
    expect(goalOf(plan, '2026-08-03', 2)).toBe('gB');
    expect(plan.students[0].goals.map(g => g.id).sort()).toEqual(['gA', 'gB']);
  });

  it('still matches a device goal by name when the file\'s Goal ID is not on this device', () => {
    const plan = planSessionImport([student([{ id: 'd1', name: 'Articulation' }])], [],
      [imported([{ goalId: 'gA', goalName: 'Articulation', correct: 5 }], 's1'),
        { ...imported([{ goalId: 'gA', goalName: 'Articulation', correct: 2 }], 's2'), date: '2026-08-02' }], 'u');
    expect(plan.addedGoalCount).toBe(0);
    expect(plan.sessions.map(s => s.goals[0].goalId)).toEqual(['d1', 'd1']);
  });

  it('a device goal with another file Goal ID is not taken by name', () => {
    const plan = planSessionImport([student([{ id: 'gB', name: 'Articulation' }])], [], acrossSessions(), 'u');
    expect(goalOf(plan, '2026-08-01', 1)).toBe('gB');
    expect(goalOf(plan, '2026-08-02', 5)).not.toBe('gB');
    expect(goalOf(plan, '2026-08-03', 6)).toBe(goalOf(plan, '2026-08-02', 5));
    expect(plan.addedGoalCount).toBe(1);
  });

  it('a file without Goal IDs still files same-name goals by name across sessions', () => {
    const noIds = acrossSessions().map(s => ({ ...s, goals: s.goals.map(g => ({ ...g, goalId: '' })) }));
    const plan = planSessionImport([student()], [], noIds, 'u');
    expect(plan.students[0].goals).toHaveLength(2);
    expect(goalOf(plan, '2026-08-02', 5)).toBe(goalOf(plan, '2026-08-01', 1));
  });

  it('several file Goal IDs with the same name cannot claim the same device goal across sessions (including skipped sessions)', () => {
    // Device has one goal "Articulation" (id d1); file has two distinct Goal IDs (gA, gB) in separate sessions.
    const twoSessions = [
      { ...imported([{ goalId: 'gA', goalName: 'Articulation', correct: 5 }], 's1'), date: '2026-08-01' },
      { ...imported([{ goalId: 'gB', goalName: 'Articulation', correct: 1 }], 's2'), date: '2026-08-02' },
    ];
    const plan = planSessionImport([student([{ id: 'd1', name: 'Articulation' }])], [], twoSessions, 'u');
    expect(goalOf(plan, '2026-08-01', 5)).toBe('d1');
    expect(goalOf(plan, '2026-08-02', 1)).not.toBe('d1');
    expect(plan.addedGoalCount).toBe(1);
    expect(plan.students[0].goals).toHaveLength(2);

    // Same when the first session is already on the device (skipped as duplicate): gA still claims d1 so gB doesn't take it.
    const first = planSessionImport([student([{ id: 'd1', name: 'Articulation' }])], [], [twoSessions[0]], 'u');
    const second = planSessionImport(first.students, first.sessions, twoSessions, 'u');
    expect(second.duplicateCount).toBe(1);
    expect(second.newCount).toBe(1);
    expect(goalOf(second, '2026-08-02', 1)).not.toBe('d1');
    expect(second.addedGoalCount).toBe(1);

    // With two device goals (d1, d2), gA keeps d1 and gB keeps d2 consistently across sessions.
    const fourSessions = [
      ...twoSessions,
      { ...imported([{ goalId: 'gB', goalName: 'Articulation', correct: 2 }], 's3'), date: '2026-08-03' },
      { ...imported([{ goalId: 'gA', goalName: 'Articulation', correct: 6 }], 's4'), date: '2026-08-04' },
    ];
    const paired = planSessionImport(
      [student([{ id: 'd1', name: 'Articulation' }, { id: 'd2', name: 'Articulation' }])],
      [],
      fourSessions,
      'u',
    );
    expect(paired.addedGoalCount).toBe(0);
    expect(goalOf(paired, '2026-08-01', 5)).toBe('d1');
    expect(goalOf(paired, '2026-08-02', 1)).toBe('d2');
    expect(goalOf(paired, '2026-08-03', 2)).toBe('d2');
    expect(goalOf(paired, '2026-08-04', 6)).toBe('d1');
  });
});
