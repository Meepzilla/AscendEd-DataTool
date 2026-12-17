// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Goal, SessionData, Student } from '@/lib/types';

// Two fixes in the data provider (use-student-data.tsx):
// - Renaming a student rewrote only the student record. Sessions keep studentName, so Manage Sessions, the CSV export
//   and the name-matched CSV import kept the old name. The sessions are now renamed in the same transaction.
// - Saving an edit to a goal that was removed meanwhile (another tab) changed nothing but reported success, losing
//   the edits. It now fails with "This goal was removed".

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stored = new Map<string, unknown>();
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const KEYS = { students: 'students_u1', templates: 'templates_u1', sessions: 'sessions_u1' };
// Lists that couldn't be read: the real save refuses to write over them.
const unreadable = new Set<string>();
const writes: string[] = [];

vi.mock('@/hooks/use-data-storage', async () => {
  const { useCallback } = await import('react');
  return {
    useDataStorage: () => ({
      keys: KEYS,
      save: useCallback(async (key: string | null, data: unknown) => {
        if (!key || unreadable.has(key)) return false;
        writes.push(key);
        stored.set(key, copy(data));
        return true;
      }, []),
      read: useCallback(<T,>(key: string | null): T[] => (key ? (copy(stored.get(key)) as T[]) ?? [] : []), []),
      resetUnreadable: useCallback(() => {}, []),
      isUnreadable: useCallback(() => false, []),
      unmark: useCallback(() => {}, []),
      mark: useCallback(() => {}, []),
      hydrate: useCallback(async () => [], []),
    }),
  };
});
vi.mock('@/lib/secure-store', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/secure-store')>()),
  snapshotItemAsync: async (key: string) => copy(stored.get(key)),
  restoreItemAsync: async (key: string, snapshot: unknown) => { stored.set(key, copy(snapshot)); },
  readDurableList: async (key: string) => copy(stored.get(key)),
  isListReadFailed: () => false,
}));
vi.mock('@/lib/storage-size', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/storage-size')>()),
  requestPersistentStorage: () => {},
}));
vi.mock('@/lib/data-migrations', () => ({
  prepareLoadedData: (students: Student[], templates: unknown[]) => ({
    students, templates, templatesChanged: false, studentsChanged: false, linkedStudents: null,
  }),
}));
const auth = { currentUser: { uid: 'u1' }, loading: false };
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
const toast = vi.fn();
const toaster = { toast };
vi.mock('@/hooks/use-toast', () => ({ useToast: () => toaster }));
const errorLog = { addErrorLog: () => {} };
vi.mock('@/hooks/use-error-log', () => ({ useErrorLog: () => errorLog }));

import { StudentDataProvider, useStudentData } from '@/hooks/use-student-data';

const goal: Goal = { id: 'g1', name: 'Follow directions', type: 'DISCRETE_TRIALS', smartGoal: 'Student will follow 2-step directions.' } as Goal;
const student: Student = { id: 's1', name: 'Jonathan Smith', goals: [goal], createdAt: '2026-01-01', updatedAt: '2026-01-01', userId: 'u1', isArchived: false } as Student;
const other: Student = { ...student, id: 's2', name: 'Ava Jones', goals: [] } as Student;
const session = (id: string, studentId: string, studentName: string): SessionData =>
  ({ sessionId: id, studentId, studentName, date: '2026-03-01', goals: [], userId: 'u1' }) as unknown as SessionData;

let api: ReturnType<typeof useStudentData>;
function Probe() {
  api = useStudentData();
  return null;
}

async function mount() {
  const root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<StudentDataProvider><Probe /></StudentDataProvider>); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  expect(api.loading).toBe(false);
  return root;
}

beforeEach(() => {
  stored.clear();
  toast.mockClear();
  unreadable.clear();
  writes.length = 0;
  stored.set(KEYS.students, copy([other, student]));
  stored.set(KEYS.templates, []);
  stored.set(KEYS.sessions, copy([session('a', 's1', 'Jonathan Smith'), session('b', 's2', 'Ava Jones'), session('c', 's1', 'Jonathan Smith')]));
});

