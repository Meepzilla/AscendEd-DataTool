// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const students = [
  { id: 'a', name: 'Ava Lee', goals: [{ id: 'g1' }, { id: 'g2', isArchived: true }], createdAt: '2026-01-05T10:00:00.000Z', updatedAt: '2026-02-01T10:00:00.000Z', userId: 'u' },
  { id: 'b', name: 'Ben Ortiz', goals: [], createdAt: '2026-01-06T10:00:00.000Z', isArchived: true, userId: 'u' },
];
vi.mock('@/hooks/use-student-data', () => ({ useStudentData: () => ({ students, loading: false, openAddStudentModal: () => {} }) }));
vi.mock('@/lib/student-nav', () => ({ studentProfileLink: (id: string) => ({ href: `/student-profile/view?s=${id}` }) }));

import Page from '@/app/(app)/student-profile/page';
import { STUDENTS_VIEW_KEY } from '@/lib/ui-preferences';

let root: Root | null = null;
const text = () => document.body.textContent ?? '';
const button = (label: RegExp) => [...document.querySelectorAll('button')].find(b => label.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
async function render() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<Page />); });
}
beforeEach(() => localStorage.clear());
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; });

describe('Students page layout', () => {
  it('shows cards by default and a list after choosing List, and remembers it', async () => {
    await render();
    expect(document.querySelector('table')).toBeNull();
    expect(button(/Cards/)!.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { button(/List/)!.click(); });
    expect(document.querySelector('table')).not.toBeNull();
    expect(button(/List/)!.getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('Ava Lee');
    expect(localStorage.getItem(STUDENTS_VIEW_KEY)).toBe('list');
  });

  it('opens in the saved layout, with active goal counts and the archived mark', async () => {
    localStorage.setItem(STUDENTS_VIEW_KEY, 'list');
    await render();
    const rows = [...document.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(1); // Ben is archived and hidden until Show Archived
    expect(rows[0].textContent).toContain('Ava Lee');
    expect(rows[0].querySelectorAll('td')[1].textContent).toBe('1');
    expect(rows[0].querySelector('a')?.getAttribute('href')).toContain('s=a');
  });

  it('treats a damaged saved value as cards', async () => {
    localStorage.setItem(STUDENTS_VIEW_KEY, '{oops');
    await render();
    expect(document.querySelector('table')).toBeNull();
  });
});
