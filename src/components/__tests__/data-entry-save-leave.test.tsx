// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Leaving Data Entry while Save All is still writing. Each save keeps the student's entry in the stored draft until
// it lands, so closing the app mid-save loses nothing. When the screen was left before the saves landed, the entries
// stayed in the draft although their sessions were saved: reopening Data Entry brought them back as unsaved work,
// and saving them again made duplicate sessions. A saved entry now leaves the draft even with the screen gone; one
// whose save failed stays, to be saved again.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const goal = { id: 'g1', name: 'Goal', type: 'ARTICULATION', smartGoal: 'Student will do it.' };
const students = [
  { id: 'ava', name: 'Ava', goals: [goal] },
  { id: 'ben', name: 'Ben', goals: [{ ...goal, id: 'g2' }] },
];

// Each save waits until the test says how it went (true: stored, false: storage full).
let pendingSaves: ((saved: boolean) => void)[] = [];
const heldSave = (session: { studentId: string }) =>
  new Promise(resolve => { pendingSaves.push(saved => resolve(saved ? { ...session, sessionId: `s-${session.studentId}` } : null)); });
const addSession = vi.fn(heldSave);

vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({
    students, studentFromContext: null, openEditStudentModal: () => {}, openAddStudentModal: () => {}, addSession, addErrorLog: () => {},
  }),
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ currentUser: { uid: 'u1' } }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => {} }), useSearchParams: () => new URLSearchParams() }));
// The save bar is where Save All is tapped: the test calls it directly.
let saveBar: { onSaveAll: () => Promise<void> } | null = null;
vi.mock('@/components/data-entry/DataEntrySaveBar', () => ({ default: (props: { onSaveAll: () => Promise<void> }) => { saveBar = props; return null; } }));
vi.mock('@/components/data-entry/DataEntryHeaderCard', () => ({ default: () => null }));
vi.mock('@/components/data-entry/StudentCardsList', () => ({ default: () => null }));
vi.mock('@/components/data-entry/GoalFocusManager', () => ({ default: () => null }));
vi.mock('@/components/data-entry/AccessLockDialog', () => ({ default: () => null }));
vi.mock('@/components/modals/selection-modal', () => ({ default: () => null }));
vi.mock('@/components/student-groups/LoadGroupMenu', () => ({ default: () => null }));
vi.mock('@/hooks/use-data-entry-layout', () => ({
  useDataEntryLayout: () => ({
    rootRef: { current: null }, headerRef: { current: null }, cardsRegionRef: { current: null }, saveBarRef: { current: null },
    viewportProbeRef: { current: null }, cardScroll: { left: false, right: false }, scrollCards: () => {},
  }),
}));
vi.mock('@/components/ui/scroll-area', () => ({ ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, ScrollBar: () => null }));

import DataEntryContent from '@/components/data-entry/DataEntryContent';

const DRAFT_KEY = 'ascended_data_entry_draft_v1_u1';
const storedDraft = () => JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');

let root: Root | null = null;
const open = () => {
  root = createRoot(document.createElement('div'));
  act(() => root!.render(<DataEntryContent />));
};
const leave = () => {
  act(() => root!.unmount());
  root = null;
};
/** Lets the save loop move on to the next save. */
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

beforeEach(() => {
  localStorage.clear();
  addSession.mockClear();
  addSession.mockImplementation(heldSave);
  pendingSaves = [];
  saveBar = null;
  // Unsaved work for two students, from earlier today.
  localStorage.setItem(DRAFT_KEY, JSON.stringify({
    savedAt: new Date().toISOString(), sessionDate: new Date().toISOString(), sessionTime: '09:00', sessionEndTime: '09:30',
    selectedStudentIds: ['ava', 'ben'], focusedStudentSlotIndex: 0, focusedGoalIndexByStudentId: {},
    isStudentAccessLocked: false, isHeaderCardCollapsed: false,
    students: {
      ava: { activity: 'Cards', notes: '', goalData: { g1: { correct: 3, incorrect: 1, approximate: 0, recorded: true } } },
      ben: { activity: 'Game', notes: '', goalData: { g2: { correct: 2, incorrect: 0, approximate: 0, recorded: true } } },
    },
  }));
});
afterEach(() => {
  if (root) leave();
});

