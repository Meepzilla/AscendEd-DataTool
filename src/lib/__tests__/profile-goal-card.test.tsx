// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ProfileGoalCard from '@/components/student-profile/ProfileGoalCard';
import { profileGoalSummary } from '../profile-goal-summary';
import { goal, session } from './helpers';
import type { Student } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const g = goal({ id: 'g1', name: 'Use two-word phrases', type: 'LANGUAGE_EXPRESSION', sessionTargetValue: 80, masterySessions: 3 });
const student = { id: 'st1', name: 'Ava', goals: [g] } as unknown as Student;
const scored = (date: string, correct: number) =>
  session({ date, goals: [{ goalId: 'g1', goalName: g.name, goalType: g.type, data: { correct, incorrect: 10 - correct } }] });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function render(sessions: ReturnType<typeof scored>[]) {
  host = document.createElement('ul');
  document.body.appendChild(host);
  root = createRoot(host);
  const handlers = { onEdit: vi.fn(), onDuplicate: vi.fn(), onToggleArchive: vi.fn(), onRemove: vi.fn() };
  act(() => root!.render(<ProfileGoalCard goal={g} student={student} summary={profileGoalSummary(g, sessions)} {...handlers} />));
  return host;
}

describe('ProfileGoalCard', () => {
  it('shows the latest value, mastery progress and the session count', () => {
    const el = render([scored('2026-10-20', 9), scored('2026-10-10', 8), scored('2026-10-01', 5)]);
    expect(el.textContent).toContain('Use two-word phrases');
    expect(el.textContent).toContain('90%');
    expect(el.textContent).toContain('2 of 3 in a row at target');
    expect(el.textContent).toContain('At target');
    expect(el.textContent).toContain('3 sessions recorded');
    expect(el.querySelector('svg[role="img"]')).not.toBeNull();
    expect(el.textContent).toContain('View in Reports');
  });

  it('offers data entry but no report link before any data', () => {
    const el = render([]);
    expect(el.textContent).toContain('No data yet');
    expect(el.textContent).toContain('Enter Data');
    expect(el.textContent).not.toContain('View in Reports');
  });
});