describe('renaming a student', () => {
  it('rewrites studentName on that student\'s sessions, stored and shown, and leaves others alone', async () => {
    const root = await mount();
    let ok = false;
    await act(async () => { ok = await api.updateStudent('s1', { name: 'J.S.' }); });
    expect(ok).toBe(true);
    const storedSessions = stored.get(KEYS.sessions) as SessionData[];
    expect(storedSessions.filter(s => s.studentId === 's1').map(s => s.studentName)).toEqual(['J.S.', 'J.S.']);
    expect(storedSessions.find(s => s.studentId === 's2')!.studentName).toBe('Ava Jones');
    expect(api.sessions.filter(s => s.studentId === 's1').every(s => s.studentName === 'J.S.')).toBe(true);
    expect((stored.get(KEYS.students) as Student[]).find(s => s.id === 's1')!.name).toBe('J.S.');
    act(() => root.unmount());
  });

  it('still works when the goal templates list is damaged (only students and sessions are written)', async () => {
    const root = await mount();
    unreadable.add(KEYS.templates);
    writes.length = 0;
    let ok = false;
    await act(async () => { ok = await api.updateStudent('s1', { name: 'J.S.' }); });
    expect(ok).toBe(true);
    expect(writes.sort()).toEqual([KEYS.sessions, KEYS.students].sort());
    expect((stored.get(KEYS.students) as Student[]).find(s => s.id === 's1')!.name).toBe('J.S.');
    expect((stored.get(KEYS.sessions) as SessionData[]).filter(s => s.studentId === 's1').map(s => s.studentName)).toEqual(['J.S.', 'J.S.']);
    expect(api.students.find(s => s.id === 's1')!.name).toBe('J.S.');
    act(() => root.unmount());
  });

  it('rolls the students back when the sessions can\'t be written, so the two stay in step', async () => {
    const root = await mount();
    const before = JSON.stringify(stored.get(KEYS.students));
    unreadable.add(KEYS.sessions);
    let ok = true;
    await act(async () => { ok = await api.updateStudent('s1', { name: 'J.S.' }); });
    expect(ok).toBe(false);
    expect(JSON.stringify(stored.get(KEYS.students))).toBe(before);
    expect(api.students.find(s => s.id === 's1')!.name).toBe('Jonathan Smith');
    act(() => root.unmount());
  });

  it('keeps sessions as they are when the name does not change', async () => {
    const root = await mount();
    const before = JSON.stringify(stored.get(KEYS.sessions));
    await act(async () => { await api.updateStudent('s1', { isArchived: true }); });
    expect(JSON.stringify(stored.get(KEYS.sessions))).toBe(before);
    act(() => root.unmount());
  });
});

describe('duplicating a goal', () => {
  it('stores a copy right after the original and returns it; sessions are untouched', async () => {
    const root = await mount();
    const sessionsBefore = JSON.stringify(stored.get(KEYS.sessions));
    let copy: Goal | null = null;
    await act(async () => { copy = await api.duplicateStudentGoal('s1', 'g1'); });
    const goals = (stored.get(KEYS.students) as Student[]).find(s => s.id === 's1')!.goals;
    expect(goals.map(g => g.name)).toEqual(['Follow directions', 'Follow directions (copy)']);
    expect(copy).toMatchObject({ id: goals[1].id, name: 'Follow directions (copy)' });
    expect(goals[1].id).not.toBe('g1');
    expect(JSON.stringify(stored.get(KEYS.sessions))).toBe(sessionsBefore);
    act(() => root.unmount());
  });

  it('returns null for a goal that is not there', async () => {
    const root = await mount();
    let copy: Goal | null = {} as Goal;
    await act(async () => { copy = await api.duplicateStudentGoal('s1', 'missing'); });
    expect(copy).toBeNull();
    act(() => root.unmount());
  });
});

