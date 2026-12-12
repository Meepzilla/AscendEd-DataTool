// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Write a custom goal accepted a name under 3 characters, goal text under 10 and a fractional mastery (2.5), which
// Edit Goal (AssignedGoalEditSchema) then refused, so the goal couldn't be edited until those were fixed. The form now
// checks the same rules, says what's wrong next to the field, and the mastery box takes whole numbers.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const assignGoalToStudent = vi.fn(async () => true);
const addGoalTemplate = vi.fn(async () => null);
vi.mock('@/hooks/use-student-data', () => ({ useStudentData: () => ({ assignGoalToStudent, addGoalTemplate }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }) }));
vi.mock('@/components/goal-templates/GoalTypeSelect', () => ({ default: () => null }));
vi.mock('@/components/goal-templates/PlaceholderChips', () => ({ PlaceholderChips: () => null, GoalTextPreview: () => null }));

import CustomGoalForm from '@/components/goal-templates/CustomGoalForm';
import type { Student } from '@/lib/types';

let root: Root | null = null;
let container: HTMLDivElement;
const student = { id: 's1', name: 'Ava Jones', goals: [] } as unknown as Student;

const render = () => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<CustomGoalForm student={student} />));
};
const type = (id: string, value: string) => {
  const el = container.querySelector(`#${id}`) as HTMLInputElement | HTMLTextAreaElement;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const addButton = () => Array.from(container.querySelectorAll('button')).find(b => /Add Goal for/.test(b.textContent || ''))!;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('Write a custom goal', () => {
  it('can be added with a valid goal', () => {
    render();
    type('customGoalSmartText', 'Ava will follow 2-step directions with 80% accuracy.');
    type('customGoalName', 'Follow directions');
    expect(addButton().disabled).toBe(false);
  });

  it('refuses a goal name under 3 characters, with a hint', () => {
    render();
    type('customGoalSmartText', 'Ava will follow 2-step directions with 80% accuracy.');
    type('customGoalName', 'Go');
    expect(addButton().disabled).toBe(true);
    expect(container.textContent).toContain('Goal name must be at least 3 characters.');
  });

  it('refuses goal text under 10 characters, with a hint', () => {
    render();
    type('customGoalSmartText', 'Read');
    type('customGoalName', 'Reading');
    expect(addButton().disabled).toBe(true);
    expect(container.textContent).toContain('Goal text must be at least 10 characters.');
  });

  it('refuses a fractional mastery, and the box steps in whole numbers', () => {
    render();
    type('customGoalSmartText', 'Ava will follow 2-step directions with 80% accuracy.');
    type('customGoalName', 'Follow directions');
    type('customGoalMastery', '2.5');
    expect(addButton().disabled).toBe(true);
    expect(container.textContent).toContain('Use a whole number.');
    expect((container.querySelector('#customGoalMastery') as HTMLInputElement).step).toBe('1');
  });
});
