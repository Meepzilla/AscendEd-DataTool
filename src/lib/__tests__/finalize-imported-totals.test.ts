import { describe, expect, it } from 'vitest';
import { finalizeBehaviorData } from '@/lib/goal-constants';
import { getGoalTypeDef } from '@/lib/goal-types';
import type { Goal } from '@/lib/types';

// Saving a session (Data Entry, Edit Session) stops running timers and recounts the stored totals from the tool's
// records. Data without those records (a session imported from a CSV, which has only the totals) was recounted from
// nothing, so an unrelated edit saved 600 minutes as 0. It is now left as it is; data with the records still is
// recounted.

const customGoal = (kind: string): Goal => ({
  id: 'g', name: 'Goal', type: 'CUSTOM', smartGoal: 'Student will do it.',
  customType: { id: `ct-${kind}`, name: kind, kind, version: 1 },
} as unknown as Goal);
const builtIn = (type: string): Goal => ({ id: 'g', name: 'Goal', type, smartGoal: 'Student will do it.' } as unknown as Goal);

describe('finalizing data without the timer records', () => {
  it('keeps a custom timer goal\'s imported total', () => {
    const data = { totalSeconds: 600, recorded: true };
    expect(getGoalTypeDef(customGoal('timer')).finalizeData(data)).toEqual(data);
  });

  it('keeps a custom latency goal\'s imported average', () => {
    const data = { averageSeconds: 4.5, trialCount: 3, recorded: true };
    expect(getGoalTypeDef(customGoal('latency')).finalizeData(data)).toEqual(data);
  });

  it('keeps the built-in behavior tools\' imported totals', () => {
    for (const [type, data] of [
      ['BEHAVIOR_DURATION', { totalSeconds: 600, episodeCount: 2 }],
      ['COMMUNICATION_DURATION', { totalSeconds: 300 }],
      ['BEHAVIOR_LATENCY', { averageSeconds: 4.5, trialCount: 3 }],
      ['BEHAVIOR_ABC', { incidentCount: 4 }],
      ['BEHAVIOR_INTERVAL', { percentIntervals: 60, scoredCount: 10 }],
    ] as const) {
      expect(getGoalTypeDef(builtIn(type)).finalizeData({ ...data }), type).toEqual(data);
      expect(finalizeBehaviorData(type, { ...data }), type).toEqual(data);
    }
  });

  it('still recounts data with the records, and stops a running timer', () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    const timer = getGoalTypeDef(customGoal('timer')).finalizeData({ episodeSeconds: [60, 30], totalSeconds: 0 }, now);
    expect(timer.totalSeconds).toBe(90);
    const running = finalizeBehaviorData('BEHAVIOR_DURATION', { totalSeconds: 600, runningSince: now - 20_000 }, now);
    expect(running).toMatchObject({ totalSeconds: 20, runningSince: null, episodeSeconds: [20] });
    expect(finalizeBehaviorData('BEHAVIOR_LATENCY', { latencies: [2, 4], averageSeconds: null }).averageSeconds).toBe(3);
  });
});

