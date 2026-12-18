import { describe, expect, it } from 'vitest';
import {
  convertsCountsToTrials, countDataAsTrials, countsOverTrialLimit, isUnconvertedCount, sessionWithCountsAsTrials, unconvertedCountSessions,
} from '@/lib/count-to-trials';
import { goalMeasure } from '@/lib/goal-measures';
import { summarizeCommTrials } from '@/lib/communication-trials';
import type { Goal, SessionData } from '@/lib/types';

// A count goal (Behavior Frequency, Communication Count) switched to a trial goal (Communication Opportunities or
// Communication Trials): each counted time becomes a correct trial, and the count is kept so the goal can be
// switched back.

const countGoal = { id: 'g1', name: 'Requests', type: 'BEHAVIOR_FREQUENCY', smartGoal: '' } as Goal;
const gridGoal = { ...countGoal, dataCaptureType: 'COMMUNICATION_OPPORTUNITIES' } as Goal;
const commGoal = { ...countGoal, dataCaptureType: 'COMMUNICATION_TRIALS' } as Goal;

describe('which switches convert', () => {
  it('converts from a count method to either trial method, and nothing else', () => {
    expect(convertsCountsToTrials('BEHAVIOR_FREQUENCY', 'COMMUNICATION_OPPORTUNITIES')).toBe(true);
    expect(convertsCountsToTrials('COMMUNICATION_COUNT', 'COMMUNICATION_OPPORTUNITIES')).toBe(true);
    expect(convertsCountsToTrials('BEHAVIOR_FREQUENCY', 'COMMUNICATION_TRIALS')).toBe(true);
    expect(convertsCountsToTrials('COMMUNICATION_COUNT', 'COMMUNICATION_TRIALS')).toBe(true);
    expect(convertsCountsToTrials('BEHAVIOR_FREQUENCY', 'DISCRETE_TRIALS')).toBe(false);
    expect(convertsCountsToTrials('BEHAVIOR_DURATION', 'COMMUNICATION_TRIALS')).toBe(false);
  });

  it('finds counts only on trial goals', () => {
    expect(isUnconvertedCount(countGoal, { count: 3 })).toBe(false);
    expect(isUnconvertedCount(commGoal, { count: 3 })).toBe(true);
    expect(isUnconvertedCount(commGoal, { trials: [] })).toBe(false);
    expect(isUnconvertedCount(gridGoal, { count: 3 })).toBe(true);
  });
});

describe('Communication Opportunities', () => {
  it('makes each counted time a correct trial: 100%, with the count kept for switching back', () => {
    const data = countDataAsTrials({ count: 4, observationMinutes: 30, notes: 'n', recorded: true }, gridGoal);
    expect(data).toMatchObject({ count: 4, observationMinutes: 30, notes: 'n', recorded: true, numberOfTrials: 4 });
    expect(data.trials).toEqual(['correct', 'correct', 'correct', 'correct']);
    expect(goalMeasure(gridGoal, data)).toBe(100);
    expect(goalMeasure(countGoal, data)).toBe(4);
  });

  it('leaves a count of 0 as it is (nothing to convert), and caps a count at the trial limit', () => {
    const zero = { count: 0 };
    expect(countDataAsTrials(zero, gridGoal)).toBe(zero);
    expect(goalMeasure(gridGoal, zero)).toBeNull();
    expect(countDataAsTrials({ count: 250 }, gridGoal).trials).toHaveLength(100);
  });

  it('leaves data that already has trials alone', () => {
    const data = { count: 2, trials: ['correct', 'incorrect'], numberOfTrials: 2 };
    expect(countDataAsTrials(data, gridGoal)).toBe(data);
  });
});

describe('Communication Trials', () => {
  it('makes each counted time a correct row the report counts as a success', () => {
    const data = countDataAsTrials({ count: 3, recorded: true }, commGoal);
    expect(data.count).toBe(3);
    expect(data.trials).toEqual(Array(3).fill({ mode: 'multimodal', support: 'I', outcome: 'correct', at: null }));
    const summary = summarizeCommTrials(data);
    expect(summary).toMatchObject({ attempts: 3, successes: 3, scored: 3, percent: 100 });
    expect(goalMeasure(commGoal, data)).toBe(100);
    expect(goalMeasure(countGoal, data)).toBe(3);
  });

  it('uses the goal\'s counting mode and support criterion, so the rows score as the goal reads them', () => {
    const planned = { ...commGoal, plan: { modes: ['aac'], otherMode: 'attempt', criterion: 'support', criterionSupport: 'G' } } as unknown as Goal;
    const data = countDataAsTrials({ count: 2 }, planned);
    expect(data.trials[0]).toMatchObject({ mode: 'aac', support: 'G', outcome: 'correct' });
    expect(goalMeasure(planned, data)).toBe(100);
  });

  it('records each counted time as a repair under a repair criterion, so the session scores 100% instead of nothing', () => {
    const repair = { ...commGoal, plan: { criterion: 'repair' } } as unknown as Goal;
    const data = countDataAsTrials({ count: 3 }, repair);
    expect(data.trials.every((t: { outcome: string }) => t.outcome === 'repaired')).toBe(true);
    expect(goalMeasure(repair, data)).toBe(100);
  });

  it('converts a session first converted to the Opportunities grid, keeping that grid', () => {
    const grid = countDataAsTrials({ count: 2 }, gridGoal);
    const data = countDataAsTrials(grid, commGoal);
    expect(data.previousTrials).toEqual(['correct', 'correct']);
    expect(summarizeCommTrials(data).successes).toBe(2);
  });

  it('leaves sessions with real rows, and a count of 0 has no score', () => {
    const real = { trials: [{ mode: 'speech', support: 'I', outcome: 'incorrect' }], count: 5 };
    expect(countDataAsTrials(real, commGoal)).toBe(real);
    expect(goalMeasure(commGoal, countDataAsTrials({ count: 0 }, commGoal))).toBeNull();
  });

  // A count of 0 used to convert to no rows, so the session still read as an unconverted count and Edit Goal kept
  // offering to convert it, changing nothing each time.
  it('is not offered again after converting, whatever the counts were', () => {
    const counted = (id: string, count: number) => ({
      sessionId: id, studentId: 'a', originalGoalHeaders: [commGoal], goals: [{ goalId: 'g1', data: { count, recorded: true } }],
    }) as unknown as SessionData;
    const before = [counted('a', 3), counted('b', 0), counted('c', 1)];
    expect(unconvertedCountSessions(before, commGoal)).toBe(2);
    const after = before.map(s => sessionWithCountsAsTrials(s, commGoal));
    expect(unconvertedCountSessions(after, commGoal)).toBe(0);
    expect(after.map(s => sessionWithCountsAsTrials(s, commGoal))).toEqual(after);
    expect(after[0].goals[0].data.countConverted).toBe('COMMUNICATION_TRIALS');
    // Every row removed later in Edit Session: still converted, not offered again.
    const emptied = { ...after[0], goals: [{ ...after[0].goals[0], data: { ...after[0].goals[0].data, trials: [] } }] };
    expect(unconvertedCountSessions([emptied], commGoal)).toBe(0);
  });
});

