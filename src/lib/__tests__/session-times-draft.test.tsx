// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSessionTimes } from '@/hooks/use-session-times';

// Data Entry's date after unsaved entries are restored from an earlier day: those entries keep their date, and
// the sessions recorded after they are saved are today's, unless the teacher picked the past date.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Times = ReturnType<typeof useSessionTimes>;
let root: Root;
let latest: Times;
let container: HTMLDivElement;

function Probe(props: Parameters<typeof useSessionTimes>[0]) {
  latest = useSessionTimes(props);
  return null;
}
const render = (props: Parameters<typeof useSessionTimes>[0]) => act(() => { root.render(<Probe {...props} />); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T08:54:00')); // Friday morning
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

const yesterday = new Date('2026-12-10T15:00:00').toISOString();
const day = (d: Date | undefined) => d?.toDateString();

describe('Data Entry date after a draft from an earlier day', () => {
  it('keeps the restored entries on their day, then records the next session today', () => {
    const initial = { date: yesterday, time: '15:00', endTime: '15:30', dateChosen: false };
    render({ initial, anyUnsaved: true, statesBuilt: true });
    expect(day(latest.sessionDate)).toBe('Thu Dec 10 2026');
    expect(latest.sessionTime).toBe('15:00');
    render({ initial, anyUnsaved: false, statesBuilt: true }); // the restored entries were saved
    render({ initial, anyUnsaved: true, statesBuilt: true }); // the next session's first tap
    expect(day(latest.sessionDate)).toBe('Fri Dec 11 2026');
    expect(latest.sessionTime).not.toBe('15:00');
    expect(latest.sessionDateChosen).toBe(false);
  });

  it('a draft from before the choice was recorded behaves the same (not a choice)', () => {
    const initial = { date: yesterday, time: '15:00', endTime: '15:30' };
    render({ initial, anyUnsaved: true, statesBuilt: true });
    render({ initial, anyUnsaved: false, statesBuilt: true });
    render({ initial, anyUnsaved: true, statesBuilt: true });
    expect(day(latest.sessionDate)).toBe('Fri Dec 11 2026');
  });

  it('keeps a past date the teacher picked for the next sessions too', () => {
    const initial = { date: yesterday, time: '15:00', endTime: '15:30', dateChosen: true };
    render({ initial, anyUnsaved: true, statesBuilt: true });
    expect(latest.sessionDateChosen).toBe(true);
    render({ initial, anyUnsaved: false, statesBuilt: true });
    render({ initial, anyUnsaved: true, statesBuilt: true });
    expect(day(latest.sessionDate)).toBe('Thu Dec 10 2026');
  });

  it('records a date picked in the date picker as chosen, and Reset Time to Now clears it', () => {
    render({ anyUnsaved: false, statesBuilt: true });
    expect(latest.sessionDateChosen).toBe(false);
    act(() => latest.chooseSessionDate(new Date('2026-12-09T12:00:00')));
    expect(latest.sessionDateChosen).toBe(true);
    act(() => latest.resetSessionToNow());
    expect(latest.sessionDateChosen).toBe(false);
  });
});
