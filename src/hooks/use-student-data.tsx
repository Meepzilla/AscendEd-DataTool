
'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useAuth } from './use-auth';
import { useToast as useShadcnToast } from "@/hooks/use-toast";
import { useErrorLog } from './use-error-log';
import type { Student, Goal, GoalTemplate, SessionData } from '@/lib/types';
import { useModalState } from './use-modal-state';
import { useDataStorage } from './use-data-storage';
import { goalFromTemplate, hasTemplateGoal, recordRecentTemplates } from '@/lib/goal-templates';
import { duplicateGoal, goalsWithAdded, goalsWithDuplicate, goalsWithUpdated, goalsWithout, withStudentGoals } from '@/lib/goal-changes';
import { generateUUID } from '@/lib/helpers';
import * as secureStore from '@/lib/secure-store';
import { byDateDesc, byName, hydrateLists, readList } from '@/lib/data-store';
import { requestPersistentStorage } from '@/lib/storage-size';
import { coalesce } from '@/lib/coalesce';
import { DATA_CHANGED_CHANNEL, isMainListStorageKey, isOwnDataChangedMessage, postDataChanged, runListTransactionAsync, type AsyncListTransactionStore, type MainListKey } from '@/lib/data-transaction';
import type { ImportedSession } from '@/lib/session-import';
import type { AppBackup, ParsedBackup, RestoreMode, RestoreSummary } from '@/lib/backup';
import type { ImportStudent } from '@/lib/student-import';
import { visibleTemplates, deletedBuiltInTemplates as listDeletedBuiltIns, restoreBuiltInTemplates as restoreBuiltInList } from '@/lib/builtin-goals';
// Static import (6.7 KB, no Zod) ensures comm-functions.ts registers its loader on every route
// (Reports, Progress Report, Profiles, Dashboard), not just Data Entry and Settings.
import { loadCustomCommFunctions } from '@/lib/comm-functions';

// All student data for the app (students, goal templates, sessions) and the actions that change it. Storage
// lives in use-data-storage.ts and lib/data-store.ts; what happens on load, import and restore is worked out in
// lib/data-migrations.ts, lib/session-import.ts and lib/restore.ts (plain functions, unit tested) and loaded on
// demand so heavy parsers, Zod schemas and the 653 KB goal bank stay out of the root layout bundle.

interface StudentDataContextType {
  students: Student[];
  goalTemplates: GoalTemplate[];
  /** Built-in templates the user deleted (Settings → Built-in goals restores them). */
  deletedBuiltInTemplates: GoalTemplate[];
  restoreBuiltInTemplates: (templateIds: string[]) => Promise<void>;
  sessions: SessionData[];
  currentUser: any;
  selectedStudent: Student | null;
  setSelectedStudent: (student: Student | null) => void;
  studentFromContext: Student | null;
  loading: boolean;
  sessionsLoading: boolean;
  error: Error | null;
  addErrorLog: (log: any) => void;

  /** `quiet`: no "added" message (the caller shows its own). */
  addStudent: (name: string, options?: { quiet?: boolean }) => Promise<Student | null>;
  /** False when it wasn't saved (the error was shown). The same for the goal and template actions below. */
  updateStudent: (studentId: string, data: Partial<Student>) => Promise<boolean>;
  deleteStudent: (studentId: string) => Promise<boolean>;
  deleteStudents: (studentIds: string[]) => Promise<boolean>;
  /** Adds and updates students from a spreadsheet in one save. Null when it couldn't be saved (the error was shown). */
  importStudents: (students: ImportStudent[]) => Promise<{ added: number; updated: number; goals: number } | null>;
  /** Adds one goal, or several in one save. */
  assignGoalToStudent: (studentId: string, goal: Goal | Goal[]) => Promise<boolean>;
  removeGoalFromStudent: (studentId: string, goalId: string) => Promise<boolean>;
  /** Adds a copy of one of the student's goals right after it (duplicateGoal); resolves to the copy, or null. */
  duplicateStudentGoal: (studentId: string, goalId: string) => Promise<Goal | null>;
  /**
   * `data` may be a function of the goal as it is stored when the change is written (not as it was rendered), for
   * changes worked out from the goal itself; it returns null when the stored goal needs no change, and then nothing
   * is written (no updatedAt bump, no message) and true is returned (the caller knows it returned null). False when
   * the student or goal is gone or the save failed. `quiet`: no success or "not found" message (the caller reports
   * the result; a storage error is still shown).
   */
  updateStudentGoal: (
    studentId: string,
    goalId: string,
    updatedGoalData: Partial<Goal> | ((current: Goal) => Partial<Goal> | null),
    options?: {
      quiet?: boolean;
      /**
       * Rewrites each of the student's sessions with the goal as saved (e.g. its counts converted to trials when
       * the data capture method changes). The goal and the sessions are stored in one transaction.
       */
      sessions?: (session: SessionData, goal: Goal) => SessionData;
    },
  ) => Promise<boolean>;

  addGoalTemplate: (templateData: Omit<GoalTemplate, 'id' | 'createdAt' | 'userId' | 'isDefault'>) => Promise<GoalTemplate | null>;
  /** `data` and `quiet` as for updateStudentGoal. */
  updateGoalTemplate: (
    templateId: string,
    data: Partial<GoalTemplate> | ((current: GoalTemplate) => Partial<GoalTemplate> | null),
    options?: { quiet?: boolean },
  ) => Promise<boolean>;
  deleteGoalTemplate: (templateId: string) => Promise<void>;
  /** Archives several templates in one save (hidden from pickers; goals already assigned are kept). */
  archiveGoalTemplates: (templateIds: string[]) => Promise<void>;
  /** Gives each listed student a goal from the template, skipping students who already have it. */
  assignTemplateToStudents: (template: GoalTemplate, studentIds: string[]) => Promise<{ assigned: number; skipped: number }>;

