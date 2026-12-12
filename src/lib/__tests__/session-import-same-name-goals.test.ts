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
});
