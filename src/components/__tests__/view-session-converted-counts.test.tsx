// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { sessionWithCountsAsTrials } from '@/lib/count-to-trials';
import type { Goal, SessionData } from '@/lib/types';

// A count converted to trials keeps its count fields (so the goal can switch back); shown as trials they read as
// this session's data ("Count: 4", "Occurrence Times", "Partial Physical: 0") beside the trials.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('@/hooks/use-student-data', () => ({ useStudentData: () => ({ students: [{ id: 'ava', name: 'Ava', goals: [] }] }) }));

import ViewSessionDetailsModal from '@/components/modals/view-session-details-modal';

const countGoal = { id: 'g1', name: 'Requests', type: 'BEHAVIOR_FREQUENCY', smartGoal: '' } as Goal;
const recorded = (goal: Goal) => sessionWithCountsAsTrials({
  sessionId: 's1', studentId: 'ava', studentName: 'Ava', date: '2026-12-01T15:00:00.000Z', time: '09:00', endTime: '09:30',
  activity: '', notes: '', originalGoalHeaders: [countGoal],
  goals: [{ goalId: 'g1', goalName: 'Requests', goalType: 'BEHAVIOR_FREQUENCY', data: { count: 4, occurrenceTimes: ['09:01'], observationMinutes: '', recorded: true } }],
} as unknown as SessionData, goal);

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; });

async function shown(session: SessionData) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<ViewSessionDetailsModal session={session} isOpen onClose={() => {}} />); });
  return document.body.textContent ?? '';
}

describe('session details of a count converted to trials', () => {
  it('shows Opportunities trials without the kept count fields', async () => {
    const text = await shown(recorded({ ...countGoal, dataCaptureType: 'COMMUNICATION_OPPORTUNITIES' } as Goal));
    expect(text).toMatch(/Trials/i);
    expect(text).not.toMatch(/Occurrence Times/i);
    expect(text).not.toMatch(/Count:/i);
  });

  it('shows Communication Trials without count or prompt fields', async () => {
    const opportunities = recorded({ ...countGoal, dataCaptureType: 'COMMUNICATION_OPPORTUNITIES' } as Goal);
    const trials = sessionWithCountsAsTrials(opportunities, { ...countGoal, dataCaptureType: 'COMMUNICATION_TRIALS' } as Goal);
    const text = await shown(trials);
    expect(text).not.toMatch(/Count:/i);
    expect(text).not.toMatch(/Partial Physical/i);
  });
});
