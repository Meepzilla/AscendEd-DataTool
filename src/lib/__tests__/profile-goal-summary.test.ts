import { describe, expect, it } from 'vitest';
import { goal, session } from './helpers';
import { profileGoalFilter, profileGoalSummary } from '../profile-goal-summary';
import { neighbourStudents, profileSwitchList } from '../profile-students';
import type { Goal, SessionData, Student } from '../types';

const lang = (overrides: Partial<Goal> = {}) =>
  goal({ id: 'g1', type: 'LANGUAGE_EXPRESSION', sessionTargetValue: 80, masterySessions: 3, ...overrides });

const scored = (date: string, correct: number, total = 10, g: Goal = lang()): SessionData =>
  session({ date, goals: [{ goalId: g.id, goalName: g.name, goalType: g.type, data: { correct, incorrect: total - correct } }] });

describe('profileGoalSummary', () => {
  it('reads the trend oldest to newest whatever order the sessions are kept in', () => {
    // The app keeps sessions newest first.
    const sessions = [scored('2026-10-20', 9), scored('2026-10-10', 7), scored('2026-10-01', 5)];
    const s = profileGoalSummary(lang(), sessions);
    expect(s.trend).toEqual([50, 70, 90]);
    expect(s.latest).toBe(90);
    expect(s.latestDate).toBe('2026-10-20');
    expect(s.sessions).toBe(3);
    expect(s.latestMet).toBe(true);
  });

  it('counts the run at target toward mastery', () => {
    const s = profileGoalSummary(lang(), [scored('2026-10-01', 5), scored('2026-10-10', 8), scored('2026-10-20', 9)]);
    expect(s.mastered).toBe(false);
    expect(s.masteryText).toBe('2 of 3 in a row at target');
  });

  it('marks mastery once the target is met in enough sessions in a row', () => {
    const s = profileGoalSummary(lang(), [scored('2026-10-01', 8), scored('2026-10-10', 9), scored('2026-10-20', 8)]);
    expect(s.mastered).toBe(true);
    expect(s.masteryText).toBe('Mastery met: 3 in a row');
    expect(profileGoalFilter(lang(), s)).toBe('mastered');
    expect(profileGoalFilter(lang({ isArchived: true }), s)).toBe('archived');
  });

  it('says when the latest session is below target', () => {
    const s = profileGoalSummary(lang(), [scored('2026-10-01', 9), scored('2026-10-10', 5)]);
    expect(s.latestMet).toBe(false);
    expect(s.masteryText).toBe('Not at target yet (mastery: 3 in a row)');
    expect(profileGoalFilter(lang(), s)).toBe('active');
  });

  it('handles a goal without data or without a target', () => {
    expect(profileGoalSummary(lang(), []).masteryText).toBe('No data yet');
    expect(profileGoalSummary(lang(), []).latest).toBeNull();
    const noTarget = lang({ sessionTargetValue: undefined });
    const s = profileGoalSummary(noTarget, [scored('2026-10-01', 5, 10, noTarget)]);
    expect(s.masteryText).toBe('No target set');
    expect(s.latestMet).toBeNull();
    expect(s.mastered).toBe(false);
  });

  it('ignores sessions that recorded other goals', () => {
    const other = lang({ id: 'g2' });
    const s = profileGoalSummary(lang(), [scored('2026-10-01', 5, 10, other)]);
    expect(s.sessions).toBe(0);
  });
});

const student = (id: string, name: string, isArchived = false) => ({ id, name, goals: [], isArchived }) as unknown as Student;

describe('profile student switching', () => {
  const list = [student('c', 'Cara'), student('a', 'Ava'), student('z', 'Zed', true), student('b', 'Ben')];

  it('lists unarchived students by name, keeping the open one even if archived', () => {
    expect(profileSwitchList(list, 'a').map(s => s.id)).toEqual(['a', 'b', 'c']);
    expect(profileSwitchList(list, 'z').map(s => s.id)).toEqual(['a', 'b', 'c', 'z']);
  });

  it('wraps round for previous and next', () => {
    const sorted = profileSwitchList(list, 'a');
    expect(neighbourStudents(sorted, 'a')).toMatchObject({ previous: { id: 'c' }, next: { id: 'b' } });
    expect(neighbourStudents(sorted, 'c')).toMatchObject({ previous: { id: 'b' }, next: { id: 'a' } });
    expect(neighbourStudents(sorted, 'missing')).toEqual({ previous: null, next: null });
  });
});

describe('profileGoalSummary matches Reports', () => {
  const latency = goal({ id: 'gl', name: 'Respond', type: 'BEHAVIOR_LATENCY', sessionTargetValue: 5, masterySessions: 3 });
  const lat = (date: string, latencies: (number | null)[]) =>
    session({ date, goals: [{ goalId: 'gl', goalName: 'Respond', goalType: 'BEHAVIOR_LATENCY', data: { latencies } }] });

  it('breaks the streak at a latency session with no response', () => {
    // Newest first, as kept.
    const s = profileGoalSummary(latency, [lat('2026-10-04', [3]), lat('2026-10-03', [null]), lat('2026-10-02', [4]), lat('2026-10-01', [3])]);
    expect(s.mastered).toBe(false);
    expect(s.trend).toEqual([3, 4, 3]);
    expect(s.sessions).toBe(4);
  });

  it('shows no latest value and no "At target" when the latest latency session had no response', () => {
    const s = profileGoalSummary(latency, [lat('2026-10-04', [null]), lat('2026-10-03', [3]), lat('2026-10-02', [4]), lat('2026-10-01', [3])]);
    expect(s.latest).toBeNull();
    expect(s.latestUnscored).toBe(true);
    expect(s.latestMet).toBe(false);
    expect(s.mastered).toBe(false);
  });

  it('keeps same-day untimed sessions in saved order (the last saved is the latest)', () => {
    const first = { ...scored('2026-10-05', 5), time: '', endTime: '' };
    const second = { ...scored('2026-10-05', 9), time: '', endTime: '' };
    // Newest first: the second saved comes first.
    const s = profileGoalSummary(lang(), [second, first]);
    expect(s.trend).toEqual([50, 90]);
    expect(s.latest).toBe(90);
  });

  it('leaves out missed sessions', () => {
    const missed = { ...scored('2026-10-20', 0), missed: { reason: 'student-absent' as const } };
    const s = profileGoalSummary(lang(), [missed, scored('2026-10-10', 9)]);
    expect(s.sessions).toBe(1);
    expect(s.latest).toBe(90);
  });
});
