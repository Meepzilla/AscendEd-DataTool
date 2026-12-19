// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { keepsSessionData } from '@/lib/goal-constants/behavior';
import { goalMeasure, sessionMeetsTarget } from '@/lib/goal-measures';

// A Behavior Frequency goal switched to Communication Count (and the other pairs recorded by the same tool) keeps
// its recorded sessions: Edit Goal saves the switch without the "past sessions will be read with the new method"
// confirmation, and Edit Session shows those sessions as the goal is now instead of offering to re-enter them.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const behaviorGoal = { id: 'g1', name: 'Requests', type: 'BEHAVIOR_FREQUENCY', smartGoal: 'Request a break.', targetDirection: 'increase', sessionTargetValue: 3 };
const switchedGoal = { ...behaviorGoal, dataCaptureType: 'COMMUNICATION_COUNT' };
const session = {
  sessionId: 's1', studentId: 'ava', studentName: 'Ava', date: '2026-12-01T15:00:00.000Z', time: '09:00', endTime: '09:30',
  activity: '', notes: '', originalGoalHeaders: [behaviorGoal],
  goals: [{ goalId: 'g1', goalName: 'Requests', goalType: 'BEHAVIOR_FREQUENCY', data: { count: 4, observationMinutes: 30, recorded: true } }],
};

const state = { goals: [behaviorGoal] as Record<string, unknown>[] };
const updateStudentGoal = vi.fn(async (_s: string, _g: string, _u: Record<string, unknown>, _o?: { sessions?: unknown; quiet?: boolean }) => true);
const updateSession = vi.fn(async (_id: string, _data: unknown) => true);
vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({
    sessions: [session], students: [{ id: 'ava', name: 'Ava', goals: state.goals }],
    updateStudentGoal, updateSession, closeEditSessionModal: () => {}, loading: false,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }) }));
vi.mock('@/components/goal-templates/GoalTypeSelect', () => ({
  default: ({ onChange }: { onChange: (type: string) => void }) => (
    <>
      <button type="button" onClick={() => onChange('COMMUNICATION_COUNT')}>pick Communication Count</button>
      <button type="button" onClick={() => onChange('PERCENTAGE_ACCURACY')}>pick Percentage Accuracy</button>
      <button type="button" onClick={() => onChange('COMMUNICATION_OPPORTUNITIES')}>pick Communication Opportunities</button>
      <button type="button" onClick={() => onChange('COMMUNICATION_TRIALS')}>pick Communication Trials</button>
    </>
  ),
}));
vi.mock('@/components/modals/GoalPlanFields', () => ({
  default: ({ onChange }: { onChange: (plan: unknown) => void }) => (
    <button type="button" onClick={() => onChange({ criterion: 'frequency', ignored: 'x' })}>set frequency criterion</button>
  ),
}));
const inputs: { type: string; data: Record<string, unknown> }[] = [];
vi.mock('@/components/forms/goal-data-input', () => ({
  default: ({ goal, data }: { goal: { type: string; dataCaptureType?: string }; data: Record<string, unknown> }) => {
    inputs.push({ type: goal.dataCaptureType || goal.type, data });
    return null;
  },
}));

import EditAssignedGoalModal from '@/components/modals/edit-assigned-goal-modal';
import EditSessionModal from '@/components/modals/edit-session-modal';

let root: Root | null = null;
const button = (label: RegExp) => [...document.querySelectorAll('button')].find(b => label.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
const text = () => document.body.textContent ?? '';
afterEach(() => {
  act(() => root?.unmount()); root = null; document.body.innerHTML = '';
  updateStudentGoal.mockClear(); updateSession.mockClear(); inputs.length = 0; state.goals = [behaviorGoal];
});

async function render(node: React.ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(node); });
}

describe('methods recorded by the same tool', () => {
  it('pairs each communication measure with its behavior tool, and nothing else', () => {
    expect(keepsSessionData('BEHAVIOR_FREQUENCY', 'COMMUNICATION_COUNT')).toBe(true);
    expect(keepsSessionData('COMMUNICATION_COUNT', 'BEHAVIOR_FREQUENCY')).toBe(true);
    expect(keepsSessionData('BEHAVIOR_DURATION', 'COMMUNICATION_DURATION')).toBe(true);
    expect(keepsSessionData('BEHAVIOR_LATENCY', 'RESPONSE_TIME')).toBe(true);
    expect(keepsSessionData('DISCRETE_TRIALS', 'COMMUNICATION_OPPORTUNITIES')).toBe(true);
    expect(keepsSessionData('BEHAVIOR_FREQUENCY', 'COMMUNICATION_DURATION')).toBe(false);
    expect(keepsSessionData('BEHAVIOR_FREQUENCY', 'BEHAVIOR_FREQUENCY')).toBe(false);
    expect(keepsSessionData('BEHAVIOR_FREQUENCY', 'CUSTOM')).toBe(false);
  });

  it('reads a recorded session the same before and after the switch', () => {
    const data = session.goals[0].data;
    expect(goalMeasure(switchedGoal as never, data)).toBe(goalMeasure(behaviorGoal as never, data));
    expect(goalMeasure(switchedGoal as never, data)).toBe(4);
    expect(sessionMeetsTarget(switchedGoal as never, data, 3)).toBe(sessionMeetsTarget(behaviorGoal as never, data, 3));
  });
});

