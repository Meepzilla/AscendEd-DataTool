// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Edit Session: a goal whose type changed (Edit Goal) after a session was saved still opened with the old type's
// inputs, and the session couldn't be entered again in the new type. It can now, and the change can be undone.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const oldGoal = { id: 'g1', name: 'Hitting', type: 'BEHAVIOR_FREQUENCY', smartGoal: 'Fewer hits.' };
const newGoal = { ...oldGoal, type: 'PERCENTAGE_ACCURACY' };
const session = {
  sessionId: 's1', studentId: 'ava', studentName: 'Ava', date: '2026-12-01T15:00:00.000Z', time: '09:00', endTime: '09:30',
  activity: '', notes: '', originalGoalHeaders: [oldGoal],
  goals: [{ goalId: 'g1', goalName: 'Hitting', goalType: 'BEHAVIOR_FREQUENCY', data: { count: 4, recorded: true } }],
};
const updateSession = vi.fn(async (_id: string, _data: unknown) => true);
vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({
    sessions: [session], students: [{ id: 'ava', name: 'Ava', goals: [newGoal] }],
    closeEditSessionModal: () => {}, updateSession, loading: false,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }) }));
const inputTypes: string[] = [];
vi.mock('@/components/forms/goal-data-input', () => ({
  default: ({ goal }: { goal: { type: string } }) => { inputTypes.push(goal.type); return null; },
}));

import EditSessionModal from '@/components/modals/edit-session-modal';

let root: Root | null = null;
const button = (label: RegExp) => [...document.querySelectorAll('button')].find(b => label.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; updateSession.mockClear(); inputTypes.length = 0; });

async function open() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<EditSessionModal sessionToEdit={session as never} />); });
}

describe('Edit Session after a goal type change', () => {
  it('offers to re-enter the session in the new type, and saves it as that type', async () => {
    await open();
    expect(inputTypes.at(-1)).toBe('BEHAVIOR_FREQUENCY');
    const reenter = button(/Re-enter as Percentage Accuracy/);
    expect(reenter).toBeTruthy();
    await act(async () => { reenter!.click(); });
    expect(inputTypes.at(-1)).toBe('PERCENTAGE_ACCURACY');
    await act(async () => { button(/Save Changes/)!.click(); });
    const saved = updateSession.mock.calls[0][1] as { originalGoalHeaders: { type: string }[]; goals: { goalType: string; data: Record<string, unknown> }[] };
    expect(saved.originalGoalHeaders[0].type).toBe('PERCENTAGE_ACCURACY');
    expect(saved.goals[0].goalType).toBe('PERCENTAGE_ACCURACY');
    expect(saved.goals[0].data.count).toBeUndefined();
  });

  it('can keep the old data instead', async () => {
    await open();
    await act(async () => { button(/Re-enter as/)!.click(); });
    await act(async () => { button(/Keep the Behavior Frequency data/)!.click(); });
    await act(async () => { button(/Save Changes/)!.click(); });
    const saved = updateSession.mock.calls[0][1] as { originalGoalHeaders: { type: string }[]; goals: { data: Record<string, unknown> }[] };
    expect(saved.originalGoalHeaders[0].type).toBe('BEHAVIOR_FREQUENCY');
    expect(saved.goals[0].data.count).toBe(4);
  });
});
