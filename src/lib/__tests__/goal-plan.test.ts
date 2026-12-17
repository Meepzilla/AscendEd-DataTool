import { describe, expect, it } from 'vitest';
import {
  cleanPlan, criterionMeasure, masteryReached, masteryRuleText, opportunityLine, planChanges, type GoalPlan,
} from '../goal-plan';
import { commTrialsResultText, summarizeCommTrials, type CommTrial } from '../communication-trials';
import { getGoalTypeDef } from '../goal-types';
import { goalMeasure, goalMeasureInfo } from '../goal-measures';
import { formatGoalTarget } from '../helpers';
import { AssignedGoalEditSchema } from '../schemas';
import { backupFileText, createBackup, parseBackup } from '../backup';
import { buildProgressReport } from '../report-narrative';
import { assignedGoalChanges } from '../goal-changes';
import type { Goal, SessionData, Student } from '../types';

const row = (outcome: CommTrial['outcome'], support: CommTrial['support'] = 'I', mode = 'aac'): CommTrial => ({ mode, support, outcome, at: null });
const dataOf = (...trials: CommTrial[]) => ({ trials });
const goalWith = (plan?: GoalPlan, extra: Partial<Goal> = {}): Goal => ({
  id: 'g1', name: 'Request help', type: 'COMMUNICATION_TRIALS', smartGoal: 'Requests help in any mode.', sessionTargetValue: 80, plan, ...extra,
});

// I correct, V understood, M repaired, P incorrect, declined, inaccessible, R correct.
const mixed = dataOf(row('correct', 'I'), row('understood', 'V'), row('repaired', 'M'), row('incorrect', 'P'), row('declined'), row('inaccessible'), row('correct', 'R'));

describe('goal plan storage', () => {
  it('trims text, drops empty fields and stores nothing for an empty plan', () => {
    expect(cleanPlan({ opportunity: '  A peer offers a choice  ', routine: '', modes: [], partner: '   ' })).toEqual({ opportunity: 'A peer offers a choice' });
    expect(cleanPlan({ routine: '', modes: [] })).toBeUndefined();
    expect(cleanPlan(undefined)).toBeUndefined();
    expect(cleanPlan('nonsense')).toBeUndefined();
  });

  it('drops an unreadable field on its own and keeps the rest', () => {
    expect(cleanPlan({ opportunity: 'Snack choice', criterion: 'compliance', window: 99, reviewDate: 'soon', modes: ['aac', 'aac', 3], futureField: 1 }))
      .toEqual({ opportunity: 'Snack choice', modes: ['aac'] });
  });

  it('is cleaned by the Edit Goal form schema', () => {
    const parsed = AssignedGoalEditSchema.parse({ name: 'Request help', smartGoal: 'Requests help in any mode.', plan: { opportunity: ' Centers ', partner: '' } });
    expect(parsed.plan).toEqual({ opportunity: 'Centers' });
  });

  it('round-trips through a backup, with nothing reported stripped', async () => {
    const plan: GoalPlan = {
      opportunity: 'A peer offers two centers', routine: 'Centers', partner: 'Peer', access: 'Device in reach', response: 'Chooses a center',
      modes: ['aac', 'sign'], criterion: 'support', criterionSupport: 'G', window: 5, reviewDate: '2027-03-01',
      baselineNow: 'Leads adult to the item', baselineRoutine: 'Snack', baselineModes: ['gesture'], baselineSupport: 'M',
      collector: 'Paraeducator', collectRoutine: 'Centers', frequency: 'weekly', otherMode: 'attempt',
    };
    const student: Student = { id: 's1', name: 'A.B.', goals: [goalWith(plan)], createdAt: '2026-09-01T00:00:00.000Z', userId: 'u' };
    const parsed = parseBackup(await backupFileText(createBackup({ students: [student], goalTemplates: [], sessions: [] })));
    expect(parsed.strippedUnknownFields).toBe(false);
    expect(parsed.data.students[0].goals[0].plan).toEqual(plan);
  });

  it('a goal saved before plans existed reads exactly as before', () => {
    const goal = goalWith(undefined);
    expect(goalMeasure(goal, mixed)).toBe(80);
    expect(goalMeasureInfo(goal).label).toBe('% of scored opportunities successful');
    expect(formatGoalTarget(goal, 80)).toBe('80% of scored opportunities');
  });
});

