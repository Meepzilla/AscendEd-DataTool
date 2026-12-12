// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CustomGoalType, Goal, GoalTemplate, Student } from '@/lib/types';
import { defaultCustomGoalType } from '@/lib/goal-types/custom';

// Settings → Custom Goal Types → "Update N to latest". When the new version measures differently (kind, scale or
// direction), the update now waits for "I understand" (as Edit Goal does for a method change), each goal is changed
// through updateStudentGoal from the goal as stored (not a goals list built from the rendered students and saved
// over the record), and one summary message says honestly how many were updated and how many weren't.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Radix dialogs measure and observe elements jsdom doesn't lay out.
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const v1: CustomGoalType = { ...defaultCustomGoalType('ct-1'), name: 'Peer play', kind: 'accuracy', direction: 'increase', defaultTarget: 80 };
let latest: CustomGoalType;
const goalA = { id: 'gA', name: 'Goal A', type: 'CUSTOM', smartGoal: 'Student will play with peers.', customType: v1, sessionTargetValue: 80 } as Goal;
const goalB = { ...goalA, id: 'gB', name: 'Goal B' } as Goal;
let students: Student[];
let templates: GoalTemplate[];

const updateStudentGoal = vi.fn();
const updateGoalTemplate = vi.fn();
const updateStudent = vi.fn(async () => true);
const toast = vi.fn();

vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({ students, goalTemplates: templates, updateStudentGoal, updateGoalTemplate, updateStudent }),
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ currentUser: { uid: 'u1' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/hooks/use-custom-goal-types', () => ({
  useCustomGoalTypes: () => ({
    customTypes: [latest], saveCustomType: vi.fn(), duplicateCustomType: vi.fn(), setCustomTypeArchived: vi.fn(),
    deleteCustomType: vi.fn(), importCustomTypes: vi.fn(),
  }),
}));

import CustomGoalTypesCard from '@/components/settings/CustomGoalTypesCard';

let root: Root | null = null;
let container: HTMLDivElement;
const render = () => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<CustomGoalTypesCard />));
};
const button = (label: RegExp) => {
  const found = Array.from(document.body.querySelectorAll('button')).find(b => label.test(b.textContent || ''));
  if (!found) throw new Error(`No button ${label}`);
  return found as HTMLButtonElement;
};
const click = async (el: HTMLElement) => { await act(async () => { el.click(); await new Promise(r => setTimeout(r, 0)); }); };

beforeEach(() => {
  students = [{ id: 's1', name: 'Ava', goals: [goalA, goalB] } as Student];
  templates = [];
  updateStudentGoal.mockReset();
  updateGoalTemplate.mockReset();
  updateStudent.mockClear();
  toast.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('Update to latest', () => {
  it('asks for "I understand" when the kind changed, then updates each goal from the stored goal', async () => {
    latest = { ...v1, version: 2, kind: 'rating', rating: { min: 1, max: 5 }, defaultTarget: 4 };
    updateStudentGoal.mockResolvedValue(true);
    render();
    await click(button(/Update 2 to latest/));
    expect(updateStudentGoal).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Past sessions will be read the new way');
    expect(document.body.textContent).toContain('If the direction flips, a baseline on the wrong side of the target is cleared too.');
    expect(document.body.textContent).not.toContain('nearest end');
    const confirm = button(/^Update$/);
    expect(confirm.disabled).toBe(true);
    await click(document.body.querySelector('button[role="checkbox"]') as HTMLElement);
    expect(button(/^Update$/).disabled).toBe(false);
    await click(button(/^Update$/));

    expect(updateStudent).not.toHaveBeenCalled();
    expect(updateStudentGoal).toHaveBeenCalledTimes(2);
    const [studentId, goalId, change, options] = updateStudentGoal.mock.calls[0];
    expect([studentId, goalId, options]).toEqual(['s1', 'gA', { quiet: true }]);
    // Worked out from the goal as stored: an outdated one is moved to the new scale and direction...
    expect(change(goalA)).toMatchObject({ sessionTargetValue: 4, targetDirection: 'increase', customType: { version: 2 } });
    // ...and one already updated meanwhile is left as it is (null: nothing to write).
    expect(change({ ...goalA, customType: latest })).toBeNull();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toMatchObject({ title: 'Goals Updated' });
  });

  it('updates straight away when only labels changed', async () => {
    latest = { ...v1, version: 2, accuracy: { ...v1.accuracy!, correctLabel: 'Yes' } };
    updateStudentGoal.mockResolvedValue(true);
    render();
    await click(button(/Update 2 to latest/));
    expect(document.body.textContent).not.toContain('Past sessions will be read the new way');
    expect(updateStudentGoal).toHaveBeenCalledTimes(2);
  });

  it('reports a goal that could not be updated in one message, not as success', async () => {
    latest = { ...v1, version: 2, accuracy: { ...v1.accuracy!, correctLabel: 'Yes' } };
    // As the real hook does, the change is worked out from the stored goal before the save (which fails for the second).
    const saves = [true, false];
    updateStudentGoal.mockImplementation(async (_s: string, goalId: string, change: (g: Goal) => unknown) => {
      change(goalId === 'gA' ? goalA : goalB);
      return saves.shift();
    });
    render();
    await click(button(/Update 2 to latest/));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toMatchObject({ variant: 'destructive', title: "Some goals weren't updated" });
    expect(toast.mock.calls[0][0].description).toContain('1 student goal');
    expect(toast.mock.calls[0][0].description).toContain("1 couldn't be updated");
  });

  it('does not count a goal or template that was already up to date when it was written (another tab)', async () => {
    latest = { ...v1, version: 2, accuracy: { ...v1.accuracy!, correctLabel: 'Yes' } };
    templates = [{ id: 't1', name: 'Peer play template', type: 'CUSTOM', customType: v1, smartGoalPrompt: 'Peer play at 80%.' } as GoalTemplate];
    // As stored at write time: goal B and the template were already brought up to date elsewhere.
    const storedGoals: Record<string, Goal> = { gA: goalA, gB: { ...goalB, customType: latest } };
    const changes: unknown[] = [];
    updateStudentGoal.mockImplementation(async (_s: string, goalId: string, change: (g: Goal) => unknown) => {
      changes.push(change(storedGoals[goalId]));
      return true;
    });
    updateGoalTemplate.mockImplementation(async (_t: string, change: (t: GoalTemplate) => unknown) => {
      changes.push(change({ ...templates[0], customType: latest }));
      return true;
    });
    render();
    await click(button(/Update 3 to latest/));
    expect(changes.map(c => c === null)).toEqual([false, true, true]);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toMatchObject({ title: 'Goals Updated' });
    expect(toast.mock.calls[0][0].description).toContain('Updated 1 student goal and 0 templates');
  });
});
