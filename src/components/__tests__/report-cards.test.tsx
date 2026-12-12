// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import GoalCharts from '@/components/charts/analysis-charts/GoalCharts';
import { goalVisualScale } from '@/components/charts/analysis-charts/GoalSummaryTable';
import { serviceRows } from '@/components/reports/ProgressReportDocument';
import { buildProgressReport } from '@/lib/report-narrative';
import { periodService } from '@/lib/student-overview';
import type { CustomGoalType, Goal, SessionData, Student } from '@/lib/types';
import { session } from '@/lib/__tests__/helpers';

// Reports: the goal card, the "At a glance" bars and the printed Service Minutes agree with the Progress Report.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!('ResizeObserver' in globalThis)) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});
function render(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(node));
  return container;
}

const student = { id: 'st1', name: 'Ava Smith', goals: [] } as unknown as Student;

describe('Reports card for a custom latency goal', () => {
  const latencyType: CustomGoalType = {
    id: 'ct-lat', version: 1, name: 'Response Time', color: '#3b82f6', kind: 'latency', direction: 'decrease',
    extras: { promptLevel: false, notes: true }, createdAt: '2026-01-01T00:00:00.000Z',
  } as CustomGoalType;
  const latencyGoal: Goal = {
    id: 'g-lat', name: 'Respond quickly', type: 'CUSTOM', dataCaptureType: 'CUSTOM', customTypeId: latencyType.id, customType: latencyType,
    smartGoal: 'Respond within 5 seconds', sessionTargetValue: 5, targetDirection: 'decrease',
  } as Goal;
  const timed = (date: string, latencies: (number | null)[]) =>
    session({ date, goals: [{ goalId: 'g-lat', goalName: 'Respond quickly', goalType: 'CUSTOM', data: { latencies } }] });
  const sessions: SessionData[] = [timed('2026-10-01', [3, 4]), timed('2026-10-08', [2, 3]), timed('2026-10-15', [4, 4]), timed('2026-10-22', [null, null])];

  it('counts the session with no response, as the progress report does', () => {
    const el = render(<GoalCharts studentSessions={sessions} goals={[latencyGoal]} />);
    const tile = (label: string) => [...el.querySelectorAll('span')].find(s => s.textContent === label)?.previousElementSibling?.textContent;
    const [row] = buildProgressReport({ student, goals: [latencyGoal], sessions });
    expect(row.sessionCount).toBe(4);
    expect(tile('Sessions with data')).toBe('4');
    expect(tile('Latest')).toBe('No response');
    expect(el.textContent).not.toMatch(/Mastered/);
  });
});

describe('Reports card for a vocabulary goal', () => {
  it('counts the "New vs. repeated" caption from the whole history, as the main line does', () => {
    const vocab = { id: 'g-v', name: 'Add new words', type: 'VOCABULARY_GROWTH', dataCaptureType: 'VOCABULARY_GROWTH', wordCategory: 'all', smartGoal: '' } as Goal;
    const words = (date: string, list: string[]) =>
      session({ date, goals: [{ goalId: 'g-v', goalName: 'Add new words', goalType: 'VOCABULARY_GROWTH', data: { words: list.map(word => ({ word, category: 'verb' })) } }] });
    const earlier = words('2026-09-01', ['a', 'b', 'c']);
    const period = [words('2026-10-01', ['a', 'd']), words('2026-10-08', ['b', 'e'])];
    const el = render(<GoalCharts studentSessions={period} studentHistory={[earlier, ...period]} goals={[vocab]} />);
    expect(el.textContent).toContain('5 unique unprompted words');
  });
});

describe('"At a glance" comparison bars', () => {
  it('draws no average bar for a vocabulary running total, but still shows the latest total', () => {
    const vocab = { id: 'g-v', name: 'Add new words', type: 'VOCABULARY_GROWTH', dataCaptureType: 'VOCABULARY_GROWTH', wordCategory: 'all', smartGoal: '' } as Goal;
    const words = (date: string, list: string[]) =>
      session({ date, goals: [{ goalId: 'g-v', goalName: 'Add new words', goalType: 'VOCABULARY_GROWTH', data: { words: list.map(word => ({ word, category: 'verb' })) } }] });
    const [row] = buildProgressReport({ student, goals: [vocab], sessions: [words('2026-10-01', ['a', 'b']), words('2026-10-08', ['c', 'd'])] });
    const scale = goalVisualScale(row);
    expect(scale.hasData).toBe(true);
    expect(scale.avgBarPct).toBeNull();
    expect(scale.latestBarPct).not.toBeNull();
  });
});

describe('printed Service Minutes', () => {
  it('points to the lines by type when they use different periods, each with its own requirement', () => {
    const service = periodService([], {
      services: [
        { type: 'related', minutes: 30, per: 'week' },
        { type: 'aac', minutes: 60, per: 'month' },
      ],
    } as never, new Date(2026, 9, 1), new Date(2026, 9, 31));
    expect(service.required).toBeNull();
    const { rows, byTypeRows } = serviceRows(service);
    expect(rows[0]).toEqual(['Required by the IEP', 'See by service type']);
    expect(byTypeRows).toContainEqual(['Related Service required', '30 min per week']);
    expect(byTypeRows).toContainEqual(['AAC required', '60 min per month']);
    expect(byTypeRows).toContainEqual(['Related Service expected this period', '133 min']);
  });

  it('says "Not set" only when there is no requirement at all', () => {
    const service = periodService([], undefined, new Date(2026, 9, 1), new Date(2026, 9, 31));
    expect(serviceRows(service).rows[0]).toEqual(['Required by the IEP', 'Not set']);
  });

  it('shows what a per-school-year requirement expects for the period', () => {
    const service = periodService([], { services: [{ type: 'related', minutes: 600, per: 'year' }] } as never, new Date(2026, 9, 1), new Date(2026, 9, 30));
    const { rows } = serviceRows(service);
    expect(rows).toContainEqual(['Required by the IEP', '600 min per school year']);
    expect(rows).toContainEqual(['Expected for this period (its share of the school year)', '49 min']);
    expect(rows).toContainEqual(['Difference', '49 min short']);
  });
});
