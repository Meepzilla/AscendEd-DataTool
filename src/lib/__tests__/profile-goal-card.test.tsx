// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ProfileGoalCard from '@/components/student-profile/ProfileGoalCard';
import { profileGoalSummary } from '../profile-goal-summary';
import { goal, session } from './helpers';
import type { Goal, Student } from '../types';
import { studentReportLink } from '../student-nav';
import { readGoalChoice } from '../report-filters';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const g = goal({ id: 'g1', name: 'Use two-word phrases', type: 'LANGUAGE_EXPRESSION', sessionTargetValue: 80, masterySessions: 3 });
const student = { id: 'st1', name: 'Ava', goals: [g] } as unknown as Student;
const scored = (date: string, correct: number) =>
  session({ date, goals: [{ goalId: 'g1', goalName: g.name, goalType: g.type, data: { correct, incorrect: 10 - correct } }] });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function render(sessions: ReturnType<typeof scored>[], shownGoal: Goal = g, shownStudent: Student = student) {
  host = document.createElement('ul');
  document.body.appendChild(host);
  root = createRoot(host);
  const handlers = { onEdit: vi.fn(), onDuplicate: vi.fn(), onToggleArchive: vi.fn(), onRemove: vi.fn() };
  act(() => root!.render(<ProfileGoalCard goal={shownGoal} student={shownStudent} summary={profileGoalSummary(shownGoal, sessions)} {...handlers} />));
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
    expect(el.querySelector('[role="img"] svg')).not.toBeNull();
    expect(el.textContent).toContain('View in Reports');
  });

  it('offers data entry but no report link before any data', () => {
    const el = render([]);
    expect(el.textContent).toContain('No data yet');
    expect(el.textContent).toContain('Enter Data');
    expect(el.textContent).not.toContain('View in Reports');
  });

  it('hides Enter Data and View in Reports for an archived student, and View in Reports for an archived goal', () => {
    const sessions = [scored('2026-10-20', 9)];
    const archivedStudent = render(sessions, g, { ...student, isArchived: true } as Student).textContent;
    expect(archivedStudent).not.toContain('Enter Data');
    expect(archivedStudent).not.toContain('View in Reports');
    act(() => root?.unmount()); host?.remove();
    const archivedGoal = render(sessions, { ...g, isArchived: true }).textContent;
    expect(archivedGoal).not.toContain('View in Reports');
  });

  it('opens Reports on this goal', () => {
    studentReportLink('st1', { goalId: 'g1' }).onClick();
    expect(readGoalChoice('st1', ['g0', 'g1'])).toBe('g1');
    expect(studentReportLink('st1', '/progress-report').href).toBe('/progress-report');
  });

  it('writes values the way Reports does and names the goal with its blanks filled', () => {
    const gas = goal({ id: 'g2', name: 'Reach level ___', smartGoal: 'Reach level ___ on the scale.', type: 'GOAL_ATTAINMENT_SCALE', sessionTargetValue: 0 });
    const el = render([session({ date: '2026-10-20', goals: [{ goalId: 'g2', goalName: gas.name, goalType: gas.type, data: { gasLevel: 1 } }] })], gas);
    expect(el.textContent).toContain('+1');
    const blank = goal({ id: 'g3', name: 'Answer ___ questions', smartGoal: 'Answer ___ questions with ___% accuracy.', blankFills: ['wh-'], type: 'LANGUAGE_COMPREHENSION', sessionTargetValue: 80 });
    act(() => root?.unmount()); host?.remove();
    const card = render([], blank);
    expect(card.querySelector('[aria-label^="Enter data for"]')?.getAttribute('aria-label')).toBe('Enter data for Answer wh- questions');
  });
});
