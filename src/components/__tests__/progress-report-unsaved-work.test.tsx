// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// The Progress Report keeps its comments, status changes and report date on the page only. An automatic app update
// reloaded the page once nothing was focused (the teacher tapped elsewhere and switched apps), wiping them. The
// page now registers its edits as unsaved work, which holds the update back until they're printed or cleared.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const goal = { id: 'g1', name: 'Goal', type: 'ARTICULATION', smartGoal: 'Ava will do it.', sessionTargetValue: 80 };
const students = [{ id: 'ava', name: 'Ava', goals: [goal] }];

vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({ students, sessions: [], loading: false, updateStudentGoal: () => {} }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => {} }), useSearchParams: () => new URLSearchParams() }));
type DocProps = { onEdit?: (goalId: string, change: { comment?: string }) => void };
let editor: DocProps | null = null;
vi.mock('@/components/reports/ProgressReportDocument', () => ({
  default: (props: DocProps) => { if (props.onEdit) editor = props; return null; },
}));

import ProgressReportRoute from '@/app/(app)/progress-report/page';
import { pageHasOpenWork } from '@/lib/service-worker-update';

const emptyDoc = () => ({ querySelector: () => null, activeElement: null }) as unknown as Document;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const open = () => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<ProgressReportRoute />));
};
const typeInto = (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  editor = null;
});

describe('Progress Report unsaved edits hold back an automatic update', () => {
  it('counts a changed comment as open work, also after the field has lost focus, until the page closes', () => {
    open();
    expect(pageHasOpenWork(emptyDoc())).toBe(false);
    expect(editor).not.toBeNull();
    act(() => editor!.onEdit!('g1', { comment: 'Ava is doing well.' }));
    expect(pageHasOpenWork(emptyDoc())).toBe(true);
    act(() => root!.unmount());
    root = null;
    expect(pageHasOpenWork(emptyDoc())).toBe(false);
  });

  it('counts a changed report date, and not one set back to the start', () => {
    open();
    const input = container!.querySelector<HTMLInputElement>('#report-date')!;
    const initial = input.value;
    typeInto(input, '2020-01-02');
    expect(pageHasOpenWork(emptyDoc())).toBe(true);
    typeInto(input, initial);
    expect(pageHasOpenWork(emptyDoc())).toBe(false);
  });
});
