import { describe, expect, it } from 'vitest';
import { convertsCountsToTrials, countDataAsTrials, countsOverTrialLimit, sessionWithCountsAsTrials } from '@/lib/count-to-trials';
import { goalMeasure } from '@/lib/goal-measures';
import type { Goal, SessionData } from '@/lib/types';

// A count goal (Behavior Frequency, Communication Count) switched to Communication Opportunities: each counted time
// becomes a correct trial, and the count is kept so the goal can be switched back.

const countGoal = { id: 'g1', name: 'Requests', type: 'BEHAVIOR_FREQUENCY', smartGoal: '' } as Goal;
const trialGoal = { ...countGoal, dataCaptureType: 'COMMUNICATION_OPPORTUNITIES' } as Goal;

describe('count to trials', () => {
  it('applies only from a count method to Communication Opportunities', () => {
    expect(convertsCountsToTrials('BEHAVIOR_FREQUENCY', 'COMMUNICATION_OPPORTUNITIES')).toBe(true);
    expect(convertsCountsToTrials('COMMUNICATION_COUNT', 'COMMUNICATION_OPPORTUNITIES')).toBe(true);
    expect(convertsCountsToTrials('BEHAVIOR_FREQUENCY', 'DISCRETE_TRIALS')).toBe(false);
    expect(convertsCountsToTrials('BEHAVIOR_DURATION', 'COMMUNICATION_OPPORTUNITIES')).toBe(false);
  });

  it('makes each counted time a correct trial: 100%, with the count kept for switching back', () => {
    const data = countDataAsTrials({ count: 4, observationMinutes: 30, notes: 'n', recorded: true });
    expect(data).toMatchObject({ count: 4, observationMinutes: 30, notes: 'n', recorded: true, numberOfTrials: 4 });
    expect(data.trials).toEqual(['correct', 'correct', 'correct', 'correct']);
    expect(goalMeasure(trialGoal, data)).toBe(100);
    expect(goalMeasure(countGoal, data)).toBe(4);
  });

  it('gives a count of 0 no scored trials, and caps a count at the trial limit', () => {
    const zero = countDataAsTrials({ count: 0 });
    expect(zero).toMatchObject({ numberOfTrials: 1, trials: ['untouched'] });
    expect(goalMeasure(trialGoal, zero)).toBeNull();
    expect(countDataAsTrials({ count: 250 }).trials).toHaveLength(100);
  });

  it('leaves data that already has trials alone', () => {
    const data = { count: 2, trials: ['correct', 'incorrect'], numberOfTrials: 2 };
    expect(countDataAsTrials(data)).toBe(data);
  });

  it('converts only the goal in a session, and records the session with the converted goal', () => {
    const session = {
      sessionId: 's', studentId: 'a', originalGoalHeaders: [countGoal, { id: 'other' }],
      goals: [{ goalId: 'g1', data: { count: 2 } }, { goalId: 'other', data: { count: 9 } }],
    } as unknown as SessionData;
    const next = sessionWithCountsAsTrials(session, trialGoal);
    expect(next.goals[0].data.trials).toEqual(['correct', 'correct']);
    expect(next.goals[1].data).toEqual({ count: 9 });
    expect(next.originalGoalHeaders[0]).toBe(trialGoal);
    expect(countsOverTrialLimit([{ ...session, goals: [{ goalId: 'g1', data: { count: 101 } }] } as never], 'g1')).toBe(1);
    const unrelated = { ...session, goals: [{ goalId: 'other', data: {} }] } as unknown as SessionData;
    expect(sessionWithCountsAsTrials(unrelated, trialGoal)).toBe(unrelated);
  });
});