describe('updating a goal that was removed meanwhile', () => {
  it('returns false and says the goal was removed instead of reporting success', async () => {
    const root = await mount();
    await act(async () => { await api.removeGoalFromStudent('s1', 'g1'); });
    toast.mockClear();
    let ok = true;
    await act(async () => { ok = await api.updateStudentGoal('s1', 'g1', { name: 'Edited name' }); });
    expect(ok).toBe(false);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toMatchObject({ variant: 'destructive', description: expect.stringContaining('This goal was removed') });
    expect((stored.get(KEYS.students) as Student[]).find(s => s.id === 's1')!.goals).toEqual([]);
    act(() => root.unmount());
  });

  it('still updates a goal that is there, applying a function of the stored goal', async () => {
    const root = await mount();
    let ok = false;
    await act(async () => { ok = await api.updateStudentGoal('s1', 'g1', current => ({ name: `${current.name} (edited)` }), { quiet: true }); });
    expect(ok).toBe(true);
    expect(toast).not.toHaveBeenCalled();
    expect((stored.get(KEYS.students) as Student[]).find(s => s.id === 's1')!.goals[0].name).toBe('Follow directions (edited)');
    act(() => root.unmount());
  });

  it('writes nothing when the function says there is no change (null), and reports it as not failed', async () => {
    const root = await mount();
    const before = JSON.stringify(stored.get(KEYS.students));
    writes.length = 0;
    let ok = false;
    await act(async () => { ok = await api.updateStudentGoal('s1', 'g1', () => null, { quiet: true }); });
    expect(ok).toBe(true);
    expect(writes).toEqual([]);
    expect(JSON.stringify(stored.get(KEYS.students))).toBe(before);
    act(() => root.unmount());
  });
});

describe('updating a template with no change', () => {
  it('writes nothing when the function returns null, and still writes a real change', async () => {
    stored.set(KEYS.templates, [{ id: 't1', name: 'Template one', type: 'DISCRETE_TRIALS', smartGoalPrompt: 'Follow directions.', isDefault: false }]);
    const root = await mount();
    writes.length = 0;
    let ok = false;
    await act(async () => { ok = await api.updateGoalTemplate('t1', () => null, { quiet: true }); });
    expect(ok).toBe(true);
    expect(writes).toEqual([]);
    await act(async () => { ok = await api.updateGoalTemplate('t1', current => ({ name: `${current.name} (edited)` }), { quiet: true }); });
    expect(ok).toBe(true);
    expect(writes).toEqual([KEYS.templates]);
    expect((stored.get(KEYS.templates) as { name: string }[])[0].name).toBe('Template one (edited)');
    act(() => root.unmount());
  });
});

describe('deleting students and importing sessions with damaged goal templates', () => {
  it('deleteStudent still works when the goal templates list is damaged (writes only students and sessions)', async () => {
    const root = await mount();
    unreadable.add(KEYS.templates);
    writes.length = 0;
    let ok = false;
    await act(async () => { ok = await api.deleteStudent('s1'); });
    expect(ok).toBe(true);
    expect(writes.sort()).toEqual([KEYS.sessions, KEYS.students].sort());
    expect((stored.get(KEYS.students) as Student[]).map(s => s.id)).toEqual(['s2']);
    expect((stored.get(KEYS.sessions) as SessionData[]).map(s => s.sessionId)).toEqual(['b']);
    act(() => root.unmount());
  });

  it('deleteStudents still works when the goal templates list is damaged (writes only students and sessions)', async () => {
    const root = await mount();
    unreadable.add(KEYS.templates);
    writes.length = 0;
    let ok = false;
    await act(async () => { ok = await api.deleteStudents(['s1']); });
    expect(ok).toBe(true);
    expect(writes.sort()).toEqual([KEYS.sessions, KEYS.students].sort());
    expect((stored.get(KEYS.students) as Student[]).map(s => s.id)).toEqual(['s2']);
    expect((stored.get(KEYS.sessions) as SessionData[]).map(s => s.sessionId)).toEqual(['b']);
    act(() => root.unmount());
  });

  it('importSessions still works when the goal templates list is damaged (writes only the lists it changes)', async () => {
    const root = await mount();
    unreadable.add(KEYS.templates);
    writes.length = 0;
    let newCount = 0;
    await act(async () => {
      const res = await api.importSessions([importedSession('imported-1')]);
      newCount = res.newCount;
    });
    expect(newCount).toBe(1);
    // The session's goal is already on the student, so no goal is added and the students list isn't written.
    expect(writes).toEqual([KEYS.sessions]);
    expect((stored.get(KEYS.sessions) as SessionData[]).some(s => s.sessionId === 'imported-1')).toBe(true);
    act(() => root.unmount());
  });
});

const importedSession = (sourceSessionId: string, goalId = 'g1', goalName = 'Follow directions') => ({
  studentId: 's1',
  studentName: 'Jonathan Smith',
  date: '2026-04-01',
  time: '10:00',
  activity: 'Reading',
  notes: '',
  goals: [{ goalId, goalName, goalType: 'DISCRETE_TRIALS' as const, data: { trials: ['correct'] } }],
  originalGoalHeaders: [],
  sourceSessionId,
});

