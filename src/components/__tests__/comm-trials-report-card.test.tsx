// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import GoalCharts from '@/components/charts/analysis-charts/GoalCharts';
import type { Goal, SessionData } from '@/lib/types';
import { session } from '@/lib/__tests__/helpers';

// Reports: a Communication Trials goal's views list every session with attempts, including ones where nothing
// could be scored (only declined or inaccessible), while the goal's measure counts only scored sessions.

vi.mock('@/hooks/use-student-data', () => ({ useStudentData: () => ({ students: [] }) }));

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

describe('Reports card for a Communication Trials goal', () => {
  const ct: Goal = { id: 'g-ct', name: 'Request help', type: 'COMMUNICATION_TRIALS', smartGoal: '', sessionTargetValue: 80 } as Goal;
  const t = (outcome: string, support = 'I') => ({ mode: 'aac', support, outcome, at: null });
  const trials = (date: string, rows: ReturnType<typeof t>[], accessBarriers?: string[]) => ({
    ...session({ date, goals: [{ goalId: 'g-ct', goalName: 'Request help', goalType: 'COMMUNICATION_TRIALS', data: { trials: rows } }] }),
    accessBarriers,
  } as SessionData);

  it('lists a session where every opportunity was declined in the views, without scoring it', () => {
    const sessions = [trials('2026-10-01', [t('correct'), t('incorrect')]), trials('2026-10-08', [t('declined'), t('declined')], ['fatigue'])];
    const el = render(<GoalCharts studentSessions={sessions} goals={[ct]} />);
    const views = el.querySelector('[data-testid="comm-trials-views"]')!;
    expect(views.textContent).toContain('Declined');
    expect(views.textContent).toContain('Fatigue');
    expect(el.querySelector('[data-testid="access-barrier-summary"]')!.textContent).toContain('noted in 1 of 2 sessions');
    const tile = (label: string) => [...el.querySelectorAll('span')].find(s => s.textContent === label)?.previousElementSibling?.textContent;
    expect(tile('Sessions with data')).toBe('1');
  });

  it('shows the views when the only session had nothing scored', () => {
    const el = render(<GoalCharts studentSessions={[trials('2026-10-08', [t('declined'), t('inaccessible')])]} goals={[ct]} />);
    expect(el.querySelector('[data-testid="comm-trials-views"]')!.textContent).toContain('Inaccessible');
  });
});
