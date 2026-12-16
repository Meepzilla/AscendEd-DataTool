import { describe, expect, it } from 'vitest';
import {
  CORE_COMM_MODES, addCommTrial, cleanBarriers, cleanModeLegend, commTrials, commTrialsResultText, modeLabel,
  removeCommTrial, studentModes, summarizeCommTrials, supportRank, type CommTrial,
} from '../communication-trials';
import { getGoalTypeDef } from '../goal-types';
import { GOAL_TYPES, GOAL_TYPES_WITHOUT_PROMPT_COUNTERS } from '../goal-constants';
import { freshStudentState, sessionFromState } from '../data-entry-session';
import { mergeSessions } from '../session-merge';
import { backupFileText, createBackup, parseBackup } from '../backup';
import { formatGoalTarget } from '../helpers';
import type { Goal, SessionData, Student } from '../types';

const goal: Goal = { id: 'g1', name: 'Request help', type: 'COMMUNICATION_TRIALS', smartGoal: 'Requests help in any mode.', sessionTargetValue: 80 };
const row = (outcome: CommTrial['outcome'], support: CommTrial['support'] = 'I', mode = 'aac'): CommTrial => ({ mode, support, outcome, at: null });
const dataOf = (...trials: CommTrial[]) => ({ trials });

describe('Communication Trials goal type', () => {
  it('is a built-in type with no prompt counters (each row has its own support code)', () => {
    expect(GOAL_TYPES.COMMUNICATION_TRIALS).toBe('COMMUNICATION_TRIALS');
    expect(GOAL_TYPES_WITHOUT_PROMPT_COUNTERS).toContain('COMMUNICATION_TRIALS');
    expect(getGoalTypeDef(goal).initialData()).toEqual({ trials: [] });
    expect(getGoalTypeDef(goal).label).toBe('Communication Trials');
    expect(formatGoalTarget(goal, 80)).toBe('80% of scored opportunities');
  });

  it('scores successes over successes plus incorrect, leaving declined and inaccessible out of the denominator', () => {
    const data = dataOf(row('correct'), row('understood'), row('repaired'), row('incorrect'), row('declined'), row('inaccessible'), row('inaccessible'));
    const s = summarizeCommTrials(data);
    expect(s).toMatchObject({ attempts: 7, successes: 3, notYet: 1, declined: 1, inaccessible: 2, scored: 4 });
    expect(s.percent).toBe(75);
    expect(getGoalTypeDef(goal).measure(goal, data)).toBe(75);
    expect(commTrialsResultText(data)).toBe('75% (3/4) · 1 declined · 2 inaccessible · 7 attempts');
  });

  it('never scores declined or inaccessible as a failure: a session of only those has no score, but every row is an attempt', () => {
    const data = dataOf(row('declined'), row('declined'), row('inaccessible'));
    expect(getGoalTypeDef(goal).measure(goal, data)).toBeNull();
    expect(summarizeCommTrials(data).attempts).toBe(3);
    expect(commTrialsResultText(data)).toBe('Not scored · 2 declined · 1 inaccessible · 3 attempts');
  });

  it('has no score with no rows', () => {
    expect(getGoalTypeDef(goal).measure(goal, { trials: [] })).toBeNull();
    expect(commTrialsResultText({ trials: [] })).toBe('No opportunities recorded yet');
  });

  it('finds the least ranked support on a successful row, with R (repair) recorded but not ranked', () => {
    expect(summarizeCommTrials(dataOf(row('correct', 'P'), row('understood', 'G'), row('incorrect', 'I'))).leastSupport).toBe('G');
    expect(summarizeCommTrials(dataOf(row('repaired', 'R'))).leastSupport).toBeNull();
    expect(supportRank('I')).toBe(0);
    expect(supportRank('P')).toBe(4);
    expect(supportRank('R')).toBeNull();
  });

  it('counts every mode as an attempt, refusals included', () => {
    const s = summarizeCommTrials(dataOf(row('declined', 'I', 'gesture'), row('correct', 'I', 'speech'), row('understood', 'V', 'gesture')));
    expect(s.byMode).toEqual([{ mode: 'gesture', count: 2 }, { mode: 'speech', count: 1 }]);
    expect(s.attempts).toBe(3);
  });

  it('skips rows it cannot read, and an edit keeps them instead of dropping them', () => {
    const data = { trials: [row('correct'), { mode: 'aac', support: 'X', outcome: 'correct' }, row('incorrect')] };
    expect(commTrials(data)).toHaveLength(2);
    const added = addCommTrial(data, row('declined'));
    expect(added.trials).toHaveLength(4);
    const removed = removeCommTrial(added, 1); // the second readable row (incorrect)
    expect(removed.trials).toEqual([row('correct'), { mode: 'aac', support: 'X', outcome: 'correct' }, row('declined')]);
    expect(removeCommTrial(data, 9)).toBe(data);
  });
});