describe('importing sessions that add no goals', () => {
  it('writes only the sessions, so a damaged students list does not block the import', async () => {
    const root = await mount();
    const studentsBefore = JSON.stringify(stored.get(KEYS.students));
    unreadable.add(KEYS.students);
    writes.length = 0;
    let res: Awaited<ReturnType<typeof api.importSessions>> | undefined;
    await act(async () => { res = await api.importSessions([importedSession('imported-2')]); });
    expect(res).toMatchObject({ newCount: 1, addedGoalCount: 0 });
    expect(writes).toEqual([KEYS.sessions]);
    expect(JSON.stringify(stored.get(KEYS.students))).toBe(studentsBefore);
    expect(api.sessions.some(s => s.sessionId === 'imported-2')).toBe(true);
    act(() => root.unmount());
  });

  it('still writes the students and sessions together when the import adds a goal', async () => {
    const root = await mount();
    writes.length = 0;
    let res: Awaited<ReturnType<typeof api.importSessions>> | undefined;
    await act(async () => { res = await api.importSessions([importedSession('imported-3', 'g-new', 'Answer wh- questions')]); });
    expect(res).toMatchObject({ newCount: 1, addedGoalCount: 1 });
    expect(writes.sort()).toEqual([KEYS.sessions, KEYS.students].sort());
    expect((stored.get(KEYS.students) as Student[]).find(s => s.id === 's1')!.goals.map(g => g.name)).toContain('Answer wh- questions');
    act(() => root.unmount());
  });
});

describe('updating a goal with its sessions (counts converted to trials)', () => {
  const countGoal: Goal = { id: 'g2', name: 'Requests', type: 'BEHAVIOR_FREQUENCY', smartGoal: 'Request a break.' } as Goal;
  const counted = (id: string, count: number): SessionData => ({
    sessionId: id, studentId: 's1', studentName: 'Jonathan Smith', date: '2026-03-01', userId: 'u1', originalGoalHeaders: [countGoal],
    goals: [{ goalId: 'g2', goalName: 'Requests', goalType: 'BEHAVIOR_FREQUENCY', data: { count, recorded: true } }],
  }) as unknown as SessionData;
  beforeEach(() => {
    stored.set(KEYS.students, copy([other, { ...student, goals: [goal, countGoal] }]));
    stored.set(KEYS.sessions, copy([counted('x', 3), session('b', 's2', 'Ava Jones')]));
  });

  it('stores the new method and the converted sessions together', async () => {
    const { sessionWithCountsAsTrials } = await import('@/lib/count-to-trials');
    const root = await mount();
    let ok = false;
    await act(async () => { ok = await api.updateStudentGoal('s1', 'g2', { dataCaptureType: 'COMMUNICATION_OPPORTUNITIES' }, { sessions: sessionWithCountsAsTrials }); });
    expect(ok).toBe(true);
    const saved = (stored.get(KEYS.sessions) as SessionData[]).find(s => s.sessionId === 'x')!;
    expect(saved.goals[0].data).toMatchObject({ count: 3, numberOfTrials: 3, trials: ['correct', 'correct', 'correct'] });
    expect(saved.originalGoalHeaders[0]).toMatchObject({ id: 'g2', dataCaptureType: 'COMMUNICATION_OPPORTUNITIES' });
    expect((stored.get(KEYS.students) as Student[]).find(s => s.id === 's1')!.goals[1].dataCaptureType).toBe('COMMUNICATION_OPPORTUNITIES');
    expect(api.sessions.find(s => s.sessionId === 'x')!.goals[0].data.trials).toHaveLength(3);
    act(() => root.unmount());
  });

  it('changes neither when the sessions can\'t be written', async () => {
    const { sessionWithCountsAsTrials } = await import('@/lib/count-to-trials');
    const root = await mount();
    const before = JSON.stringify(stored.get(KEYS.students));
    unreadable.add(KEYS.sessions);
    let ok = true;
    await act(async () => { ok = await api.updateStudentGoal('s1', 'g2', { dataCaptureType: 'COMMUNICATION_OPPORTUNITIES' }, { sessions: sessionWithCountsAsTrials }); });
    expect(ok).toBe(false);
    expect(JSON.stringify(stored.get(KEYS.students))).toBe(before);
    expect(api.students.find(s => s.id === 's1')!.goals[1].dataCaptureType).toBeUndefined();
    act(() => root.unmount());
  });
});