describe('Reports reading imported built-in duration, latency, and ABC totals', () => {
  it('measures imported duration, communication duration, latency, response time, and ABC totals when individual records are absent', async () => {
    const { goalMeasure } = await import('@/lib/goal-measures');
    const { buildNarrative } = await import('@/lib/report-narrative');
    const { collectRecordedGoalSessions } = await import('@/lib/report-chart-views');

    expect(goalMeasure(builtIn('BEHAVIOR_DURATION'), { totalSeconds: 600, episodeCount: 2 })).toBe(10);
    expect(goalMeasure(builtIn('COMMUNICATION_DURATION'), { totalSeconds: 300 })).toBe(5);
    expect(goalMeasure(builtIn('BEHAVIOR_LATENCY'), { averageSeconds: 4.5, trialCount: 3 })).toBe(4.5);
    expect(goalMeasure(builtIn('RESPONSE_TIME'), { averageSeconds: 3.2, trialCount: 4 })).toBe(3.2);
    expect(goalMeasure(builtIn('BEHAVIOR_ABC'), { incidentCount: 4 })).toBe(4);
    expect(goalMeasure(builtIn('BEHAVIOR_INTERVAL'), { percentIntervals: 60, scoredCount: 10 })).toBe(60);
    expect(goalMeasure(builtIn('BEHAVIOR_INTERVAL'), { percentIntervals: 0, scoredCount: 10 })).toBe(0);
    expect(goalMeasure(builtIn('BEHAVIOR_LATENCY'), { averageSeconds: 0, trialCount: 3 })).toBe(0);
    expect(goalMeasure(customGoal('latency'), { averageSeconds: 6.5, trialCount: 2 })).toBe(6.5);

    // An explicit empty records array (e.g. episodes/incidents deleted in Data Entry) still measures 0/null, not stale totals.
    expect(goalMeasure(builtIn('BEHAVIOR_DURATION'), { episodeSeconds: [], totalSeconds: 600 })).toBeNull();
    expect(goalMeasure(builtIn('BEHAVIOR_LATENCY'), { latencies: [], averageSeconds: 4.5 })).toBeNull();
    expect(goalMeasure(builtIn('BEHAVIOR_ABC'), { incidents: [], incidentCount: 4 })).toBeNull();
    expect(goalMeasure(builtIn('BEHAVIOR_INTERVAL'), { intervals: [], percentIntervals: 60, scoredCount: 10 })).toBeNull();

    // Reports chart series and narrative read the imported totals accurately instead of 0 or "did not respond".
    const durGoal = builtIn('BEHAVIOR_DURATION');
    const latGoal = { ...builtIn('BEHAVIOR_LATENCY'), id: 'g-lat', name: 'Latency' } as Goal;
    const abcGoal = { ...builtIn('BEHAVIOR_ABC'), id: 'g-abc', name: 'ABC' } as Goal;
    const intGoal = { ...builtIn('BEHAVIOR_INTERVAL'), id: 'g-int', name: 'Interval' } as Goal;
    const student = { id: 's1', name: 'Ava', goals: [durGoal, latGoal, abcGoal, intGoal] } as never;
    const sessions = [{
      sessionId: 'sess-1', studentId: 's1', studentName: 'Ava', date: '2026-11-01', time: '09:00', activity: '', notes: '',
      originalGoalHeaders: [durGoal, latGoal, abcGoal, intGoal],
      goals: [
        { goalId: durGoal.id, goalName: durGoal.name, goalType: 'BEHAVIOR_DURATION', data: { totalSeconds: 600, episodeCount: 2 } },
        { goalId: latGoal.id, goalName: latGoal.name, goalType: 'BEHAVIOR_LATENCY', data: { averageSeconds: 4.5, trialCount: 3 } },
        { goalId: abcGoal.id, goalName: abcGoal.name, goalType: 'BEHAVIOR_ABC', data: { incidentCount: 4 } },
        { goalId: intGoal.id, goalName: intGoal.name, goalType: 'BEHAVIOR_INTERVAL', data: { percentIntervals: 60, scoredCount: 10 } },
      ],
    }] as never;
    expect(collectRecordedGoalSessions(durGoal, sessions).map(r => r.value)).toEqual([10]);
    expect(collectRecordedGoalSessions(latGoal, sessions).map(r => r.value)).toEqual([4.5]);
    expect(collectRecordedGoalSessions(abcGoal, sessions).map(r => r.value)).toEqual([4]);
    expect(collectRecordedGoalSessions(intGoal, sessions).map(r => r.value)).toEqual([60]);

    const narrative = buildNarrative({ student, goals: [durGoal, latGoal, abcGoal, intGoal], sessions });
    expect(narrative).toContain('2 episodes were timed');
    expect(narrative).not.toContain('longest 0 min');
    expect(narrative).not.toContain('did not respond in any of the 3 trials');
    expect(narrative).toContain('4 incidents were recorded');
    expect(narrative).toContain('6 of 10 intervals (60%)');

    // Mixed native + imported sessions: do not print an impossible "longest < average" or under-count responded trials.
    const mixedSessions = [
      ...(sessions as unknown as Record<string, unknown>[]),
      {
        sessionId: 'sess-2', studentId: 's1', studentName: 'Ava', date: '2026-11-02', time: '09:00', activity: '', notes: '',
        originalGoalHeaders: [durGoal, latGoal],
        goals: [
          { goalId: durGoal.id, goalName: durGoal.name, goalType: 'BEHAVIOR_DURATION', data: { episodeSeconds: [30], totalSeconds: 30, episodeCount: 1 } },
          { goalId: latGoal.id, goalName: latGoal.name, goalType: 'BEHAVIOR_LATENCY', data: { latencies: [3, 5], averageSeconds: 4, trialCount: 2 } },
        ],
      },
    ] as never;
    const mixedNarrative = buildNarrative({ student, goals: [durGoal, latGoal], sessions: mixedSessions });
    expect(mixedNarrative).toContain('3 episodes were timed, averaging 3.5 min each.');
    expect(mixedNarrative).not.toContain('longest 0.5 min');
    expect(mixedNarrative).toContain('responded in 5 of 5 trials.');
  });
});
