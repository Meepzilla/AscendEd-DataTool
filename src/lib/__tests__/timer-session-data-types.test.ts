import { describe, expect, it } from 'vitest';
import {
  summarizeAbc, summarizeDuration, summarizeIntervals, summarizeLatency,
  type AbcData, type DurationData, type IntervalData, type LatencyData,
} from '../goal-constants/behavior';

// Imported (and older) duration, latency, interval and ABC sessions can have only the totals, with no per-record list.
// Reports used to read those lists as empty and showed the imported totals as 0. The stored data now has a type in
// which each list is optional, so code that reads a list without checking it is there fails `npm run typecheck`, and
// the summaries no longer accept just any object. The @ts-expect-error lines below are the checks: each one fails the
// typecheck if the line stops being an error (as it was when the data was typed Record<string, any>).

describe('timer-based session data types', () => {
  it('a per-record list may be absent, so it must be checked before it is read', () => {
    const readsListUnchecked = {
      // @ts-expect-error episodeSeconds is absent on an imported session that has only totalSeconds
      duration: (d: DurationData) => d.episodeSeconds.length,
      // @ts-expect-error incidents is absent on an imported session that has only incidentCount
      abc: (d: AbcData) => d.incidents.length,
      // @ts-expect-error intervals is absent on an imported session that has only percentIntervals
      interval: (d: IntervalData) => d.intervals.length,
      // @ts-expect-error latencies is absent on an imported session that has only averageSeconds
      latency: (d: LatencyData) => d.latencies.length,
    };
    // At run time the unchecked reads throw on a totals-only session, which is the bug the types now catch.
    expect(() => readsListUnchecked.duration({ totalSeconds: 90 })).toThrow(TypeError);
  });

  it('the summaries take the typed data, not any object', () => {
    // @ts-expect-error the episodes are a list of seconds, not one number
    summarizeDuration({ episodeSeconds: 90 });
    // @ts-expect-error incidents are a list
    summarizeAbc({ incidents: 3 });
    // @ts-expect-error intervals are a list of true / false / null
    summarizeIntervals({ intervals: 'yes' });
    // @ts-expect-error latencies are a list
    summarizeLatency({ latencies: 4.2 });
  });

  it('totals-only sessions (as imported) are summarized from their totals, not as 0', () => {
    expect(summarizeDuration({ totalSeconds: 90, episodeCount: 2 })).toMatchObject({ totalSeconds: 90, episodeCount: 2 });
    expect(summarizeAbc({ incidentCount: 3 })).toMatchObject({ incidentCount: 3, problemCount: 3 });
    expect(summarizeIntervals({ percentIntervals: 40, scoredCount: 10 })).toMatchObject({ percent: 40, scored: 10, occurred: 4 });
    expect(summarizeLatency({ averageSeconds: 4.5, trialCount: 2 })).toMatchObject({ averageSeconds: 4.5, trialCount: 2 });
  });
});
