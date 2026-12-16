// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AccessBarrierSummary } from '@/components/charts/analysis-charts/CommTrialsViews';
import type { RecordedGoalSession } from '@/lib/report-chart-views';
import { session } from '@/lib/__tests__/helpers';

// Reports: the access barriers noted over the sessions shown, as context above the Communication Trials views.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function render(recorded: RecordedGoalSession[]) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<AccessBarrierSummary recorded={recorded} />));
  return host;
}

const rec = (date: string, accessBarriers?: string[]): RecordedGoalSession => ({
  session: { ...session({ date }), accessBarriers: accessBarriers as never },
  data: { trials: [] }, value: 50, label: date, date: new Date(date),
});

describe('AccessBarrierSummary', () => {
  it('names each barrier with the number of sessions it was noted in', () => {
    const el = render([rec('2026-11-02T09:00:00Z', ['fatigue', 'device-location']), rec('2026-11-09T09:00:00Z', ['fatigue']), rec('2026-11-16T09:00:00Z')]);
    expect(el.textContent).toContain('Access barriers noted in 2 of 3 sessions: Fatigue (2), Device location (1).');
    expect(el.textContent).toContain('they never change a score');
  });

  it('shows nothing when no barrier was noted', () => {
    expect(render([rec('2026-11-02T09:00:00Z')]).textContent).toBe('');
  });
});