describe('student mode legend', () => {
  it('always offers all eight core modes, relabeled where the student has a label', () => {
    const modes = studentModes({ commModes: { labels: { aac: 'Core board' }, extra: [{ id: 'mode-x', label: 'Vocalization' }] } });
    expect(modes.slice(0, 8).map(m => m.id)).toEqual(CORE_COMM_MODES.map(m => m.id));
    expect(modes.find(m => m.id === 'aac')?.label).toBe('Core board');
    expect(modes[8]).toEqual({ id: 'mode-x', label: 'Vocalization', core: false });
    expect(studentModes(undefined)).toHaveLength(8);
  });

  it('cannot hide a core mode: blank labels fall back, and an added mode cannot reuse a core id', () => {
    const modes = studentModes({ commModes: { labels: { speech: '   ' }, extra: [{ id: 'aac', label: 'Hidden?' }, { id: 'mode-y', label: '' }] } });
    expect(modes).toHaveLength(8);
    expect(modes[0].label).toBe('Speech');
    expect(modes.find(m => m.id === 'aac')?.label).toBe('AAC');
  });

  it('saves only what differs from the core labels, and nothing when nothing is customized', () => {
    expect(cleanModeLegend({ speech: 'Speech', aac: '' }, [])).toBeUndefined();
    expect(cleanModeLegend({ aac: ' Device ' }, [{ id: 'mode-1', label: ' Sign approximations ' }, { id: 'mode-2', label: ' ' }]))
      .toEqual({ labels: { aac: 'Device' }, extra: [{ id: 'mode-1', label: 'Sign approximations' }] });
  });

  it('labels a removed added mode as a mode rather than showing its id', () => {
    expect(modeLabel(studentModes(undefined), 'mode-gone')).toBe('Removed mode');
    expect(modeLabel(studentModes(undefined), 'eye-gaze')).toBe('Eye gaze');
  });
});

describe('access barriers', () => {
  const student: Student = { id: 's1', name: 'A.B.', goals: [goal], createdAt: '2026-09-01T00:00:00.000Z', userId: 'u' };

  it('keeps only known barriers, in list order, without repeats', () => {
    expect(cleanBarriers(['fatigue', 'motor-access', 'fatigue', 'nonsense'])).toEqual(['motor-access', 'fatigue']);
    expect(cleanBarriers('fatigue')).toEqual([]);
  });

  it('are saved on the session, never inside a goal\'s data', () => {
    const state = { ...freshStudentState(student), accessBarriers: ['fatigue' as const] };
    state.goalData.g1 = dataOf(row('correct'), row('incorrect'));
    const session = sessionFromState(state, { date: new Date('2026-12-01T10:00:00'), time: '10:00', endTime: '10:30' });
    expect(session.accessBarriers).toEqual(['fatigue']);
    expect(JSON.stringify(session.goals)).not.toContain('fatigue');
    expect(sessionFromState(freshStudentState(student), { date: new Date(), time: '', endTime: '' })).not.toHaveProperty('accessBarriers');
  });

  it('never change a score, even if one ended up in goal data', () => {
    const data = dataOf(row('correct'), row('incorrect'), row('inaccessible'));
    const withBarrier = { ...data, accessBarriers: ['motor-access', 'fatigue'] };
    expect(getGoalTypeDef(goal).measure(goal, withBarrier)).toBe(getGoalTypeDef(goal).measure(goal, data));
  });

  it('are combined when sessions are merged, and the trial rows are joined', () => {
    const base = { studentId: 's1', studentName: 'A.B.', date: '2026-12-01T10:00:00.000Z', activity: '', notes: '', originalGoalHeaders: [goal] };
    const a: SessionData = { ...base, sessionId: 'a', time: '10:00', endTime: '10:10', accessBarriers: ['fatigue'],
      goals: [{ goalId: 'g1', goalName: goal.name, goalType: goal.type, data: dataOf({ ...row('correct'), at: '2026-12-01T10:01:00Z' }) }] };
    const b: SessionData = { ...base, sessionId: 'b', time: '10:10', endTime: '10:20', accessBarriers: ['motor-access', 'fatigue'],
      goals: [{ goalId: 'g1', goalName: goal.name, goalType: goal.type, data: dataOf({ ...row('declined'), at: '2026-12-01T10:12:00Z' }) }] };
    const merged = mergeSessions([a, b]);
    expect(merged.accessBarriers).toEqual(['motor-access', 'fatigue']);
    expect(summarizeCommTrials(merged.goals[0].data)).toMatchObject({ attempts: 2, successes: 1, declined: 1 });
  });
});

describe('backups', () => {
  it('keep the mode legend, the barriers and the trial rows', async () => {
    const student: Student = {
      id: 's1', name: 'A.B.', goals: [goal], createdAt: '2026-09-01T00:00:00.000Z', userId: 'u',
      commModes: { labels: { aac: 'Core board' }, extra: [{ id: 'mode-1', label: 'Vocalization' }] },
    };
    const session: SessionData = {
      sessionId: 'x', studentId: 's1', studentName: 'A.B.', date: '2026-12-01T10:00:00.000Z', time: '10:00', activity: '', notes: '',
      originalGoalHeaders: [goal], accessBarriers: ['device-location'],
      goals: [{ goalId: 'g1', goalName: goal.name, goalType: goal.type, data: dataOf(row('understood', 'V', 'mode-1')) }],
    };
    const parsed = parseBackup(await backupFileText(createBackup({ students: [student], goalTemplates: [], sessions: [session] })));
    expect(parsed.strippedUnknownFields).toBe(false);
    expect(parsed.data.students[0].commModes).toEqual(student.commModes);
    expect(parsed.data.sessions[0].accessBarriers).toEqual(['device-location']);
    expect(parsed.data.sessions[0].goals[0].data).toEqual(dataOf(row('understood', 'V', 'mode-1')));
  });
});