  addSession: (sessionData: Omit<SessionData, 'sessionId'>) => Promise<SessionData | null>;
  /** False when it couldn't be saved (the error was shown). */
  updateSession: (sessionId: string, data: Partial<SessionData>) => Promise<boolean>;
  deleteSession: (sessionId: string) => Promise<void>;
  /** Merges sessions saved in parts into one (session-merge.ts); false when they can't be merged or saving failed. */
  mergeSessionRecords: (sessionIds: string[]) => Promise<boolean>;
  getSessionsForStudent: (studentId: string) => SessionData[];
  importSessions: (sessionsToImport: ImportedSession[]) => Promise<{ newCount: number; duplicateCount: number; unmatchedCount: number; addedGoalCount: number }>;
  exportBackup: () => Promise<AppBackup>;
  restoreBackup: (backup: AppBackup, mode: RestoreMode) => Promise<RestoreSummary>;

  // Modal State & Actions
  isAddStudentModalOpen: boolean;
  openAddStudentModal: () => void;
  closeAddStudentModal: () => void;
  editingStudent: Student | null;
  openEditStudentModal: (student: Student) => void;
  closeEditStudentModal: () => void;
  deletingStudent: { item: Student | GoalTemplate | SessionData | null, type: 'student' | 'goalTemplate' | 'session' } | null;
  openDeleteConfirmationModal: (item: Student | GoalTemplate | SessionData, type: 'student' | 'goalTemplate' | 'session') => void;
  closeDeleteConfirmationModal: () => void;
  deletingAssignedGoal: { studentId: string; goal: Goal } | null;
  openDeleteAssignedGoalConfirmationModal: (studentId: string, goal: Goal) => void;
  closeDeleteAssignedGoalConfirmationModal: () => void;
  isAddGoalTemplateModalOpen: boolean;
  openAddGoalTemplateModal: (initialPrompt?: string) => void;
  closeAddGoalTemplateModal: () => void;
  addGoalTemplateInitialPrompt: string | null;
  editingGoalTemplate: GoalTemplate | null;
  openEditGoalTemplateModal: (template: GoalTemplate) => void;
  closeEditGoalTemplateModal: () => void;
  editingSession: SessionData | null;
  openEditSessionModal: (session: SessionData) => void;
  closeEditSessionModal: () => void;
  deletingSession: SessionData | null;
  openDeleteSessionModal: (session: SessionData | null) => void; 
  closeDeleteSessionModal: () => void;
  editingAssignedGoal: { studentId: string; goal: Goal } | null;
  openEditAssignedGoalModal: (studentId: string, goal: Goal) => void;
  closeEditAssignedGoalModal: () => void;
}

const StudentDataContext = createContext<StudentDataContextType | undefined>(undefined);