describe('sessions', () => {
  const session = {
    sessionId: 's', studentId: 'a', originalGoalHeaders: [countGoal, { id: 'other' }],
    goals: [{ goalId: 'g1', data: { count: 2 } }, { goalId: 'other', data: { count: 9 } }],
  } as unknown as SessionData;

  it('converts only the goal in a session, and records the session with the converted goal', () => {
    const next = sessionWithCountsAsTrials(session, gridGoal);
    expect(next.goals[0].data.trials).toEqual(['correct', 'correct']);
    expect(next.goals[1].data).toEqual({ count: 9 });
    expect(next.originalGoalHeaders[0]).toBe(gridGoal);
    const unrelated = { ...session, goals: [{ goalId: 'other', data: {} }] } as unknown as SessionData;
    expect(sessionWithCountsAsTrials(unrelated, gridGoal)).toBe(unrelated);
  });

  it('counts the sessions still holding counts, leaving out missed and converted ones', () => {
    const converted = sessionWithCountsAsTrials(session, commGoal);
    const missed = { ...session, sessionId: 'm', missed: { reason: 'student-absent' } } as SessionData;
    expect(unconvertedCountSessions([session, converted, missed], commGoal)).toBe(1);
    expect(unconvertedCountSessions([session], countGoal)).toBe(0);
    expect(countsOverTrialLimit([{ ...session, goals: [{ goalId: 'g1', data: { count: 101 } }] } as never], commGoal)).toBe(1);
    // Only the sessions converting would change: not missed ones, nor ones already converted.
    const big = { ...session, goals: [{ goalId: 'g1', data: { count: 101 } }] } as unknown as SessionData;
    const bigMissed = { ...big, missed: { reason: 'student-absent' } } as SessionData;
    expect(countsOverTrialLimit([bigMissed, sessionWithCountsAsTrials(big, commGoal)], commGoal)).toBe(0);
    expect(sessionWithCountsAsTrials(bigMissed, commGoal)).toBe(bigMissed);
  });
});

describe('switching between Communication Opportunities and Communication Trials', () => {
  it('converts an edited Opportunities grid as it is now, not from the count it started from', () => {
    const grid = { ...countDataAsTrials({ count: 4 }, gridGoal), trials: ['correct', 'incorrect', 'approximate', 'correct'] };
    const data = countDataAsTrials(grid, commGoal);
    expect(data.trials.map((t: { outcome: string }) => t.outcome)).toEqual(['correct', 'incorrect', 'incorrect', 'correct']);
    expect(goalMeasure(commGoal, data)).toBe(50);
  });

  it('converts Communication Trials rows back onto the grid instead of leaving rows the grid can\'t read', () => {
    const rows = countDataAsTrials({ count: 3 }, commGoal);
    expect(isUnconvertedCount(gridGoal, rows)).toBe(true);
    const grid = countDataAsTrials(rows, gridGoal);
    expect(grid.trials).toEqual(['correct', 'correct', 'correct']);
    expect(grid.previousTrials).toHaveLength(3);
    expect(goalMeasure(gridGoal, grid)).toBe(100);
  });

  it('marks a count of 0 as converted with no scored trials, so its session reads as the trial method', () => {
    const zero = { sessionId: 'z', studentId: 'a', originalGoalHeaders: [countGoal], goals: [{ goalId: 'g1', data: { count: 0, recorded: true } }] } as unknown as SessionData;
    const comm = sessionWithCountsAsTrials(zero, commGoal);
    expect(comm.goals[0].data).toMatchObject({ count: 0, trials: [], countConverted: 'COMMUNICATION_TRIALS' });
    expect(comm.originalGoalHeaders?.[0]).toBe(commGoal);
    expect(goalMeasure(commGoal, comm.goals[0].data)).toBeNull();
    expect(sessionWithCountsAsTrials(comm, commGoal)).toBe(comm);
    expect(sessionWithCountsAsTrials(zero, gridGoal).goals[0].data).toMatchObject({ trials: ['untouched'], countConverted: 'COMMUNICATION_OPPORTUNITIES' });
  });
});
