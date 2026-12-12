// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CustomGoalType, Goal, SessionData, Student } from '@/lib/types';

// Stored script: text a user typed, or that came in through an imported file or a restored backup, is shown by
// Reports, the Progress Report (printed or saved as a PDF), the student profile, Edit Session and the Data Entry
// card. Nothing in the app builds HTML from that text, so React escapes it; these render each of those screens
// with script payloads in every field and check the payload shows as text and creates no element, event handler
// or script URL. A screen that one day renders such text as HTML (dangerouslySetInnerHTML, innerHTML, a chart
// label or tooltip formatter that returns markup) fails here.

const P = {
  img: '<img src=x onerror="window.__xss=1">',
  script: '<script>window.__xss=1</script>',
  svg: '<svg onload="window.__xss=1"><a href="javascript:window.__xss=1">x</a></svg>',
  js: 'javascript:window.__xss=1',
  iframe: '"><iframe srcdoc="<script>parent.__xss=1</script>"></iframe>',
  style: '<style>@import "https://example.invalid/x.css";</style>',
  entity: '&lt;img src=x onerror=alert(1)&gt;',
};
const ALL = Object.values(P).join(' ');

const studentData = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/hooks/use-student-data', () => ({ useStudentData: () => studentData.value }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }), toast: () => {} }));

import GoalCharts from '@/components/charts/analysis-charts/GoalCharts';
import GoalSummaryTable from '@/components/charts/analysis-charts/GoalSummaryTable';
import SessionNotesCard from '@/components/charts/analysis-charts/SessionNotesCard';
import ProgressReportDocument from '@/components/reports/ProgressReportDocument';
import StudentOverviewCard from '@/components/student-profile/StudentOverviewCard';
import GoalDataInputComponent from '@/components/forms/goal-data-input';
import EditSessionModal from '@/components/modals/edit-session-modal';
import MergeSessionsDialog from '@/components/sessions/MergeSessionsDialog';
import { buildProgressReport } from '@/lib/report-narrative';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!('ResizeObserver' in globalThis)) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}

// ---- hostile data ----

const checklistType: CustomGoalType = {
  id: 'ct-check', version: 1, name: P.img.slice(0, 40), description: P.script, color: 'javascript:alert(1)', kind: 'checklist',
  checklist: { steps: [P.img, P.svg.slice(0, 110), P.js] }, direction: 'increase', extras: { promptLevel: true, notes: true },
  createdAt: '2026-01-01T00:00:00.000Z',
} as CustomGoalType;
const ratingType: CustomGoalType = {
  id: 'ct-rate', version: 1, name: 'Rating', color: '#123456', kind: 'rating', rating: { min: 1, max: 3, levelLabels: [P.img.slice(0, 30), P.js, P.script.slice(0, 30)] },
  direction: 'increase', extras: { promptLevel: false, notes: true }, createdAt: '2026-01-01T00:00:00.000Z',
} as CustomGoalType;

const goals: Goal[] = [
  { id: 'g-art', name: P.img, type: 'ARTICULATION', smartGoal: `${P.script} will say /s/ ${P.svg}`, sessionTargetValue: 80 },
  { id: 'g-abc', name: P.svg, type: 'BEHAVIOR_ABC', smartGoal: P.iframe, targetDirection: 'decrease', sessionTargetValue: 2 },
  { id: 'g-task', name: P.js, type: 'TASK_ANALYSIS', smartGoal: P.style, taskSteps: [P.img, P.js] },
  { id: 'g-items', name: P.entity, type: 'ITEM_MASTERY', smartGoal: P.img, listItems: [P.img, P.svg] },
  { id: 'g-gas', name: P.iframe, type: 'GOAL_ATTAINMENT_SCALE', smartGoal: P.js, gasLevelDescriptions: [P.img, P.svg, P.js, P.script, P.iframe] },
  { id: 'g-check', name: P.style, type: 'CUSTOM', dataCaptureType: 'CUSTOM', customType: checklistType, smartGoal: P.img },
  { id: 'g-rate', name: P.script, type: 'CUSTOM', dataCaptureType: 'CUSTOM', customType: ratingType, smartGoal: P.svg },
] as unknown as Goal[];