export const StudentDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, loading: authLoading } = useAuth();
  const { toast } = useShadcnToast();
  const { addErrorLog } = useErrorLog();

  const [students, setStudents] = useState<Student[]>([]);
  // Every stored template, including built-in ones the user deleted (see builtin-goals.ts).
  const [templateList, setTemplateList] = useState<GoalTemplate[]>([]);
  const goalTemplates = useMemo(() => visibleTemplates(templateList), [templateList]);
  const deletedBuiltInTemplates = useMemo(() => listDeletedBuiltIns(templateList), [templateList]);
  const [sessions, setSessions] = useState<SessionData[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  
  const modalState = useModalState();

  const studentFromContext = useMemo(() => {
    if (!selectedStudent || students.length === 0) return null;
    return students.find(s => s.id === selectedStudent.id) || null;
  }, [selectedStudent, students]);

  // --- Start Data Actions ---
  //
  // Every change reads the latest records from refs (not the values captured when the callback was made),
  // so changes made one after another, like Save All saving several sessions in a loop, all keep each other.
  // Each change is written to storage first — the save resolves only after the write has landed in
  // durable storage and read back — and only then shown: if the device's storage is full, nothing is
  // changed, an error is shown, and the action reports that it failed.

  const studentsRef = useRef<Student[]>([]);
  const templatesRef = useRef<GoalTemplate[]>([]);
  const sessionsRef = useRef<SessionData[]>([]);

  // Changes run one at a time. Each builds its new list from the refs and then awaits the write, so a second change
  // started while the first was still being written used to build from the list without the first, and its write
  // then dropped it (while both reported success): a missed session recorded during a save, two quick goal changes.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const oneAtATime = useCallback(<A extends unknown[], R,>(action: (...args: A) => Promise<R>) => (...args: A): Promise<R> => {
    const run = queueRef.current.then(() => action(...args));
    queueRef.current = run.catch(() => undefined);
    return run;
  }, []);
  const { keys, save: saveToLocal, read: readStored, resetUnreadable, isUnreadable, unmark, mark, hydrate } = useDataStorage(currentUser?.uid);
  const { students: studentsKey, templates: templatesKey, sessions: sessionsKey } = keys;

  /** Stores a new list and, only if that worked, shows it. */
  const commitStudents = useCallback(async (next: Student[]) => {
    if (!(await saveToLocal(studentsKey, next))) return false;
    studentsRef.current = next;
    setStudents(next);
    postDataChanged();
    return true;
  }, [saveToLocal, studentsKey]);
  const commitTemplates = useCallback(async (next: GoalTemplate[]) => {
    if (!(await saveToLocal(templatesKey, next))) return false;
    templatesRef.current = next;
    setTemplateList(next);
    postDataChanged();
    return true;
  }, [saveToLocal, templatesKey]);
  const commitSessions = useCallback(async (next: SessionData[]) => {
    if (!(await saveToLocal(sessionsKey, next))) return false;
    sessionsRef.current = next;
    setSessions(next);
    postDataChanged();
    return true;
  }, [saveToLocal, sessionsKey]);

  /**
   * Writes all three lists as one transaction (see data-transaction.ts): every list is
   * written, read back from durable storage, and on any failure all three are rolled back to what was
   * stored. Only when it returns true may the caller show the new lists. The save
   * itself already shows the error when storage is full.
   *
   * `only`: the lists the change touches. The others are left alone (not written, read back or rolled back), so a
   * change that doesn't touch a damaged list (which the save refuses to write over) still goes ahead; the lists
   * that are written stay all-or-nothing. `next` must then hold the others unchanged.
   */
  const applyTransaction = useCallback(async (
    next: { students: Student[]; goalTemplates: GoalTemplate[]; sessions: SessionData[] },
    only?: MainListKey[],
  ) => {
    const keyOf: Record<MainListKey, string | null> = { students: studentsKey, goalTemplates: templatesKey, sessions: sessionsKey };
    const skip = (key: MainListKey) => !!only && !only.includes(key);
    const store: AsyncListTransactionStore = {
      snapshot: key => (!skip(key) && keyOf[key] ? secureStore.snapshotItemAsync(keyOf[key]!) : null),
      restore: async (key, snapshot) => { if (!skip(key) && keyOf[key]) await secureStore.restoreItemAsync(keyOf[key]!, snapshot as secureStore.ItemSnapshot); },
      write: async (key, value) => (skip(key) ? true : saveToLocal(keyOf[key], value)),
      read: async key => {
        // A list left alone is not read back: it was not written, and it may be one that can't be read.
        if (skip(key)) return next[key];
        const value = keyOf[key] ? await secureStore.readDurableList(keyOf[key]!) : undefined;
        return value === undefined ? null : value;
      },
    };
    return runListTransactionAsync({ store, next });
  }, [studentsKey, templatesKey, sessionsKey, saveToLocal]);

  /** Shows transaction results in state, after applyTransaction said they are stored. */
  const applyListsQuiet = useCallback((next: { students: Student[]; goalTemplates: GoalTemplate[]; sessions: SessionData[] }) => {
    studentsRef.current = next.students;
    templatesRef.current = next.goalTemplates;
    sessionsRef.current = next.sessions;
    setStudents(next.students);
    setTemplateList(next.goalTemplates);
    setSessions(next.sessions);
  }, []);

  /** applyListsQuiet, plus telling other tabs the data changed (a reload from another tab must not re-post). */
  const applyLists = useCallback((next: { students: Student[]; goalTemplates: GoalTemplate[]; sessions: SessionData[] }) => {
    applyListsQuiet(next);
    postDataChanged();
  }, [applyListsQuiet]);

  const addStudent = useCallback(async (name: string, options?: { quiet?: boolean }) => {
    if (!currentUser) return null;
    const newStudent: Omit<Student, 'id'> = { name, goals: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), userId: currentUser.uid, isArchived: false };
    const studentWithId = { ...newStudent, id: generateUUID()};
    if (!(await commitStudents([...studentsRef.current, studentWithId].sort(byName)))) return null;
    if (!options?.quiet) toast({ title: "Success", description: `Student "${name}" added.` });
    return studentWithId;
  }, [currentUser, toast, commitStudents]);

  const updateStudent = useCallback(async (studentId: string, data: Partial<Student>): Promise<boolean> => {
      if (!currentUser) return false;
      if (!studentsRef.current.some(s => s.id === studentId)) {
        // Deleted meanwhile (another tab): say so instead of reporting an update that changed nothing.
        toast({ title: "Error", description: "Student not found.", variant: "destructive" });
        return false;
      }
      const updatedData = { ...data, updatedAt: new Date().toISOString() };
      const nextStudents = studentsRef.current.map(s => s.id === studentId ? { ...s, ...updatedData } : s).sort(byName);
      // Sessions keep the student's name (Manage Sessions, session details, CSV export and the name-matched CSV
      // import read it), so a rename rewrites it on their sessions in the same transaction as the student.
      const newName = typeof data.name === 'string' ? data.name : undefined;
      const renamesSessions = newName !== undefined
        && sessionsRef.current.some(s => s.studentId === studentId && s.studentName !== newName);
      if (renamesSessions) {
        const next = {
          students: nextStudents,
          goalTemplates: templatesRef.current,
          sessions: sessionsRef.current.map(s => (s.studentId === studentId && s.studentName !== newName ? { ...s, studentName: newName } : s)),
        };
        // Only the two lists the rename changes are written: a damaged templates list mustn't block it (it can't be
        // written over, so writing it unchanged would fail the whole rename).
        if (!(await applyTransaction(next, ['students', 'sessions']))) return false;
        applyLists(next);
      } else if (!(await commitStudents(nextStudents))) {
        return false;
      }
      toast({ title: "Success", description: "Student updated." });
      return true;
  }, [currentUser, toast, commitStudents, applyTransaction, applyLists]);

  /**
   * Writes one student's goals, worked out from the ref-backed records at the moment of the
   * write and stored in the same commit (returning whether it was stored). Goal changes go
   * through here rather than updateStudent with a goals list built earlier: a list built from
   * a rendered snapshot goes stale as soon as another change lands, and writing it back would
   * silently undo that change. False when the student isn't there or the save failed; the
   * save itself shows the storage error, and the caller shows the success message.
   */
  const commitStudentGoals = useCallback(async (
    studentId: string,
    change: (goals: Goal[]) => Goal[],
    updatedAt: string,
  ): Promise<boolean> => {
    const next = withStudentGoals(studentsRef.current, studentId, change, updatedAt);
    if (!next) return false;
    return commitStudents(next.sort(byName));
  }, [commitStudents]);

  const deleteStudent = useCallback(async (studentId: string): Promise<boolean> => {
    if (!currentUser) return false;
    const next = {
      students: studentsRef.current.filter(s => s.id !== studentId),
      goalTemplates: templatesRef.current,
      sessions: sessionsRef.current.filter(s => s.studentId !== studentId),
    };
    // One transaction: a quota failure part way must not leave the sessions deleted
    // while the student remains (or the other way round). Only students and sessions are written so a damaged
    // goal templates list doesn't block deleting a student.
    if (!(await applyTransaction(next, ['students', 'sessions']))) return false;
    applyLists(next);
    // A deleted student no longer shows in the sidebar's progress panel (as with deleting several).
    setSelectedStudent(prev => (prev?.id === studentId ? null : prev));
    toast({ title: "Success", description: "Student and sessions deleted." });
    return true;
  }, [currentUser, toast, applyTransaction, applyLists]);

  /** Deletes several students and all their sessions at once (end-of-year clean-up). Returns whether it worked. */
  const deleteStudents = useCallback(async (studentIds: string[]): Promise<boolean> => {
    if (!currentUser || studentIds.length === 0) return false;
    const ids = new Set(studentIds);
    const next = {
      students: studentsRef.current.filter(s => !ids.has(s.id)),
      goalTemplates: templatesRef.current,
      sessions: sessionsRef.current.filter(s => !ids.has(s.studentId)),
    };
    if (!(await applyTransaction(next, ['students', 'sessions']))) return false;
    applyLists(next);
    setSelectedStudent(prev => (prev && ids.has(prev.id) ? null : prev));
    return true;
  }, [currentUser, applyTransaction, applyLists]);

  const importStudents = useCallback(async (imported: ImportStudent[]) => {
    if (!currentUser || imported.length === 0) return null;
    const { applyStudentImport } = await import('@/lib/student-import');
    const result = applyStudentImport(studentsRef.current, imported, currentUser.uid);
    if (!(await commitStudents(result.students.sort(byName)))) return null;
    return { added: result.added, updated: result.updated, goals: result.goals };
  }, [currentUser, commitStudents]);

  const addGoalTemplate = useCallback(async (templateData: any) => {
    if (!currentUser) return null;
    const templateWithId = { ...templateData, userId: currentUser.uid, isDefault: false, id: generateUUID(), createdAt: new Date() };
    if (!(await commitTemplates([...templatesRef.current, templateWithId].sort(byName)))) return null;
    toast({ title: "Success", description: `Template "${templateData.name}" added.` });
    return templateWithId;
  }, [currentUser, toast, commitTemplates]);

  const updateGoalTemplate = useCallback(async (
    templateId: string,
    data: Partial<GoalTemplate> | ((current: GoalTemplate) => Partial<GoalTemplate> | null),
    options?: { quiet?: boolean },
  ): Promise<boolean> => {
      if (!currentUser) return false;
      const current = templatesRef.current.find(t => t.id === templateId);
      if (!current) {
        if (!options?.quiet) toast({ title: "Error", description: "Goal template not found.", variant: "destructive" });
        return false;
      }
      const change = typeof data === 'function' ? data(current) : data;
      // Nothing to change (e.g. already brought up to date in another tab): nothing is written.
      if (change === null) return true;
      // A built-in template keeps the name it was added under (defaultKey) when it is renamed.
      const update = (t: GoalTemplate) => ({
        ...t,
        ...(t.isDefault && !t.defaultKey ? { defaultKey: t.name } : {}),
        ...change,
      });
      if (!(await commitTemplates(templatesRef.current.map(t => t.id === templateId ? update(t) : t).sort(byName)))) return false;
      if (!options?.quiet) toast({ title: "Success", description: "Goal template updated." });
      return true;
  }, [currentUser, toast, commitTemplates]);

  const deleteGoalTemplate = useCallback(async (templateId: string) => {
    if (!currentUser) return;
    const target = templatesRef.current.find(t => t.id === templateId);
    // A built-in template is marked deleted rather than removed, so it isn't added back when the app loads.
    const next = target?.isDefault
      ? templatesRef.current.map(t => t.id === templateId ? { ...t, deleted: true, isArchived: true } : t)
      : templatesRef.current.filter(t => t.id !== templateId);
    if (!(await commitTemplates(next))) return;
    toast({ title: "Success", description: target?.isDefault ? "Built-in goal deleted. Restore it in Settings → Built-in goals." : "Goal template deleted." });
  }, [currentUser, toast, commitTemplates]);

  const restoreBuiltInTemplates = useCallback(async (templateIds: string[]) => {
    if (!currentUser || templateIds.length === 0) return;
    if (!(await commitTemplates(restoreBuiltInList(templatesRef.current, templateIds)))) return;
    toast({ title: "Built-in goals restored", description: `${templateIds.length} goal${templateIds.length === 1 ? '' : 's'} back in the Goals library.` });
  }, [currentUser, toast, commitTemplates]);

  const archiveGoalTemplates = useCallback(async (templateIds: string[]) => {
    if (!currentUser || templateIds.length === 0) return;
    const ids = new Set(templateIds);
    if (!(await commitTemplates(templatesRef.current.map(t => ids.has(t.id) ? { ...t, isArchived: true } : t)))) return;
    toast({ title: "Templates archived", description: `${templateIds.length} template${templateIds.length === 1 ? '' : 's'} archived. Turn on Show Archived on the Goals page to see or restore them.` });
  }, [currentUser, toast, commitTemplates]);

  const assignTemplateToStudents = useCallback(async (template: GoalTemplate, studentIds: string[]) => {
    if (!currentUser) return { assigned: 0, skipped: 0 };
    const ids = new Set(studentIds);
    let assigned = 0, skipped = 0;
    const updatedStudents = studentsRef.current.map(s => {
      if (!ids.has(s.id)) return s;
      if (hasTemplateGoal(s, template)) { skipped++; return s; }
      assigned++;
      return { ...s, goals: [...s.goals, goalFromTemplate(template)], updatedAt: new Date().toISOString() };
    });
    if (assigned > 0) {
      if (!(await commitStudents(updatedStudents))) return { assigned: 0, skipped };
      recordRecentTemplates(currentUser.uid, [template.id]);
    }
    return { assigned, skipped };
  }, [currentUser, commitStudents]);

  const addSession = useCallback(async (sessionData: any) => {
    if (!currentUser) return null;
    const sessionWithId = { ...sessionData, userId: currentUser.uid, sessionId: generateUUID() };
    if (!(await commitSessions([sessionWithId, ...sessionsRef.current].sort(byDateDesc)))) return null;
    // Don't toast here; handled by consumer
    return sessionWithId;
  }, [currentUser, commitSessions]);

  const updateSession = useCallback(async (sessionId: string, data: any) => {
    if (!currentUser) return false;
    if (!(await commitSessions(sessionsRef.current.map(s => s.sessionId === sessionId ? { ...s, ...data } : s).sort(byDateDesc)))) return false;
    toast({ title: "Success", description: "Session updated." });
    return true;
  }, [currentUser, toast, commitSessions]);

  const mergeSessionRecords = useCallback(async (sessionIds: string[]) => {
    if (!currentUser) return false;
    const { mergeProblem, mergeSessions } = await import('@/lib/session-merge');
    const parts = sessionsRef.current.filter(s => sessionIds.includes(s.sessionId));
    const problem = mergeProblem(parts);
    if (problem) {
      toast({ title: 'Can\'t merge', description: problem, variant: 'destructive' });
      return false;
    }
    const merged = mergeSessions(parts);
    const next = sessionsRef.current
      .filter(s => s.sessionId === merged.sessionId || !sessionIds.includes(s.sessionId))
      .map(s => (s.sessionId === merged.sessionId ? merged : s))
      .sort(byDateDesc);
    if (!(await commitSessions(next))) return false;
    toast({ title: 'Sessions merged', description: `${parts.length} sessions for ${merged.studentName} are now one session (${merged.time}–${merged.endTime}).` });
    return true;
  }, [currentUser, toast, commitSessions]);

  const deleteSession = useCallback(async (sessionId: string) => {
    if (!currentUser) return;
    if (!(await commitSessions(sessionsRef.current.filter(s => s.sessionId !== sessionId)))) return;
    toast({ title: "Success", description: "Session deleted." });
  }, [currentUser, toast, commitSessions]);
  
  /** Adds sessions imported from a CSV file (see planSessionImport for how they are matched). */
  const importSessions = useCallback(async (sessionsToImport: ImportedSession[]) => {
    if (!currentUser) throw new Error("Not authenticated.");
    const { planSessionImport } = await import('@/lib/session-import');
    const plan = planSessionImport(studentsRef.current, sessionsRef.current, sessionsToImport, currentUser.uid);
    const { newCount, duplicateCount, unmatchedCount, addedGoalCount } = plan;
    if (newCount === 0 && addedGoalCount === 0) return { newCount, duplicateCount, unmatchedCount, addedGoalCount };
    const next = { students: addedGoalCount > 0 ? plan.students : studentsRef.current, goalTemplates: templatesRef.current, sessions: plan.sessions };
    // One transaction: new goals on the students and the sessions that use them are
    // stored together, so a quota failure cannot leave one without the other. Only students and sessions are written
    // so a damaged goal templates list doesn't block importing sessions. The students are written only when the
    // import added goals to them: otherwise they are unchanged, and a damaged students list mustn't block it either.
    if (!(await applyTransaction(next, addedGoalCount > 0 ? ['students', 'sessions'] : ['sessions']))) {
      throw new Error("The device's storage is full, so the sessions couldn't be saved.");
    }
    applyLists(next);
    return { newCount, duplicateCount, unmatchedCount, addedGoalCount };
  }, [currentUser, applyTransaction, applyLists]);

  // The refs, not React state: a backup taken right after a rapid change exports what
  // is stored, not the state from the last render.
  const exportBackup = useCallback(async () => {
    if (!currentUser) throw new Error('Not authenticated.');
    const [
      { createBackup },
      { loadCustomAbcLists },
      { getStudentGroups },
      { getCustomGoalTypes },
    ] = await Promise.all([
      import('@/lib/backup'),
      import('@/lib/abc-lists'),
      import('@/lib/student-groups'),
      import('@/lib/custom-goal-types'),
    ]);
    return createBackup(
      { students: studentsRef.current, goalTemplates: templatesRef.current, sessions: sessionsRef.current },
      { abcLists: loadCustomAbcLists() ?? undefined, commFunctions: loadCustomCommFunctions() ?? undefined, studentGroups: getStudentGroups(currentUser?.uid), customGoalTypes: getCustomGoalTypes(currentUser?.uid) },
    );
  }, [currentUser]);

  /**
   * Restores a backup. 'replace' swaps all data on this device for the backup's; 'merge' adds the
   * backup's records that aren't already here. Returns how many records were added (merge) or loaded (replace).
   * If storage fills up part way, what was already written is put back so the three lists stay consistent.
   * The restore only reports success after every list has been written, flushed, and read back from
   * durable storage; state is not updated before that point.
   */
  const restoreBackup = useCallback(async (backup: AppBackup, mode: RestoreMode): Promise<RestoreSummary> => {
    if (!currentUser) throw new Error("Not authenticated.");
    const [{ planRestore, restoreBackupSettings }, { describeLeftOut }] = await Promise.all([
      import('@/lib/restore'),
      import('@/lib/backup'),
    ]);
    const current = { students: studentsRef.current, goalTemplates: templatesRef.current, sessions: sessionsRef.current };

    const keys = [studentsKey, templatesKey, sessionsKey];
    const damaged = keys.filter((key): key is string => isUnreadable(key));
    if (mode === 'merge' && damaged.length > 0) {
      // Merging would keep this device's lists, but part of them couldn't be read.
      throw new Error("Some of this device's data couldn't be read, so the backup can't be added to it. Use Replace to restore the backup instead.");
    }

    const { next, summary } = planRestore(current, backup, mode);
    // Snapshot raw storage (including damaged/quarantined rows) before overwriting so a verification
    // failure puts the original bytes/rows back instead of overwriting damaged storage with [].
    const preRestoreSnapshots = await Promise.all(
      keys.map(async k => (k ? [k, await secureStore.snapshotItemAsync(k)] as const : null)),
    );
    // Replacing is how damaged data is recovered, so those lists may be overwritten now. If storage fills
    // part way, the transaction puts each list back exactly as it was stored (damaged ones too).
    unmark(damaged);
    // Encrypted lists whose passcode settings are gone can't be read or written over by the app's normal saves;
    // a restore is how they're recovered, so drop them now (the snapshots above can put them back).
    const released = keys.filter((k): k is string => !!k && secureStore.releaseOrphaned(k));
    if (!(await applyTransaction(next))) {
      // The transaction put back what it snapshotted, which for a released list is nothing: restore its bytes.
      for (const entry of preRestoreSnapshots) {
        if (entry && released.includes(entry[0])) secureStore.restoreItem(entry[0], entry[1]);
      }
      mark(damaged);
      throw new Error("The backup couldn't be saved on this device (storage is full). Nothing was changed.");
    }
    // Verify every list reads back from durable storage before declaring success. If a list does not,
    // put the previous lists back and report failure — state still holds the old data.
    try {
      await secureStore.flushWrites();
      const checks: [string | null, unknown][] = [
        [studentsKey, next.students],
        [templatesKey, next.goalTemplates],
        [sessionsKey, next.sessions],
      ];
      for (const [storageKey, expected] of checks) {
        if (storageKey && !(await secureStore.verifyStoredList(storageKey, expected))) {
          throw new Error('Restore verification failed: the restored data did not read back.');
        }
      }
    } catch {
      let rolledBack = true;
      for (const entry of preRestoreSnapshots) {
        if (!entry) continue;
        try {
          await secureStore.restoreItemAsync(entry[0], entry[1]);
        } catch {
          rolledBack = false;
        }
      }
      mark(damaged);
      if (!rolledBack) {
        throw new Error("The backup couldn't be verified on this device, and putting the previous data back also failed. Restore the backup again, or check the error log.");
      }
      throw new Error("The backup couldn't be verified on this device. Nothing was changed.");
    }
    if (damaged.length > 0) setError(null);
    applyLists(next);
    setSelectedStudent(null);
    // Custom ABC lists and saved groups. The student data is restored even if the ABC lists don't fit.
    restoreBackupSettings(backup, mode, currentUser?.uid, error =>
      addErrorLog({ message: `Restoring ABC lists or student groups failed: ${error instanceof Error ? error.message : String(error)}`, source: 'storage', type: 'error' }));
    // What parseBackup had to leave out goes back with the summary, for the one message shown after a restore (a
    // second toast here would replace this one at once, since only one shows at a time).
    const leftOut = describeLeftOut(backup as Partial<ParsedBackup>);
    return leftOut.length > 0 ? { ...summary, leftOut } : summary;
  }, [currentUser, studentsKey, templatesKey, sessionsKey, addErrorLog, isUnreadable, unmark, mark, applyTransaction, applyLists]);

  // --- End Data Actions ---

  useEffect(() => {
    if (authLoading) {
      setLoading(true);
      setSessionsLoading(true);
      return;
    }
    if (!currentUser) {
      studentsRef.current = [];
      templatesRef.current = [];
      sessionsRef.current = [];
      setStudents([]);
      setTemplateList([]);
      setSessions([]);
      setSelectedStudent(null);
      setLoading(false);
      setSessionsLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const load = async () => {
      // What could be read without migration, so a failure in the load below can still show the
      // data instead of leaving the app empty.
      let rawStudents: Student[] = [];
      let rawTemplates: GoalTemplate[] = [];
      let rawSessions: SessionData[] = [];
      try {
      // A list that can't be read is kept as it is in storage (never written over) and reported.
      // Hydration runs first: localStorage blobs migrate into IndexedDB (verified) and the cache
      // is filled from durable storage, so every read below sees what is actually stored.
      resetUnreadable();
      requestPersistentStorage();
      await hydrate();
      if (cancelled) return;
      rawStudents = readStored<Student>(studentsKey);
      rawTemplates = readStored<GoalTemplate>(templatesKey);
      rawSessions = readStored<SessionData>(sessionsKey);
      const anyUnreadable = [studentsKey, templatesKey, sessionsKey].some(isUnreadable);
      // Storage that couldn't be read this time (not damaged): a reload fixes it, and restoring a backup would
      // replace intact data with an older copy, so the advice differs.
      const anyReadFailed = [studentsKey, templatesKey, sessionsKey].some(k => !!k && secureStore.isListReadFailed(k));
      if (anyReadFailed) {
        setError(new Error("Some saved data couldn't be opened just now."));
        toast({
          title: "Some saved data couldn't be opened just now",
          description: "Nothing has been changed or lost. Close the app completely and open it again. Don't restore a backup over it: that would replace your data with an older copy.",
          variant: "destructive",
        });
      } else if (anyUnreadable) {
        setError(new Error('Some saved data could not be read.'));
        toast({
          title: "Some saved data couldn't be read",
          description: "It has been left as it is, and changes to it won't be saved. Restore a backup in Settings, or export the error log for help.",
          variant: "destructive",
        });
      }

      // Renamed and updated built-in goals and templates, and the built-in templates this device doesn't have yet.
      // A list that couldn't be read is never written over (the warning above covers it). Templates are saved first:
      // goals are linked to template ids only once those templates are stored, so no goal points at a template
      // that was never saved. The students are then saved once, with every update.
      const { prepareLoadedData } = await import('@/lib/data-migrations');
      if (cancelled) return;
      const prepared = prepareLoadedData(rawStudents, rawTemplates, currentUser.uid);
      const templatesStored = !prepared.templatesChanged
        || (!isUnreadable(templatesKey) && (await saveToLocal(templatesKey, prepared.templates)));
      const nextStudents = templatesStored && prepared.linkedStudents ? prepared.linkedStudents : prepared.students;
      if ((prepared.studentsChanged || nextStudents !== prepared.students) && !isUnreadable(studentsKey)) {
        await saveToLocal(studentsKey, nextStudents);
      }
      if (cancelled) return;
      templatesRef.current = prepared.templates;
      setTemplateList(prepared.templates);
      studentsRef.current = nextStudents;
      setStudents(nextStudents);

      const localSessions = [...rawSessions].sort(byDateDesc);
      sessionsRef.current = localSessions;
      setSessions(localSessions);
      setLoading(false);
      setSessionsLoading(false);
      } catch (error) {
        // prepareLoadedData (or hydration) throwing used to surface only through the route error
        // boundary, with the app unusable. It is logged and toasted here instead, and what could
        // be read is shown unmigrated, so the data stays visible and a backup can still be taken.
        if (cancelled) return;
        addErrorLog({ message: `Loading saved data failed: ${error instanceof Error ? error.message : String(error)}`, source: 'StudentDataProvider.load', type: 'error' });
        toast({
          title: "Couldn't load your saved data",
          description: 'What could be read is shown below, without the usual updates. Check the error log, or restore a backup in Settings.',
          variant: 'destructive',
        });
        setError(error instanceof Error ? error : new Error('Loading saved data failed.'));
        templatesRef.current = rawTemplates;
        setTemplateList(rawTemplates);
        studentsRef.current = rawStudents;
        setStudents(rawStudents);
        const localSessions = [...rawSessions].sort(byDateDesc);
        sessionsRef.current = localSessions;
        setSessions(localSessions);
        setLoading(false);
        setSessionsLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [authLoading, currentUser, studentsKey, templatesKey, sessionsKey, saveToLocal, toast, readStored, resetUnreadable, isUnreadable, hydrate, addErrorLog]);

  // Another tab changed the data: reload the three lists from storage as they are and
  // say so. No merge is attempted — the other tab's save is the newer copy, and this
  // tab's unsaved edits are already stored (every change writes to storage first).
  // IndexedDB writes do not fire a storage event, so the other tab's verified saves also
  // post on a BroadcastChannel; the storage event still covers the localStorage-backed
  // lists and storage being cleared. Storage events only fire in other tabs, but a
  // BroadcastChannel message reaches every other channel object with the same name,
  // including one in this tab, so the listener ignores messages carrying this tab's own
  // sender id (see isOwnDataChangedMessage) instead of reloading on its own saves.
  useEffect(() => {
    if (typeof window === 'undefined' || !currentUser) return;
    let cancelled = false;
    // Once after a burst of saves ends, and again if more arrive while reloading: every save from the other tab is
    // picked up. (Reloading only on the first message of a burst missed the rest, and this tab's next save then
    // wrote its incomplete list back, deleting the other tab's newer records.)
    const doReload = async () => {
      await hydrateLists({ students: studentsKey, templates: templatesKey, sessions: sessionsKey });
      if (cancelled) return;
      const nextStudents = readList<Student>(studentsKey);
      const nextTemplates = readList<GoalTemplate>(templatesKey);
      const nextSessions = readList<SessionData>(sessionsKey);
      const failedKeys: string[] = [];
      if (nextStudents === undefined && studentsKey) failedKeys.push(studentsKey);
      if (nextTemplates === undefined && templatesKey) failedKeys.push(templatesKey);
      if (nextSessions === undefined && sessionsKey) failedKeys.push(sessionsKey);
      if (failedKeys.length > 0 || nextStudents === undefined || nextTemplates === undefined || nextSessions === undefined) {
        mark(failedKeys);
        toast({
          title: "Data changed in another tab, but it couldn't be reloaded",
          description: "Some of this device's data couldn't be read, so what you see here is unchanged. Restore a backup in Settings if data looks wrong.",
          variant: 'destructive',
        });
        return;
      }
      const cleanKeys = [studentsKey, templatesKey, sessionsKey].filter((k): k is string => !!k);
      unmark(cleanKeys);
      setError(null);
      applyListsQuiet({
        students: [...nextStudents].sort(byName),
        goalTemplates: [...nextTemplates].sort(byName),
        sessions: [...nextSessions].sort(byDateDesc),
      });
      toast({ title: 'Data changed in another tab', description: 'Students, goal templates and sessions were reloaded from this device.' });
    };
    // In the same queue as this tab's own changes, so a reload can't land between a change's read and its write.
    const reloader = coalesce(oneAtATime(doReload), 400);
    const reload = () => reloader.trigger();
    const onStorage = (event: StorageEvent) => {
      if (isMainListStorageKey(event.key, { students: studentsKey, templates: templatesKey, sessions: sessionsKey })) reload();
    };
    window.addEventListener('storage', onStorage);
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(DATA_CHANGED_CHANNEL);
        channel.onmessage = (event) => {
          if (isOwnDataChangedMessage(event.data)) return; // this tab's own save, not another tab
          // Delete All Data in another tab: start over rather than keep this tab's copy and write it back later.
          if ((event.data as { type?: unknown } | null)?.type === 'data-erased') { window.location.href = '/'; return; }
          reload();
        };
      }
    } catch {
      // No channel: the storage event still covers the localStorage-backed lists.
    }
    return () => {
      cancelled = true;
      window.removeEventListener('storage', onStorage);
      channel?.close();
      reloader.cancel();
    };
  }, [currentUser, studentsKey, templatesKey, sessionsKey, toast, applyListsQuiet, oneAtATime, mark, unmark]);
  

  const getSessionsForStudent = useCallback((studentId: string) => {
    return sessions.filter(s => s.studentId === studentId);
  }, [sessions]);

  /** Whether the student is still there; says so when not (deleted meanwhile, e.g. in another tab). */
  const studentStillThere = useCallback((studentId: string) => {
    if (studentsRef.current.some(s => s.id === studentId)) return true;
    toast({ title: "Error", description: "Student not found.", variant: "destructive" });
    return false;
  }, [toast]);

  const assignGoalToStudent = useCallback(async (studentId: string, goal: Goal | Goal[]): Promise<boolean> => {
    if (!studentStillThere(studentId)) return false;
    const added = Array.isArray(goal) ? goal : [goal];
    if (!(await commitStudentGoals(studentId, goals => added.reduce(goalsWithAdded, goals), new Date().toISOString()))) return false;
    toast({ title: "Success", description: "Student updated." });
    return true;
  }, [commitStudentGoals, toast, studentStillThere]);

  const duplicateStudentGoal = useCallback(async (studentId: string, goalId: string): Promise<Goal | null> => {
    if (!studentStillThere(studentId)) return null;
    let copy: Goal | null = null;
    const ok = await commitStudentGoals(studentId, goals => {
      const source = goals.find(g => g.id === goalId);
      if (!source) return goals;
      copy = duplicateGoal(source, goals, generateUUID());
      return goalsWithDuplicate(goals, goalId, copy);
    }, new Date().toISOString());
    if (!ok || !copy) return null;
    toast({ title: "Goal duplicated", description: `Added "${(copy as Goal).name}".` });
    return copy;
  }, [commitStudentGoals, toast, studentStillThere]);

  const removeGoalFromStudent = useCallback(async (studentId: string, goalId: string): Promise<boolean> => {
      if (!studentStillThere(studentId)) return false;
      if (!(await commitStudentGoals(studentId, goals => goalsWithout(goals, goalId), new Date().toISOString()))) return false;
      toast({ title: "Success", description: "Student updated." });
      return true;
  }, [commitStudentGoals, toast, studentStillThere]);

  const updateStudentGoal = useCallback(async (
    studentId: string,
    goalId: string,
    data: Partial<Goal> | ((current: Goal) => Partial<Goal> | null),
    options?: { quiet?: boolean; sessions?: (session: SessionData, goal: Goal) => SessionData },
  ): Promise<boolean> => {
      const student = studentsRef.current.find(s => s.id === studentId);
      if (!student) {
        if (!options?.quiet) toast({ title: "Error", description: "Student not found.", variant: "destructive" });
        return false;
      }
      const current = (student.goals || []).find(g => g.id === goalId);
      if (!current) {
        // Removed meanwhile (e.g. in another tab): saving would change nothing, so don't report it as saved.
        if (!options?.quiet) {
          toast({ title: "Couldn't save", description: "This goal was removed, maybe in another tab, so the changes weren't saved.", variant: "destructive" });
        }
        return false;
      }
      const change = typeof data === 'function' ? data(current) : data;
      // Nothing to change (e.g. already brought up to date in another tab): nothing is written.
      if (change === null) return true;
      const rewriteSessions = options?.sessions;
      if (rewriteSessions) {
        const nextStudents = withStudentGoals(studentsRef.current, studentId, goals => goalsWithUpdated(goals, goalId, change), new Date().toISOString());
        const saved = nextStudents?.find(s => s.id === studentId)?.goals?.find(g => g.id === goalId);
        if (!nextStudents || !saved) return false;
        const nextSessions = sessionsRef.current.map(s => (s.studentId === studentId ? rewriteSessions(s, saved) : s));
        // Sessions are only written when one changed: rewriting (and checking) the whole list for nothing would
        // also fail the save whenever the sessions list can't be read.
        const sessionsChanged = nextSessions.some((s, i) => s !== sessionsRef.current[i]);
        const next = {
          students: nextStudents.sort(byName),
          goalTemplates: templatesRef.current,
          sessions: sessionsChanged ? nextSessions : sessionsRef.current,
        };
        // One transaction: the goal's new method and its converted sessions are stored together, or neither is.
        // Templates are left alone, so a damaged templates list doesn't block it.
        if (!(await applyTransaction(next, sessionsChanged ? ['students', 'sessions'] : ['students']))) return false;
        applyLists(next);
      } else if (!(await commitStudentGoals(studentId, goals => goalsWithUpdated(goals, goalId, change), new Date().toISOString()))) {
        return false;
      }
      if (!options?.quiet) toast({ title: "Success", description: "Student updated." });
      return true;
  }, [commitStudentGoals, toast, applyTransaction, applyLists]);

  // The data-changing actions, queued (see oneAtATime). Memoized, so components that depend on them keep the
  // same functions from render to render.
  const queued = useMemo(() => ({
    addStudent: oneAtATime(addStudent), updateStudent: oneAtATime(updateStudent), deleteStudent: oneAtATime(deleteStudent),
    deleteStudents: oneAtATime(deleteStudents), importStudents: oneAtATime(importStudents),
    assignGoalToStudent: oneAtATime(assignGoalToStudent), removeGoalFromStudent: oneAtATime(removeGoalFromStudent),
    duplicateStudentGoal: oneAtATime(duplicateStudentGoal),
    updateStudentGoal: oneAtATime(updateStudentGoal),
    addGoalTemplate: oneAtATime(addGoalTemplate), updateGoalTemplate: oneAtATime(updateGoalTemplate),
    deleteGoalTemplate: oneAtATime(deleteGoalTemplate), archiveGoalTemplates: oneAtATime(archiveGoalTemplates),
    assignTemplateToStudents: oneAtATime(assignTemplateToStudents), restoreBuiltInTemplates: oneAtATime(restoreBuiltInTemplates),
    addSession: oneAtATime(addSession), updateSession: oneAtATime(updateSession), deleteSession: oneAtATime(deleteSession),
    mergeSessionRecords: oneAtATime(mergeSessionRecords), importSessions: oneAtATime(importSessions),
    restoreBackup: oneAtATime(restoreBackup),
  }), [oneAtATime, addStudent, updateStudent, deleteStudent, deleteStudents, importStudents, assignGoalToStudent,
    removeGoalFromStudent, duplicateStudentGoal, updateStudentGoal, addGoalTemplate, updateGoalTemplate, deleteGoalTemplate, archiveGoalTemplates,
    assignTemplateToStudents, restoreBuiltInTemplates, addSession, updateSession, deleteSession, mergeSessionRecords,
    importSessions, restoreBackup]);

  const contextValue: StudentDataContextType = {
    students,
    goalTemplates,
    deletedBuiltInTemplates,
    sessions,
    currentUser,
    selectedStudent,
    setSelectedStudent,
    studentFromContext,
    loading,
    sessionsLoading,
    error,
    addErrorLog,

    // Data Actions (the changes queued one at a time)
    ...queued,
    getSessionsForStudent,
    exportBackup,

    // Modal State & Actions
    ...modalState,
  };

  return (
    <StudentDataContext.Provider value={contextValue}>
      {children}
    </StudentDataContext.Provider>
  );
};

export const useStudentData = (): StudentDataContextType => {
  const context = useContext(StudentDataContext);
  if (context === undefined) {
    throw new Error('useStudentData must be used within a StudentDataProvider');
  }
  return context;
};

    