describe('typed criterion (Communication Trials)', () => {
  it('percent: successes over scored', () => {
    expect(criterionMeasure(goalWith({ criterion: 'percent' }), mixed)).toBe(80);
  });

  it('frequency and consistency: the number of successes; no rows is no data, a row with no success is 0', () => {
    expect(criterionMeasure(goalWith({ criterion: 'frequency' }), mixed)).toBe(4);
    expect(criterionMeasure(goalWith({ criterion: 'consistency' }), mixed)).toBe(4);
    expect(criterionMeasure(goalWith({ criterion: 'frequency' }), dataOf())).toBeNull();
    expect(criterionMeasure(goalWith({ criterion: 'frequency' }), dataOf(row('declined')))).toBe(0);
    expect(formatGoalTarget(goalWith({ criterion: 'frequency' }), 5)).toBe('5 successful opportunities');
    expect(formatGoalTarget(goalWith({ criterion: 'consistency', window: 5 }, { masterySessions: 4 }), 1)).toBe('1 successful opportunity in 4 of 5 observations');
  });

  it('support: successes at the set support or less over scored; R is not a support level', () => {
    // Scored: 5 (4 successes + 1 incorrect). At V or less: I and V = 2. At M or less: I, V, M = 3.
    expect(criterionMeasure(goalWith({ criterion: 'support', criterionSupport: 'V' }), mixed)).toBe(40);
    expect(criterionMeasure(goalWith({ criterion: 'support', criterionSupport: 'M' }), mixed)).toBe(60);
    expect(formatGoalTarget(goalWith({ criterion: 'support', criterionSupport: 'G' }), 80)).toBe('80% of scored opportunities at G or less support');
  });

  it('repair: a repair in a mode recorded as an attempt only is not scored', () => {
    const goal = goalWith({ criterion: 'repair', modes: ['aac'], otherMode: 'attempt' });
    const data = dataOf(row('repaired', 'M', 'speech'), row('repaired', 'M', 'speech'), row('repaired', 'M', 'speech'), row('incorrect', 'P', 'aac'));
    expect(criterionMeasure(goal, data)).toBe(0);
    expect(criterionMeasure(goal, dataOf(row('repaired', 'M', 'aac'), row('incorrect', 'P', 'aac'), row('repaired', 'M', 'speech')))).toBe(50);
    // When every mode counts, repairs in any mode are scored.
    expect(criterionMeasure(goalWith({ criterion: 'repair' }), data)).toBe(75);
  });

  it('repair: repaired over repaired plus incorrect', () => {
    expect(criterionMeasure(goalWith({ criterion: 'repair' }), mixed)).toBe(50);
    expect(criterionMeasure(goalWith({ criterion: 'repair' }), dataOf(row('correct')))).toBeNull();
  });

  it('declined, inaccessible and access barriers never lower any criterion', () => {
    for (const criterion of ['percent', 'frequency', 'support', 'repair', 'consistency'] as const) {
      const goal = goalWith({ criterion });
      const base = dataOf(row('correct'), row('repaired'), row('incorrect'));
      const withExcluded = { ...dataOf(...base.trials, row('declined'), row('inaccessible'), row('declined')), accessBarriers: ['fatigue'] };
      expect(criterionMeasure(goal, withExcluded)).toBe(criterionMeasure(goal, base));
    }
  });

  it('the registry follows the criterion', () => {
    const goal = goalWith({ criterion: 'frequency' });
    expect(getGoalTypeDef(goal).isPercent(goal)).toBe(false);
    expect(goalMeasureInfo(goal)).toMatchObject({ label: 'Successful opportunities', unit: '' });
    expect(goalMeasure(goal, mixed)).toBe(4);
  });
});