const student: Student = {
  id: 'st1', name: P.img, goals, createdAt: '2026-01-01T00:00:00.000Z', isArchived: false,
  iep: { iepDate: '2026-09-01', annualReviewDate: '2027-08-31', serviceMinutes: 60, servicePer: 'week' },
} as unknown as Student;

const incident = (date: string) => ({
  time: `${date}T16:00:00.000Z`, antecedent: P.img, behavior: P.svg, consequence: P.js,
  antecedents: [P.img, P.script], behaviors: [P.svg], consequences: [P.js], fn: 'attention', fns: ['attention'], note: P.iframe,
});
const sessionOn = (id: string, date: string): SessionData => ({
  sessionId: id, studentId: 'st1', studentName: P.img, date, time: '09:00', endTime: '09:30', activity: P.svg, notes: ALL,
  goals: [
    { goalId: 'g-art', goalName: P.img, goalType: 'ARTICULATION', data: { correct: 8, incorrect: 2, targetSound: P.script, wordList: P.img, notes: P.js, recorded: true } },
    { goalId: 'g-abc', goalName: P.svg, goalType: 'BEHAVIOR_ABC', data: { incidents: [incident(date), incident(date)], incidentCount: 2, notes: P.iframe, recorded: true } },
    { goalId: 'g-task', goalName: P.js, goalType: 'TASK_ANALYSIS', data: { steps: [{ level: 'independent' }, { level: 'verbal' }], notes: P.svg, recorded: true } },
    { goalId: 'g-items', goalName: P.entity, goalType: 'ITEM_MASTERY', data: { items: [{ label: P.img, result: 'correct' }, { label: P.svg, result: 'incorrect' }], recorded: true } },
    { goalId: 'g-gas', goalName: P.iframe, goalType: 'GOAL_ATTAINMENT_SCALE', data: { gasLevel: 1, notes: P.script, recorded: true } },
    { goalId: 'g-check', goalName: P.style, goalType: 'CUSTOM', data: { steps: [true, false, true], notes: P.img, recorded: true } },
    { goalId: 'g-rate', goalName: P.script, goalType: 'CUSTOM', data: { rating: 2, notes: P.svg, recorded: true } },
  ],
  originalGoalHeaders: goals,
}) as unknown as SessionData;
const sessions = [sessionOn('s1', '2026-10-01'), sessionOn('s2', '2026-10-08'), sessionOn('s3', '2026-10-15')];

// ---- rendering and checks ----

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render(node: React.ReactNode): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(node); });
  // Lazy goal inputs and dialogs settle over a few ticks.
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return document.body;
}

beforeEach(() => {
  studentData.value = {
    students: [student], sessions, loading: false, closeEditSessionModal: () => {}, updateSession: async () => true,
    mergeSessions: async () => true,
  };
  (window as unknown as Record<string, unknown>).__xss = undefined;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
});

const ACTIVE_TAGS = new Set(['SCRIPT', 'IFRAME', 'FRAME', 'OBJECT', 'EMBED', 'BASE', 'META', 'LINK', 'IMG', 'AUDIO', 'VIDEO', 'SOURCE']);
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background', 'srcdoc', 'srcset']);

