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