describe('modes that count', () => {
  const data = dataOf(row('correct', 'I', 'aac'), row('incorrect', 'I', 'speech'), row('correct', 'I', 'speech'), row('declined', 'I', 'speech'));

  it('every mode counts by default, even with counting modes picked', () => {
    expect(summarizeCommTrials(data, { countModes: ['aac'], otherMode: 'counts' }).percent).toBeCloseTo(66.67, 1);
    expect(criterionMeasure(goalWith({ modes: ['aac'] }), data)).toBeCloseTo(66.67, 1);
  });

  it('"attempt" records other modes beside the score, never as failures', () => {
    const goal = goalWith({ modes: ['aac'], otherMode: 'attempt' });
    const s = summarizeCommTrials(data, { countModes: ['aac'], otherMode: 'attempt' });
    expect(s).toMatchObject({ attempts: 4, successes: 1, notYet: 0, scored: 1, otherMode: 2, declined: 1 });
    expect(criterionMeasure(goal, data)).toBe(100);
    expect(commTrialsResultText(data, { countModes: ['aac'], otherMode: 'attempt' })).toBe('100% (1/1) · 2 in another mode · 1 declined · 4 attempts');
  });
});

describe('observation window (consistency across observations)', () => {
  it('without a window, mastery is X in a row', () => {
    const goal = goalWith(undefined, { masterySessions: 3 });
    expect(masteryReached(goal, 3, [true, true, false, true, true])).toBe(false);
    expect(masteryReached(goal, 3, [false, true, true, true])).toBe(true);
    expect(masteryRuleText(goal, 3)).toBe('3 in a row');
  });

  it('with a window Y, mastery is X of the last Y', () => {
    const goal = goalWith({ window: 5 }, { masterySessions: 4 });
    expect(masteryReached(goal, 4, [false, true, true, false, true, true])).toBe(true);
    expect(masteryReached(goal, 4, [true, true, true, false, false, true, true])).toBe(false);
    expect(masteryRuleText(goal, 4)).toBe('4 of the last 5');
  });

  it('a window no larger than X falls back to X in a row', () => {
    expect(masteryRuleText(goalWith({ window: 3 }), 3)).toBe('3 in a row');
  });

  it('the progress report marks the goal mastered by the X-of-Y rule', () => {
    const goal = goalWith({ criterion: 'frequency', window: 5 }, { sessionTargetValue: 2, masterySessions: 4 });
    const counts = [3, 0, 2, 2, 4];
    const sessions: SessionData[] = counts.map((n, i) => ({
      sessionId: `s${i}`, studentId: 's1', studentName: 'A.B.', date: `2026-11-0${i + 1}T10:00:00.000Z`, time: '10:00', activity: '', notes: '',
      originalGoalHeaders: [goal],
      goals: [{ goalId: 'g1', goalName: goal.name, goalType: goal.type, data: dataOf(...Array.from({ length: Math.max(1, n) }, () => row(n ? 'correct' : 'incorrect'))) }],
    }));
    const student: Student = { id: 's1', name: 'A.B.', goals: [goal], createdAt: '2026-09-01T00:00:00.000Z', userId: 'u' };
    const [progress] = buildProgressReport({ student, goals: [goal], sessions, history: sessions });
    expect(progress.status).toBe('mastered');
    const inARow = buildProgressReport({ student, goals: [{ ...goal, plan: { criterion: 'frequency' } }], sessions, history: sessions })[0];
    expect(inARow.status).not.toBe('mastered');
  });
});

describe('data sheet and change summary', () => {
  it('shows the opportunity definition with its context', () => {
    expect(opportunityLine(goalWith({ opportunity: 'A peer offers two centers', routine: 'Centers', partner: 'Peer' })))
      .toEqual({ opportunity: 'A peer offers two centers', context: 'Centers · with Peer' });
    expect(opportunityLine(goalWith(undefined))).toEqual({});
  });

  it('lists each changed plan field, old to new', () => {
    expect(planChanges({ routine: 'Snack' }, { routine: 'Centers', criterion: 'repair', modes: ['aac'] })).toEqual([
      { label: 'Routine', from: 'Snack', to: 'Centers' },
      { label: 'Modes that count', from: 'Not set', to: 'AAC' },
      { label: 'Criterion', from: 'Not set', to: 'Successful repair' },
    ]);
    const original = goalWith({ routine: 'Snack' });
    expect(assignedGoalChanges(original, { plan: { routine: 'Snack ' } })).toEqual([]);
    expect(assignedGoalChanges(original, { plan: undefined })).toEqual([{ label: 'Routine', from: 'Snack', to: 'Not set' }]);
  });
});