/** Every element, attribute or URL in the tree that could run script or load something. */
function activeContent(rootEl: HTMLElement): string[] {
  const found: string[] = [];
  for (const el of [rootEl, ...rootEl.querySelectorAll('*')]) {
    if (ACTIVE_TAGS.has(el.tagName.toUpperCase())) found.push(`<${el.tagName.toLowerCase()}>`);
    // Charts write their colours into a <style> element (components/ui/chart.tsx): only the app's own CSS may be there.
    if (el.tagName.toUpperCase() === 'STYLE' && /@import|url\(|example\.invalid|<|javascript:|expression\(/i.test(el.textContent ?? '')) {
      found.push(`<style>${(el.textContent ?? '').slice(0, 40)}`);
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) found.push(`${el.tagName.toLowerCase()}[${name}]`);
      if (URL_ATTRS.has(name)) {
        const value = attr.value.replace(/[\u0000- ]/g, '').toLowerCase();
        if (/^(javascript|vbscript|data):/.test(value) || name === 'srcdoc') found.push(`${el.tagName.toLowerCase()}[${name}=${attr.value.slice(0, 40)}]`);
      }
      if (name === 'style' && /url\(|expression\(|javascript:/i.test(attr.value)) found.push(`${el.tagName.toLowerCase()}[style=${attr.value.slice(0, 40)}]`);
    }
  }
  return found;
}

function expectInert(rootEl: HTMLElement, mustShow: string[]) {
  expect(activeContent(rootEl)).toEqual([]);
  expect((window as unknown as Record<string, unknown>).__xss).toBeUndefined();
  const text = rootEl.textContent ?? '';
  // The payload is on screen as text, so the screen really displayed the hostile field.
  for (const payload of mustShow) expect(text, payload).toContain(payload);
}

describe('stored script in student data is shown as text on every screen', () => {
  it('Reports goal cards (charts, ABC tallies, item and step tables, notes)', async () => {
    const el = await render(<GoalCharts studentSessions={sessions} studentHistory={sessions} goals={goals} />);
    expectInert(el, [P.img, P.svg, P.js, P.iframe, P.script]);
  });

  it('Reports "At a glance" summary table', async () => {
    const el = await render(<GoalSummaryTable student={student} goals={goals} sessions={sessions} history={sessions} />);
    expectInert(el, [P.img, P.svg]);
    // Its in-page links only ever point at the goal cards.
    for (const a of el.querySelectorAll('a')) expect(a.getAttribute('href')).toMatch(/^#/);
  });

  it('Reports session notes', async () => {
    const el = await render(<SessionNotesCard sessions={sessions} goals={goals} studentName={P.img} filter="all" onFilterChange={() => {}} />);
    expectInert(el, [P.img, P.iframe, P.style, P.entity]);
  });

  it('the Progress Report, as printed or saved as a PDF', async () => {
    const rows = buildProgressReport({ student, goals, sessions });
    const el = await render(
      <ProgressReportDocument
        studentName={P.img}
        studentIep={student.iep}
        periodLabel={P.svg}
        sessionCount={3}
        attendance={P.js}
        goals={rows}
        settings={{ preparedBy: P.script, organization: P.iframe, reportDate: '2026-10-20', showCharts: true, showNextSteps: true, showService: false }}
        edits={{ status: {}, comment: { 'g-art': P.style, 'g-abc': P.entity } }}
        onEdit={() => {}}
      />,
    );
    expectInert(el, [P.img, P.svg, P.js, P.script, P.iframe]);
    // The editable comment holds the payload as a form value, not markup.
    const values = [...el.querySelectorAll('textarea, input')].map(f => (f as HTMLTextAreaElement).value);
    expect(values).toContain(P.style);
  });

  it('the student profile overview', async () => {
    const el = await render(<StudentOverviewCard student={student} sessions={sessions} />);
    expectInert(el, []);
  });

  it('Edit Session (session details, notes, activity and each goal\'s inputs)', async () => {
    const el = await render(<EditSessionModal sessionToEdit={sessions[0]} />);
    expectInert(el, [P.img]);
    const values = [...el.querySelectorAll('textarea, input')].map(f => (f as HTMLTextAreaElement).value);
    expect(values).toEqual(expect.arrayContaining([ALL, P.svg]));
  });

  it('Merge Sessions, which lists the sessions with their notes', async () => {
    const el = await render(<MergeSessionsDialog open sessions={sessions} onCancel={() => {}} onConfirm={async () => {}} />);
    expectInert(el, [P.img, P.svg]);
  });

  describe('the Data Entry goal card', () => {
    for (const goal of goals) {
      it(`${goal.type}${goal.customType ? ` (${goal.customType.kind})` : ''}`, async () => {
        const data = sessions[0].goals.find(g => g.goalId === goal.id)!.data;
        const el = await render(<GoalDataInputComponent goal={goal} data={data} onChange={() => {}} id={`card-${goal.id}`} studentName={P.img} studentId="st1" />);
        expectInert(el, [String(goal.name)]);
      });
    }
  });
});
