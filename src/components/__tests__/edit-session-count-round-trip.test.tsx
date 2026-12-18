// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { sessionWithCountsAsTrials } from '@/lib/count-to-trials';
import type { Goal, SessionData } from '@/lib/types';

// A count goal switched to Communication Trials (its sessions converted, each keeping its count) and then back to
// the count: Edit Session offered "Re-enter as Behavior Frequency", which wiped the count it had kept.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const countGoal = { id: 'g1', name: 'Requests', type: 'BEHAVIOR_FREQUENCY', smartGoal: 'More requests.' } as Goal;
const trialGoal = { ...countGoal, dataCaptureType: 'COMMUNICATION_TRIALS' } as Goal;
const recorded = {
  sessionId: 's1', studentId: 'ava', studentName: 'Ava', date: '2026-12-01T15:00:00.000Z', time: '09:00', endTime: '09:30',
  activity: '', notes: '', originalGoalHeaders: [countGoal],
  goals: [{ goalId: 'g1', goalName: 'Requests', goalType: 'BEHAVIOR_FREQUENCY', data: { count: 4, recorded: true } }],
} as unknown as SessionData;
const session = sessionWithCountsAsTrials(recorded, trialGoal);

const updateSession = vi.fn(async (_id: string, _data: unknown) => true);
vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({
    sessions: [session], students: [{ id: 'ava', name: 'Ava', goals: [countGoal] }],
    closeEditSessionModal: () => {}, updateSession, loading: false,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }) }));
const inputTypes: string[] = [];
vi.mock('@/components/forms/goal-data-input', () => ({
  default: ({ goal }: { goal: Goal }) => { inputTypes.push(goal.dataCaptureType ?? goal.type); return null; },
}));

import EditSessionModal from '@/components/modals/edit-session-modal';

let root: Root | null = null;
const button = (label: RegExp) => [...document.querySelectorAll('button')].find(b => label.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; updateSession.mockClear(); inputTypes.length = 0; });

describe('Edit Session after Count → Trials → Count', () => {
  it('shows the kept count with the count inputs, offers no re-entry, and saves it as the count', async () => {
    expect(session.originalGoalHeaders?.[0].dataCaptureType).toBe('COMMUNICATION_TRIALS');
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<EditSessionModal sessionToEdit={session as never} />); });
    expect(inputTypes.at(-1)).toBe('BEHAVIOR_FREQUENCY');
    expect(button(/Re-enter as/)).toBeUndefined();
    await act(async () => { button(/Save Changes/)!.click(); });
    const saved = updateSession.mock.calls[0][1] as SessionData;
    expect(saved.goals[0].data.count).toBe(4);
    expect(saved.originalGoalHeaders?.[0].dataCaptureType).toBeUndefined();
  });
});