/** Opens Data Entry, starts Save All and leaves the page before any save has landed. Save All's promise comes back
 * in an object: returned as is, awaiting this would wait for the saves the test hasn't let land yet. */
async function saveAllThenLeave(): Promise<{ saving: Promise<void> }> {
  open();
  let saving!: Promise<void>;
  await act(async () => { saving = saveBar!.onSaveAll(); await Promise.resolve(); });
  expect(addSession).toHaveBeenCalledTimes(1);
  leave();
  return { saving };
}

describe('leaving Data Entry while Save All is still saving', () => {
  it('takes the saved entries out of the draft, so reopening does not save them again', async () => {
    const { saving } = await saveAllThenLeave();
    pendingSaves.shift()!(true);
    await settle();
    pendingSaves.shift()!(true);
    await saving;
    expect(addSession).toHaveBeenCalledTimes(2);

    // Both sessions are stored, and the draft no longer holds them.
    expect(storedDraft().students).toEqual({});

    // Back in Data Entry, Save All has nothing to save: no duplicate sessions.
    open();
    await act(async () => { await saveBar!.onSaveAll(); });
    expect(addSession).toHaveBeenCalledTimes(2);
  });

  it('keeps an entry whose save failed in the draft, to be saved again', async () => {
    const { saving } = await saveAllThenLeave();
    pendingSaves.shift()!(true); // Ava's session is stored
    await settle();
    pendingSaves.shift()!(false); // Ben's couldn't be (storage full)
    await saving;

    const draft = storedDraft();
    expect(Object.keys(draft.students)).toEqual(['ben']);
    expect(draft.students.ben.goalData.g2.correct).toBe(2);

    // Reopening brings back only Ben's entry, and Save All saves just that one.
    open();
    addSession.mockImplementation(session => Promise.resolve({ ...session, sessionId: 'again' }));
    await act(async () => { await saveBar!.onSaveAll(); });
    expect(addSession).toHaveBeenCalledTimes(3);
    expect(addSession.mock.calls[2][0].studentId).toBe('ben');
  });

  it('reopened before the saves land, waits for them instead of saving the entries again', async () => {
    const { saving } = await saveAllThenLeave();
    // Back in Data Entry while both saves are still running: the entries being saved are not unsaved work here.
    open();
    await act(async () => { await saveBar!.onSaveAll(); });
    expect(addSession).toHaveBeenCalledTimes(1);
    // The entries stay in the draft until their saves land (closing the app now loses nothing).
    expect(Object.keys(storedDraft().students).sort()).toEqual(['ava', 'ben']);

    pendingSaves.shift()!(true);
    await settle();
    pendingSaves.shift()!(true);
    await saving;
    await settle();
    expect(addSession).toHaveBeenCalledTimes(2);
    expect(storedDraft().students).toEqual({});

    // Save All on the reopened screen has nothing left to save: no duplicate sessions.
    await act(async () => { await saveBar!.onSaveAll(); });
    expect(addSession).toHaveBeenCalledTimes(2);
  });

  it('reopened before the saves land, puts back an entry whose save failed', async () => {
    const { saving } = await saveAllThenLeave();
    open();
    pendingSaves.shift()!(true); // Ava's session is stored
    await settle();
    pendingSaves.shift()!(false); // Ben's couldn't be
    await saving;
    await settle();
    expect(Object.keys(storedDraft().students)).toEqual(['ben']);

    addSession.mockImplementation(session => Promise.resolve({ ...session, sessionId: 'again' }));
    await act(async () => { await saveBar!.onSaveAll(); });
    expect(addSession).toHaveBeenCalledTimes(3);
    expect(addSession.mock.calls[2][0].studentId).toBe('ben');
  });
});