describe('Edit Goal: Behavior Frequency to Communication Count', () => {
  it('saves without the confirmation and says the sessions are kept', async () => {
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={behaviorGoal as never} />);
    await act(async () => { button(/pick Communication Count/)!.click(); });
    expect(text()).toContain('Past sessions are kept');
    expect(text()).not.toContain('Past sessions will be read with the new method');
    expect(button(/Save Changes/)!.disabled).toBe(false);
    await act(async () => { button(/Save Changes/)!.click(); });
    expect(updateStudentGoal).toHaveBeenCalledTimes(1);
    expect(updateStudentGoal.mock.calls[0][2].dataCaptureType).toBe('COMMUNICATION_COUNT');
  });

  it('still asks before a switch that changes how sessions are read', async () => {
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={behaviorGoal as never} />);
    await act(async () => { button(/pick Percentage Accuracy/)!.click(); });
    expect(text()).toContain('Past sessions will be read with the new method');
    expect(button(/Save Changes/)!.disabled).toBe(true);
  });

  it('says when the default direction changes', async () => {
    const noDirection = { ...behaviorGoal, targetDirection: undefined };
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={noDirection as never} />);
    await act(async () => { button(/pick Communication Count/)!.click(); });
    expect(text()).toContain('aim to increase instead of decrease');
  });
});

describe('Edit Goal: a count to Communication Opportunities', () => {
  it('converts the sessions on save, without the confirmation', async () => {
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={behaviorGoal as never} />);
    await act(async () => { button(/pick Communication Opportunities/)!.click(); });
    expect(text()).toContain('Past sessions become trials');
    expect(text()).not.toContain('Past sessions will be read with the new method');
    await act(async () => { button(/Save Changes/)!.click(); });
    expect(updateStudentGoal.mock.calls[0][2].dataCaptureType).toBe('COMMUNICATION_OPPORTUNITIES');
    expect(typeof updateStudentGoal.mock.calls[0][3]?.sessions).toBe('function');
  });

  it('converts nothing for other switches', async () => {
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={behaviorGoal as never} />);
    await act(async () => { button(/pick Communication Count/)!.click(); });
    await act(async () => { button(/Save Changes/)!.click(); });
    expect(updateStudentGoal.mock.calls[0][3]).toBeUndefined();
  });
});

describe('Edit Goal: a count to Communication Trials', () => {
  it('converts the sessions on save and says how the rows are recorded', async () => {
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={behaviorGoal as never} />);
    await act(async () => { button(/pick Communication Trials/)!.click(); });
    expect(text()).toContain('Past sessions become trials');
    expect(text()).toContain('recorded as Multimodal, Independent');
    await act(async () => { button(/Save Changes/)!.click(); });
    expect(updateStudentGoal.mock.calls[0][2].dataCaptureType).toBe('COMMUNICATION_TRIALS');
    expect(typeof updateStudentGoal.mock.calls[0][3]?.sessions).toBe('function');
  });

  it('offers to convert counts left from an earlier switch, and converts them', async () => {
    const already = { ...behaviorGoal, dataCaptureType: 'COMMUNICATION_TRIALS' };
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={already as never} />);
    expect(text()).toContain('Past sessions recorded as counts');
    await act(async () => { button(/Convert 1 session to correct trials/)!.click(); });
    expect(updateStudentGoal).toHaveBeenCalledTimes(1);
    expect(updateStudentGoal.mock.calls[0][2]).toEqual({});
    expect(typeof updateStudentGoal.mock.calls[0][3]?.sessions).toBe('function');
  });

  it('saves an edited goal plan along with the conversion, so the trials follow it', async () => {
    const already = { ...behaviorGoal, dataCaptureType: 'COMMUNICATION_TRIALS' };
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={already as never} />);
    await act(async () => { button(/set frequency criterion/)!.click(); });
    expect(text()).toContain('Converting saves the plan too');
    const convert = button(/Save plan and convert 1 session to correct trials/)!;
    expect(convert.disabled).toBe(false);
    await act(async () => { convert.click(); });
    expect(updateStudentGoal).toHaveBeenCalledTimes(1);
    expect(updateStudentGoal.mock.calls[0][2]).toEqual({ plan: { criterion: 'frequency' } });
    expect(typeof updateStudentGoal.mock.calls[0][3]?.sessions).toBe('function');
  });

  it('offers nothing for a goal that is still a count', async () => {
    await render(<EditAssignedGoalModal isOpen onClose={() => {}} studentId="ava" goalToEdit={behaviorGoal as never} />);
    expect(text()).not.toContain('Past sessions recorded as counts');
  });
});

describe('Edit Session after the switch', () => {
  it('shows the session as Communication Count with its data, and nothing to re-enter', async () => {
    state.goals = [switchedGoal];
    await render(<EditSessionModal sessionToEdit={session as never} />);
    expect(button(/Re-enter as/)).toBeUndefined();
    expect(inputs.at(-1)).toMatchObject({ type: 'COMMUNICATION_COUNT', data: { count: 4 } });
    await act(async () => { button(/Save Changes/)!.click(); });
    const saved = updateSession.mock.calls[0][1] as { goals: { data: Record<string, unknown> }[] };
    expect(saved.goals[0].data.count).toBe(4);
  });
});
