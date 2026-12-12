// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Manage Sessions:
// - Merge Sessions wasn't disabled while the merge ran, so a double click ran a second merge (which failed with
//   "Can't merge" after the success message).
// - Edit Session stopped only built-in behavior timers when saving: a custom latency goal's running cue was kept.
// - Stopping them recounted a custom timer goal's minutes from its episode list, so one without the list (an imported
//   session's total) was saved as 0 minutes after an unrelated edit.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const latencyGoal = {
  id: 'g1', name: 'Responds', type: 'CUSTOM', smartGoal: 'Student will respond.',
  customType: { id: 'ct1', name: 'Response time', kind: 'latency', version: 1 },
};
const timerGoal = {
  id: 'g2', name: 'On task', type: 'CUSTOM', smartGoal: 'Student will stay on task.',
  customType: { id: 'ct2', name: 'Time on task', kind: 'timer', version: 1 },
};
const session = {
  sessionId: 's1', studentId: 'ava', studentName: 'Ava', date: '2026-12-01T15:00:00.000Z', time: '09:00', endTime: '09:30',
  activity: '', notes: '', originalGoalHeaders: [latencyGoal, timerGoal],
  goals: [
    { goalId: 'g1', goalName: 'Responds', goalType: 'CUSTOM', data: { latencies: [4], trialTimes: [], cueGivenAt: Date.now() - 5000, trialCount: 1, notes: '' } },
    { goalId: 'g2', goalName: 'On task', goalType: 'CUSTOM', data: { totalSeconds: 600, recorded: true } },
  ],
};
const updateSession = vi.fn(async (_id: string, _data: unknown) => true);
vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({
    sessions: [session], students: [{ id: 'ava', name: 'Ava', goals: [latencyGoal, timerGoal] }],
    closeEditSessionModal: () => {}, updateSession, loading: false,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }) }));
vi.mock('@/components/forms/goal-data-input', () => ({ default: () => null }));

import MergeSessionsDialog from '@/components/sessions/MergeSessionsDialog';
import EditSessionModal from '@/components/modals/edit-session-modal';

let root: Root | null = null;
const render = (element: React.ReactElement) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(element));
};
const button = (label: RegExp) => [...document.querySelectorAll('button')].find(b => label.test(b.textContent ?? '')) as HTMLButtonElement;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('Merge Sessions', () => {
  it('runs one merge for a double click, and is disabled while it runs', async () => {
    let finish = () => {};
    const onConfirm = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const parts = [
      { ...session, sessionId: 'a', goals: [] },
      { ...session, sessionId: 'b', time: '10:00', endTime: '10:30', goals: [] },
    ];
    render(<MergeSessionsDialog sessions={parts as never} open onCancel={() => {}} onConfirm={onConfirm} />);
    const merge = button(/Merge Sessions/);
    act(() => { merge.click(); merge.click(); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(button(/Merging/).disabled).toBe(true);
    await act(async () => { finish(); });
    expect(button(/Merge Sessions/).disabled).toBe(false);
  });
});

describe('Edit Session', () => {
  it('stops a custom latency goal\'s running cue when saving, as Data Entry does', async () => {
    render(<EditSessionModal sessionToEdit={session as never} />);
    await act(async () => { button(/Save Changes/).click(); });
    expect(updateSession).toHaveBeenCalledTimes(1);
    const saved = updateSession.mock.calls[0][1] as { goals: { data: Record<string, unknown> }[] };
    expect(saved.goals[0].data.cueGivenAt).toBeNull();
  });

  it('keeps a custom timer goal\'s minutes when its data has no episode list (an imported session)', async () => {
    updateSession.mockClear();
    render(<EditSessionModal sessionToEdit={session as never} />);
    await act(async () => { button(/Save Changes/).click(); });
    const saved = updateSession.mock.calls[0][1] as { goals: { data: Record<string, unknown> }[] };
    expect(saved.goals[1].data).toEqual({ totalSeconds: 600, recorded: true });
  });
});
