
'use client';

import type { AccessBarrier } from '@/lib/communication-trials';
import React, { useState, useEffect, useCallback, Suspense, useMemo, useRef, useSyncExternalStore } from 'react';
import { useStudentData } from '@/hooks/use-student-data';
import { useAuth } from '@/hooks/use-auth';
import { SessionDateProvider } from '@/components/forms/session-date-context';
import {
  beginDraftEntrySave, draftEntriesSaving, draftEntryOf, endDraftEntrySave, getEndedDraftSave,
  getInFlightDraftSaves, hasUnsavedEntry, loadDataEntryDraft, sameEnteredWork, saveDataEntryDraft,
  subscribeDraftEntrySaves, subscribeInFlightDraftSaves, subscribeOtherTabDraftSaves, type DataEntryDraft, type EndedDraftSave,
} from '@/lib/data-entry-draft';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent } from '@/components/ui/card';
import { Info, PlusCircle, TriangleAlert } from 'lucide-react';
import { getStorageFailure, subscribeStorageFailures } from '@/lib/storage-failure';
import type { GoalDataUpdater, Student, StudentSessionState } from '@/lib/types';
import { MISSED_REASON_SHORT, type MissedReason } from '@/lib/attendance';
import { hotkeyList } from '@/lib/task-analysis';
import type { StudentGroup } from '@/lib/student-groups';
import LoadGroupMenu from '@/components/student-groups/LoadGroupMenu';
import { formatDate } from '@/lib/helpers';
import { ConfettiProvider } from '@/hooks/use-confetti';
import { ScrollArea, ScrollBar } from '../ui/scroll-area';
import { captureTypeOf } from '@/lib/goal-constants';
import { usesPromptCounters } from '@/lib/goal-measures';
import { applyGoalHotkey } from '@/lib/data-entry-hotkeys';
import { blankStudentState, freshGoalData, freshStudentState, moveGoal, restoreAfterFailedSave, restoreSaveFailedElsewhere, sessionFromState, syncSessionStates } from '@/lib/data-entry-session';
import { sessionMinutes } from '@/lib/student-overview';
import type { ServiceType } from '@/lib/types';
import { useSessionTimes } from '@/hooks/use-session-times';
import { useDataEntryLayout } from '@/hooks/use-data-entry-layout';
import { useDataEntryShortcuts } from '@/hooks/use-data-entry-shortcuts';
import GoalFocusManager from './GoalFocusManager';
import AccessLockDialog, { type AccessLockDialogMode } from './AccessLockDialog';
import DataEntrySaveBar from './DataEntrySaveBar';
import DataEntryHeaderCard from './DataEntryHeaderCard';
import StudentCardsList from './StudentCardsList';
import SelectionModal from '@/components/modals/selection-modal';
import { hasAccessPin } from '@/lib/access-pin';
import { getStudentGroups } from '@/lib/student-groups';
import { useRouter, useSearchParams } from 'next/navigation';
import { takeDataEntryRequest } from '@/lib/student-nav';

// The Data Entry page: the session's date and times, a card per student to record data on, and the save bar.
// Parts live in their own files: the session times (use-session-times), the layout (use-data-entry-layout),
// keyboard shortcuts (use-data-entry-shortcuts), the save bar (DataEntrySaveBar) and the per-student state
// (lib/data-entry-session). This file holds the state and the actions.

import { LazyBoundary, retryableLazy } from '@/components/ui/lazy-boundary';

const ConfirmationModal = retryableLazy(() => import('@/components/modals/confirmation-modal'));

// Whether Data Entry has been open since the app loaded. Switching pages keeps the module, so the
// "restored" notice shows only when the app reopens with unsaved data, not every time the page is revisited.
let openedSinceAppLoad = false;

export default function DataEntryContent() {
  const {
    students,
    studentFromContext,
    openEditStudentModal,
    openAddStudentModal,
    addSession,
    addErrorLog,
  } = useStudentData();
  const { toast } = useToast();
  const { currentUser } = useAuth();
  const uid = currentUser?.uid;

  // Unsaved work from the last visit to this page (kept while switching pages, or if the app was closed).
  // This component only renders in the browser, so the draft can seed the initial state directly.
  const draftRef = useRef<DataEntryDraft | null | undefined>(undefined);
  if (draftRef.current === undefined) draftRef.current = loadDataEntryDraft(uid);
  const draft = draftRef.current;
  // This screen, as the owner of the saves it starts (see beginDraftEntrySave).
  const [saveOwner] = useState<object>(() => ({}));
  // Saves currently in flight for this user across visits, subscribed via useSyncExternalStore so a save ending
  // between render and effect never leaves an entry stuck "saving".
  const allInFlightSaves = useSyncExternalStore(subscribeInFlightDraftSaves, getInFlightDraftSaves, getInFlightDraftSaves);
  const inFlightSaves = useMemo(() => allInFlightSaves.filter(s => s.uid === uid), [allInFlightSaves, uid]);
  // At open, any draft entry whose exact entered work is currently being saved by an earlier visit is left off
  // the cards (so reopening doesn't load it as unsaved work and save it twice). Watch every in-flight save id for
  // this user so if any fails between render and the effect subscription below, we still catch up and restore it.
  const [{ draftForCards, watchedAtOpen }] = useState(() => {
    const watched = getInFlightDraftSaves().filter(s => s.uid === uid).map(s => s.id);
    if (!draft) return { draftForCards: undefined, watchedAtOpen: watched };
    const cards: DataEntryDraft['students'] = {};
    for (const [studentId, entry] of Object.entries(draft.students)) {
      const matching = draftEntriesSaving<StudentSessionState>(uid, studentId).filter(s => sameEnteredWork(s.snapshot, entry));
      if (matching.length === 0) cards[studentId] = entry;
    }
    return { draftForCards: cards, watchedAtOpen: watched };
  });
  const goalDefaults = useCallback((goalId: string) => {
    for (const student of students) {
      const goal = student.goals.find(g => g.id === goalId);
      if (goal) return freshGoalData(goal);
    }
    return undefined;
  }, [students]);
  // The draft's date and times are kept only when something was entered; otherwise the session starts now.
  const [draftHadEntries] = useState(() => !!draft && draft.selectedStudentIds.some(id => hasUnsavedEntry(draft.students[id], goalDefaults)));
  
  const [focusedGoalIndexByStudentId, setFocusedGoalIndexByStudentId] = useState<Record<string, number>>(() => draft?.focusedGoalIndexByStudentId ?? {});
  const [visibleGoalCountByStudentId, setVisibleGoalCountByStudentId] = useState<Record<string, number>>({});
  const [showArchivedByStudentId, setShowArchivedByStudentId] = useState<Record<string, boolean>>({});

  const [isSaving, setIsSaving] = useState(false);
  const [isSavingAll, setIsSavingAll] = useState(false);
  // Set at once (state updates later), so a second save started meanwhile is ignored.
  const savingRef = useRef(false);
  const [isHeaderCardCollapsed, setIsHeaderCardCollapsed] = useState(() => draft?.isHeaderCardCollapsed ?? false);
  const [isResetConfirmationOpen, setIsResetConfirmationOpen] = useState(false);
  const [selectionModalType, setSelectionModalType] = useState<'student' | 'goal' | null>(null);
  const [isStudentAccessLocked, setIsStudentAccessLocked] = useState(() => draft?.isStudentAccessLocked ?? false);
  // Turning the lock off takes the teacher's PIN; the first time it's turned on, the PIN is chosen.
  const [accessLockDialog, setAccessLockDialog] = useState<AccessLockDialogMode>(null);
  const requestAccessLock = useCallback((locked: boolean) => {
    if (!locked) setAccessLockDialog('unlock');
    else if (hasAccessPin(uid)) setIsStudentAccessLocked(true);
    else setAccessLockDialog('set');
  }, [uid]);
  
  // UI State moved from useStudentData
  const [studentSessionStates, setStudentSessionStates] = useState<Record<string, StudentSessionState>>({});
  const statesRef = useRef(studentSessionStates);
  statesRef.current = studentSessionStates;
  // An archived student's slot is left out, unless the draft holds entries for them that weren't saved (archived
  // from their profile mid-session, say): those stay on screen to save or remove, rather than being dropped unseen.
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>(() =>
    (draft?.selectedStudentIds ?? []).filter(id => students.some(s => s.id === id
      && (!s.isArchived || hasUnsavedEntry(draft?.students[id], goalDefaults)))));
  const [focusedStudentSlotIndex, setFocusedStudentSlotIndex] = useState<number>(() =>
    Math.max(0, Math.min(draft?.focusedStudentSlotIndex ?? 0, selectedStudentIds.length - 1)));

  const activeStudents = useMemo(() => students.filter(s => !s.isArchived), [students]);

  // Whether any student on screen has something entered that isn't saved.
  // A save still in progress counts until it has landed.
  const anyUnsaved = selectedStudentIds.some(id =>
    inFlightSaves.some(s => s.studentId === id) || hasUnsavedEntry(studentSessionStates[id], goalDefaults));
  const statesBuilt = Object.keys(studentSessionStates).length > 0;
  const {
    sessionDate, sessionDateChosen, sessionTime, sessionEndTime, chooseSessionDate, chooseSessionTime, chooseSessionEndTime, resetSessionToNow, resetSessionToBefore,
  } = useSessionTimes({
    initial: draftHadEntries ? { date: draft?.sessionDate, time: draft?.sessionTime, endTime: draft?.sessionEndTime, dateChosen: draft?.sessionDateChosen } : undefined,
    anyUnsaved,
    statesBuilt,
  });
  // Each student's card state follows the students and their goals (see syncSessionStates).
  useEffect(() => {
    setStudentSessionStates(prev => syncSessionStates(prev, students, draftForCards));
  }, [students, draftForCards]);
  // A student deleted while in a slot (from the sidebar) leaves the slots: otherwise the slots after it no longer
  // line up with Pick Student, Alt+E and the focus, which skip students that don't exist.
  useEffect(() => {
    const gone = selectedStudentIds.filter(id => !students.some(s => s.id === id));
    if (gone.length === 0) return;
    const focusedId = selectedStudentIds[focusedStudentSlotIndex];
    const remaining = selectedStudentIds.filter(id => !gone.includes(id));
    setSelectedStudentIds(remaining);
    const stillFocused = focusedId ? remaining.indexOf(focusedId) : -1;
    setFocusedStudentSlotIndex(stillFocused >= 0 ? stillFocused : Math.max(0, Math.min(focusedStudentSlotIndex, remaining.length - 1)));
  }, [students, selectedStudentIds, focusedStudentSlotIndex]);

  const handledEndedSavesRef = useRef<Set<number>>(new Set());
  // A save started on another visit to this page (the screen was left and opened again while it ran) has ended.
  useEffect(() => {
    const handleSaveEnd = ({ id, uid: savedFor, studentId, snapshot, saved, owner }: EndedDraftSave) => {
      if (savedFor !== uid || owner === saveOwner) return;
      if (handledEndedSavesRef.current.has(id)) return;
      handledEndedSavesRef.current.add(id);
      if (saved) {
        // A card still holding exactly the work that was saved (loaded before the save was known about) is cleared.
        setStudentSessionStates(prev => {
          const current = prev[studentId];
          if (!current || !sameEnteredWork(current, snapshot)) return prev;
          return { ...prev, [studentId]: blankStudentState(current) };
        });
        return;
      }
      // The save failed: restore its snapshot onto the card if the card has no newer work (merging per field/goal).
      const currentNow = statesRef.current[studentId];
      if (currentNow) {
        const { state, lost } = restoreSaveFailedElsewhere(currentNow, snapshot as StudentSessionState);
        setStudentSessionStates(prev => prev[studentId] === currentNow
          ? { ...prev, [studentId]: state }
          : prev[studentId] ? { ...prev, [studentId]: restoreSaveFailedElsewhere(prev[studentId], snapshot as StudentSessionState).state } : prev);
        if (lost.length > 0) {
          toast({
            title: 'Some entries could not be put back',
            description: `${currentNow.studentName}'s session wasn't saved, and entries were made again while it was saving, so the newer entries were kept.`,
            variant: 'destructive',
          });
        }
        return;
      }
      // Initial mount before syncSessionStates has re-rendered: prev already has the freshly synced blank card.
      setStudentSessionStates(prev => {
        const current = prev[studentId];
        if (!current) return prev;
        return { ...prev, [studentId]: restoreSaveFailedElsewhere(current, snapshot as StudentSessionState).state };
      });
    };

    const unsubscribe = subscribeDraftEntrySaves(handleSaveEnd);
    // Catch up on any in-flight save observed at open that already ended before this effect subscribed.
    for (const id of watchedAtOpen) {
      const ended = getEndedDraftSave(id);
      if (ended) handleSaveEnd(ended);
    }
    return unsubscribe;
  }, [uid, saveOwner, toast, watchedAtOpen]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // When another open tab saves the exact same work currently sitting on a card, clear that card so it isn't saved
  // twice, without overwriting the shared localStorage draft (which may hold that other tab's other in-flight students).
  const skipNextDraftWriteRef = useRef(false);
  useEffect(() => subscribeOtherTabDraftSaves(({ uid: savedFor, studentId, workMatches }) => {
    if (savedFor !== uid) return;
    setStudentSessionStates(prev => {
      const current = prev[studentId];
      if (!current || !workMatches(current)) return prev;
      skipNextDraftWriteRef.current = true;
      return { ...prev, [studentId]: blankStudentState(current) };
    });
  }), [uid]);

  // The draft as it stands now, for the autosave below and for retrying a failed save by hand.
  const buildDraft = useCallback((): DataEntryDraft => {
    const studentsWithEntries = Object.fromEntries(
      Object.values(studentSessionStates)
        .filter(state => selectedStudentIds.includes(state.studentId))
        .flatMap(state => {
          // Always store the card's current contents when the teacher has entered work; only fall back
          // to an in-flight save's snapshot while the card is still blank so closing the app mid-save loses nothing.
          if (hasUnsavedEntry(state, goalDefaults)) return [[state.studentId, draftEntryOf(state)] as const];
          const studentInFlight = inFlightSaves.filter(s => s.studentId === state.studentId);
          if (studentInFlight.length > 0) {
            return [[state.studentId, draftEntryOf(studentInFlight[studentInFlight.length - 1].snapshot)] as const];
          }
          return [];
        }),
    );
    return {
      savedAt: new Date().toISOString(),
      sessionDate: sessionDate?.toISOString(),
      sessionDateChosen,
      sessionTime,
      sessionEndTime,
      selectedStudentIds,
      focusedStudentSlotIndex,
      focusedGoalIndexByStudentId,
      isStudentAccessLocked,
      isHeaderCardCollapsed,
      // Until every student's state is built (first render), keep the draft's entries.
      students: Object.keys(studentSessionStates).length === 0 ? draftRef.current?.students ?? {} : studentsWithEntries,
    };
  }, [studentSessionStates, inFlightSaves, sessionDate, sessionDateChosen, sessionTime, sessionEndTime, selectedStudentIds, focusedStudentSlotIndex,
    focusedGoalIndexByStudentId, isStudentAccessLocked, isHeaderCardCollapsed, goalDefaults]);

  // Whether a draft-save failure toast has already been shown for the current failure, so typing
  // while storage stays full doesn't stack a toast per keystroke.
  const draftFailureToastShown = useRef(false);
  // A draft save that failed in the background (passcode protection on: the encrypted write lands
  // after the synchronous save returns) is recorded the same way as a synchronous failure.
  const draftFailure = useSyncExternalStore(subscribeStorageFailures, () => getStorageFailure('draft'), () => getStorageFailure('draft'));

  // Keep the draft up to date. Only students with unsaved entries are stored.
  useEffect(() => {
    if (students.length > 0 && Object.keys(studentSessionStates).length === 0) return;
    if (skipNextDraftWriteRef.current) {
      skipNextDraftWriteRef.current = false;
      return;
    }
    const ok = saveDataEntryDraft(uid, buildDraft());
    if (!ok && !draftFailureToastShown.current) {
      draftFailureToastShown.current = true;
      toast({ title: "Couldn't save the draft", description: "This device's storage is full or unavailable, so your unsaved entries are only kept on this screen. Save the sessions now.", variant: 'destructive' });
    } else if (ok) {
      draftFailureToastShown.current = false;
    }
  }, [uid, buildDraft, toast, students.length, studentSessionStates]);

  // Retries the draft save with the entries as they stand now. The indicator clears itself when
  // the save lands; if it still fails, the toast says so and the entries stay on screen.
  const retryDraftSave = useCallback(() => {
    const ok = saveDataEntryDraft(uid, buildDraft());
    if (ok) toast({ title: 'Draft saved', description: 'Your unsaved entries are stored on this device again.' });
    else toast({ title: "Still couldn't save the draft", description: "This device's storage is full or unavailable. Save the sessions now to keep the entries.", variant: 'destructive' });
  }, [uid, buildDraft, toast]);

  // Students whose unsaved entries (or saves in progress) the failed draft is (not) keeping, for the recovery indicator.
  const unsavedStudentNames = useMemo(() =>
    selectedStudentIds
      .filter(id => inFlightSaves.some(s => s.studentId === id) || hasUnsavedEntry(studentSessionStates[id], goalDefaults))
      .map(id => studentSessionStates[id]?.studentName ?? 'A student'),
    [selectedStudentIds, inFlightSaves, studentSessionStates, goalDefaults]);

  useEffect(() => {
    if (draftHadEntries && !openedSinceAppLoad) {
      toast({ title: 'Unsaved data restored', description: 'Your data entry from earlier is still here. Save it when you are ready.' });
    }
    openedSinceAppLoad = true;
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // The student whose profile opened this page fills the first slot, once. It isn't repeated after a slot is removed,
  // or the last student removed would come straight back.
  const startingStudentHandled = useRef(false);
  useEffect(() => {
    if (startingStudentHandled.current) return;
    if (selectedStudentIds.length === 0 && activeStudents.length > 0) {
      let initialIdToSelect: string | undefined = undefined;
      if (studentFromContext && activeStudents.find(s => s.id === studentFromContext.id)) {
        initialIdToSelect = studentFromContext.id;
      }
      if (initialIdToSelect) {
        startingStudentHandled.current = true;
        setSelectedStudentIds([initialIdToSelect]);
        setFocusedStudentSlotIndex(0);
      }
    }
  }, [students, studentFromContext, selectedStudentIds.length, setSelectedStudentIds, setFocusedStudentSlotIndex, activeStudents]);
  

  const applyStudentSelect = useCallback((studentId: string, index: number) => {
    setSelectedStudentIds((prev: string[]) => {
      const newSelection = [...prev];
      newSelection[index] = studentId;
      return newSelection;
    });
    setFocusedStudentSlotIndex(index);
  }, [setSelectedStudentIds, setFocusedStudentSlotIndex]);
  
  const resetSessionStateForStudent = useCallback((studentId: string) => {
    const student = students.find(s => s.id === studentId);
    if (!student) return;
    setStudentSessionStates(prevStates => ({ ...prevStates, [studentId]: freshStudentState(student) }));
  }, [students]);

  type SaveJob = { id: number; studentId: string; cleared: StudentSessionState; snapshot: StudentSessionState };
  /**
   * Starts saving a student's card: what is on it is kept as the save's snapshot and the card is cleared at once, so
   * taps made while the save runs land on the cleared card (the next session) instead of being lost when it ends.
   */
  const startSave = (studentId: string, snapshot: StudentSessionState): SaveJob => {
    const student = students.find(s => s.id === studentId);
    const cleared = student ? freshStudentState(student) : { ...snapshot, activity: '', notes: '', serviceMinutes: undefined, accessBarriers: undefined, goalData: {} };
    setStudentSessionStates(prev => ({ ...prev, [studentId]: cleared }));
    const id = beginDraftEntrySave(uid, studentId, snapshot, saveOwner);
    return { id, studentId, cleared, snapshot };
  };
  /** Ends a save: when it failed, puts what was being saved back on the card (keeping anything entered meanwhile). */
  const finishSave = (job: SaveJob, saved: boolean) => {
    // Straight from storage, not only through the state change above: if the screen was left while this save ran,
    // the state change goes nowhere and the saved entry would otherwise come back as unsaved work (or a failed one
    // would be lost). A Data Entry screen opened again meanwhile hears how it went.
    endDraftEntrySave(job.id, saved);
    if (saved || !mountedRef.current) return;
    const { lost } = restoreAfterFailedSave(statesRef.current[job.studentId], job.cleared, job.snapshot);
    setStudentSessionStates(prev => ({ ...prev, [job.studentId]: restoreAfterFailedSave(prev[job.studentId], job.cleared, job.snapshot).state }));
    if (lost.length > 0) {
      toast({
        title: 'Some entries could not be put back',
        description: lost.length === 1
          ? `${job.snapshot.studentName}'s session wasn't saved, and one entry was changed again while it was saving, so the newer entry was kept.`
          : `${job.snapshot.studentName}'s session wasn't saved, and ${lost.length} entries were changed again while it was saving, so the newer entries were kept.`,
        variant: 'destructive',
      });
    }
  };
  /** addSession, reporting a thrown error as a failed save (the error was shown or logged where it happened). */
  const saveSession = async (session: Parameters<typeof addSession>[0]) => {
    try {
      return !!(await addSession(session));
    } catch {
      return false;
    }
  };


  // A date that can't be used (e.g. from a damaged draft) counts as no date, so saving asks for one.
  const validSessionDate = sessionDate && !Number.isNaN(sessionDate.getTime()) ? sessionDate : undefined;

  const handleSave = async () => {
    if (!validSessionDate) {
        toast({ title: "Error", description: "Please select a date.", variant: "destructive" });
        return;
    }
    if (selectedStudentIds.length === 0 || focusedStudentSlotIndex >= selectedStudentIds.length) {
        toast({ title: "Error", description: "Please select a student to save a session for.", variant: "destructive" });
        return;
    }
    const focusedStudentId = selectedStudentIds[focusedStudentSlotIndex];
    if (!focusedStudentId) {
        toast({ title: "Error", description: "No student is currently focused.", variant: "destructive" });
        return;
    }
    const state = studentSessionStates[focusedStudentId];
    if (!state) {
        toast({ title: "Error", description: "Session data for the focused student is missing.", variant: "destructive" });
        addErrorLog({ message: 'Session state missing for focused student on save.', source: 'DataEntryContent.handleSave', type: 'error' });
        return;
    }
    if (isStudentAccessLocked) {
        toast({ title: "Simulated Save", description: `Access is locked. Session for ${state.studentName} not saved.` });
        return;
    }
    // Nothing entered: saving would only add an empty session (e.g. Save tapped twice, or Ctrl+Enter held).
    if (!hasUnsavedEntry(state, goalDefaults)) {
        toast({ title: "Nothing to save", description: `Nothing has been entered for ${state.studentName} yet.` });
        return;
    }
    if (savingRef.current) return;
    savingRef.current = true;

    setIsSaving(true);
    // The buttons are released whatever happens, so a failed save can't leave them disabled.
    try {
      const session = sessionFromState(state, { date: validSessionDate, time: sessionTime, endTime: sessionEndTime });
      if (session.goals.length === 0) {
        toast({ title: "Info", description: `Cannot save for ${state.studentName}, no active goals with data.`, variant: "default" });
        return;
      }
      const job = startSave(focusedStudentId, state);
      const saved = await saveSession(session);
      finishSave(job, saved);
      if (saved) toast({ title: "Success", description: `Session for ${state.studentName} saved.` });
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  const handleSaveAll = async () => {
    if (!validSessionDate) {
        toast({ title: "Error", description: "Please select a date.", variant: "destructive" });
        return;
    }
    if (selectedStudentIds.length === 0) {
        toast({ title: "Error", description: "No students selected to save sessions for.", variant: "destructive" });
        return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSavingAll(true);
    try {
      let savedCount = 0, errorCount = 0, simulatedCount = 0;
      // Every card being saved is cleared at the start, then the sessions are saved one at a time.
      const jobs: { job: SaveJob; session: ReturnType<typeof sessionFromState> }[] = [];
      for (const studentId of selectedStudentIds) {
          const state = studentSessionStates[studentId];
          // Students with nothing entered get no (empty) session.
          if (!state || !hasUnsavedEntry(state, goalDefaults)) continue;
          if (isStudentAccessLocked) {
              simulatedCount++;
              continue;
          }
          const session = sessionFromState(state, { date: validSessionDate, time: sessionTime, endTime: sessionEndTime });
          if (session.goals.length === 0) continue;
          jobs.push({ job: startSave(studentId, state), session });
      }
      for (const { job, session } of jobs) {
          const saved = await saveSession(session);
          finishSave(job, saved);
          if (saved) savedCount++;
          else errorCount++;
      }
      if (savedCount > 0) toast({ title: "Success", description: `Saved ${savedCount} session(s).` });
      if (simulatedCount > 0) toast({ title: "Simulated Save", description: `${simulatedCount} session(s) not saved due to lock.` });
      if (errorCount > 0) toast({ title: "Error", description: `Failed to save ${errorCount} session(s).`, variant: "destructive" });
      if (savedCount + simulatedCount + errorCount === 0) toast({ title: "Nothing to save", description: "Nothing has been entered for these students yet." });
    } finally {
      savingRef.current = false;
      setIsSavingAll(false);
    }
  }

  // A student card's Missed button: saves a session with the reason and no goal data (attendance.ts), on the
  // session date and times. What was entered on the card is kept.
  const recordMissedSession = async (studentId: string, reason: MissedReason, note: string): Promise<boolean> => {
    const student = students.find(s => s.id === studentId);
    if (!student) return false;
    if (!validSessionDate) {
      toast({ title: 'Error', description: 'Please select a valid session date.', variant: 'destructive' });
      return false;
    }
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to record a missed session.' });
      return false;
    }
    const saved = await addSession({
      studentId, studentName: student.name, date: validSessionDate.toISOString(), time: sessionTime, endTime: sessionEndTime,
      activity: '', notes: note, goals: [], originalGoalHeaders: student.goals, missed: { reason, ...(note ? { note } : {}) },
    });
    if (saved) toast({ title: 'Missed session recorded', description: `${student.name}: ${MISSED_REASON_SHORT[reason]}, ${formatDate(validSessionDate)}.` });
    return !!saved;
  };

  const handleReset = () => {
    if (selectedStudentIds.length === 0 || focusedStudentSlotIndex >= selectedStudentIds.length) {
        toast({ title: "Info", description: "No student is focused to reset data for.", variant: "default" });
        return;
    }
    const focusedStudentId = selectedStudentIds[focusedStudentSlotIndex];
    resetSessionStateForStudent(focusedStudentId);
    toast({ title: "Data Reset", description: `Current unsaved data for the focused student has been reset.` });
    setIsResetConfirmationOpen(false);
  }

  const handleInputChange = (studentId: string, field: 'activity' | 'notes', value: string) => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.', variant: 'default' });
      return;
    }
    setStudentSessionStates(prev => ({
      ...prev,
      [studentId]: { ...prev[studentId], [field]: value },
    }));
  };

  const handleServiceMinutesChange = (studentId: string, next: Partial<Record<ServiceType, number>> | undefined) => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.', variant: 'default' });
      return;
    }
    setStudentSessionStates(prev => ({
      ...prev,
      [studentId]: { ...prev[studentId], serviceMinutes: next },
    }));
  };

  const handleAccessBarriersChange = (studentId: string, next: AccessBarrier[] | undefined) => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.', variant: 'default' });
      return;
    }
    setStudentSessionStates(prev => ({
      ...prev,
      [studentId]: { ...prev[studentId], accessBarriers: next },
    }));
  };
  
  const handleGoalDataChange = useCallback((studentId: string, goalId: string, updatedFieldName: string, newData: GoalDataUpdater) => {
    setStudentSessionStates(prevStates => {
        const studentState = prevStates[studentId];
        if (!studentState) return prevStates;
        const goal = studentState.originalGoalHeaders.find((g: any) => g.id === goalId);
        if (!goal) return prevStates;
        const currentData = studentState.goalData[goalId] || freshGoalData(goal);
        const resolvedData = typeof newData === 'function' ? newData(currentData) : newData;
        if (resolvedData === currentData) return prevStates;
        // Marks the goal as worked on this session, so reports count it even when its values equal the
        // starting ones (e.g. a rating left at 3).
        const processedData = { ...resolvedData, recorded: true };
        return { ...prevStates, [studentId]: { ...studentState, goalData: { ...studentState.goalData, [goalId]: processedData } } };
    });
  }, []);

  // The focused goal is kept as a position in the card's visible goals (what the card, the hotkeys and Pick Goal
  // all index). When that list changes on its own (Show Archived Goals, a goal added or archived mid-session, the
  // card rebuilt after Save or Reset), the position is moved to stay on the same goal; before, the hotkeys then
  // scored whichever goal had moved into that position. A focus change made together with the list change (the
  // move arrows) is the new focus, and is kept.
  const visibleGoalIdsByStudent = useMemo(() => Object.fromEntries(Object.entries(studentSessionStates).map(([studentId, state]) =>
    [studentId, state.originalGoalHeaders.filter(g => !g.isArchived || showArchivedByStudentId[studentId]).map(g => g.id)])) as Record<string, string[]>,
  [studentSessionStates, showArchivedByStudentId]);
  const focusAnchorRef = useRef<{ goalId: Record<string, string | undefined>; index: Record<string, number | undefined>; ids: Record<string, string[]> }>({ goalId: {}, index: {}, ids: {} });
  useEffect(() => {
    const anchor = focusAnchorRef.current;
    const moves: Record<string, number> = {};
    for (const [studentId, ids] of Object.entries(visibleGoalIdsByStudent)) {
      const index = focusedGoalIndexByStudentId[studentId] ?? 0;
      const listChanged = (anchor.ids[studentId] ?? []).join('\u0000') !== ids.join('\u0000');
      const focusChanged = anchor.index[studentId] !== index;
      if (!focusChanged && listChanged && anchor.goalId[studentId]) {
        const at = ids.indexOf(anchor.goalId[studentId]!);
        if (at >= 0 && at !== index) moves[studentId] = at;
      }
      anchor.ids[studentId] = ids;
      anchor.index[studentId] = moves[studentId] ?? index;
      anchor.goalId[studentId] = ids[moves[studentId] ?? index] ?? anchor.goalId[studentId];
    }
    if (Object.keys(moves).length) setFocusedGoalIndexByStudentId(prev => ({ ...prev, ...moves }));
  }, [visibleGoalIdsByStudent, focusedGoalIndexByStudentId]);

  // The highlighted goal is always among the goals the card shows: cycling with the hotkeys past the first ten
  // shows more of the list, instead of scoring a goal that isn't on screen.
  useEffect(() => {
    const more: Record<string, number> = {};
    for (const [studentId, index] of Object.entries(focusedGoalIndexByStudentId)) {
      const shown = visibleGoalCountByStudentId[studentId] ?? 10;
      if (index >= shown && index < (visibleGoalIdsByStudent[studentId]?.length ?? 0)) more[studentId] = Math.ceil((index + 1) / 10) * 10;
    }
    if (Object.keys(more).length) setVisibleGoalCountByStudentId(prev => ({ ...prev, ...more }));
  }, [focusedGoalIndexByStudentId, visibleGoalCountByStudentId, visibleGoalIdsByStudent]);

  const handleMoveGoal = useCallback((studentId: string, goalId: string, direction: 'up' | 'down') => {
    setStudentSessionStates(prevStates => {
        const studentState = prevStates[studentId];
        if (!studentState) return prevStates;
        const goals = moveGoal(studentState.originalGoalHeaders, goalId, direction);
        if (!goals) return prevStates;
        const visibleGoals = goals.filter((g: any) => !g.isArchived || showArchivedByStudentId[studentId]);
        const newFocusedIndexInVisible = visibleGoals.findIndex((g: any) => g.id === goalId);
        setFocusedGoalIndexByStudentId(prev => ({ ...prev, [studentId]: newFocusedIndexInVisible !== -1 ? newFocusedIndexInVisible : 0 }));
        return { ...prevStates, [studentId]: { ...studentState, originalGoalHeaders: goals } };
    });
  }, [showArchivedByStudentId, setStudentSessionStates]);

  const addStudentSlot = useCallback(() => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.' });
      return;
    }
    const availableStudent = activeStudents.find(s => !selectedStudentIds.includes(s.id));
    if (availableStudent) {
      const newIndex = selectedStudentIds.length;
      setSelectedStudentIds(prevIds => [...prevIds, availableStudent.id]);
      setFocusedStudentSlotIndex(newIndex);
    } else {
      toast({ title: "Info", description: "No more unique available students to add.", variant: "default" });
    }
  }, [activeStudents, selectedStudentIds, toast, setSelectedStudentIds, setFocusedStudentSlotIndex, isStudentAccessLocked]);

  const applyRemoveStudentSlot = useCallback((indexToRemove: number) => {
    startingStudentHandled.current = true;
    setSelectedStudentIds(prev => {
      const currentFocusedId = prev[focusedStudentSlotIndex];
      const newSelectedIds = prev.filter((_, i) => i !== indexToRemove);

      if (newSelectedIds.length === 0) {
          setFocusedStudentSlotIndex(0);
      } else {
          let newFocusIndex = newSelectedIds.indexOf(currentFocusedId);
          if (newFocusIndex === -1) {
              newFocusIndex = Math.min(indexToRemove, newSelectedIds.length - 1);
              newFocusIndex = Math.max(0, newFocusIndex);
          }
          setFocusedStudentSlotIndex(newFocusIndex);
      }
      return newSelectedIds;
    });
  }, [focusedStudentSlotIndex, setSelectedStudentIds, setFocusedStudentSlotIndex]);

  // Removing a slot or switching it to another student would hide the slot's unsaved entries (they'd stay in
  // the background and come back later), so that asks first and the entries are discarded if confirmed.
  const [pendingSlotChange, setPendingSlotChange] = useState<{ studentId: string; studentName: string; apply: () => void } | null>(null);
  const guardSlotChange = useCallback((index: number, apply: () => void) => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.' });
      return;
    }
    const outgoingId = selectedStudentIds[index];
    const state = outgoingId ? studentSessionStates[outgoingId] : undefined;
    if (state && (inFlightSaves.some(s => s.studentId === outgoingId) || hasUnsavedEntry(state, goalDefaults))) {
      setPendingSlotChange({ studentId: outgoingId, studentName: state.studentName, apply });
      return;
    }
    apply();
  }, [isStudentAccessLocked, selectedStudentIds, studentSessionStates, inFlightSaves, goalDefaults, toast]);
  const handleStudentSelect = useCallback((studentId: string, index: number) => {
    if (selectedStudentIds[index] === studentId) return;
    guardSlotChange(index, () => applyStudentSelect(studentId, index));
  }, [guardSlotChange, applyStudentSelect, selectedStudentIds]);
  // Remove All: empties Data Entry, always after asking. The question names anyone with unsaved entries, which are
  // discarded if confirmed.
  const [confirmRemoveAll, setConfirmRemoveAll] = useState<string[] | null>(null);
  const applyRemoveAll = useCallback(() => {
    startingStudentHandled.current = true;
    selectedStudentIds.forEach(id => resetSessionStateForStudent(id));
    setSelectedStudentIds([]);
    setFocusedStudentSlotIndex(0);
    setConfirmRemoveAll(null);
  }, [selectedStudentIds, resetSessionStateForStudent, setSelectedStudentIds, setFocusedStudentSlotIndex]);
  const removeAllStudents = useCallback(() => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.' });
      return;
    }
    const unsaved = selectedStudentIds
      .filter(id => inFlightSaves.some(s => s.studentId === id) || hasUnsavedEntry(studentSessionStates[id], goalDefaults))
      .map(id => studentSessionStates[id]?.studentName ?? 'A student');
    setConfirmRemoveAll(unsaved);
  }, [isStudentAccessLocked, selectedStudentIds, inFlightSaves, studentSessionStates, goalDefaults, toast]);

  const removeStudentSlot = useCallback((indexToRemove: number) => {
    guardSlotChange(indexToRemove, () => applyRemoveStudentSlot(indexToRemove));
  }, [guardSlotChange, applyRemoveStudentSlot]);

  // Load Group: the group's (active) students fill the slots, in the group's order. A student already in a slot
  // with unsaved entries (or a save in progress) keeps their slot (after the group), so nothing entered is lost.
  const loadGroup = useCallback((group: StudentGroup) => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.' });
      return;
    }
    const ids = group.studentIds.filter(id => activeStudents.some(s => s.id === id));
    if (ids.length === 0) {
      toast({ title: 'Nothing to load', description: `${group.name} has no active students.` });
      return;
    }
    const kept = selectedStudentIds.filter(id => !ids.includes(id) && (inFlightSaves.some(s => s.studentId === id) || hasUnsavedEntry(studentSessionStates[id], goalDefaults)));
    setSelectedStudentIds([...ids, ...kept]);
    setFocusedStudentSlotIndex(0);
    toast({
      title: `Loaded ${group.name}`,
      description: `${ids.length} student${ids.length === 1 ? '' : 's'}${kept.length ? `; kept ${kept.length} with unsaved entries` : ''}.`,
    });
  }, [isStudentAccessLocked, activeStudents, selectedStudentIds, inFlightSaves, studentSessionStates, goalDefaults, setSelectedStudentIds, setFocusedStudentSlotIndex, toast]);

  // The dashboard's group buttons open Data Entry as /data-entry?group=<id>: that group is loaded once, when the
  // students are there to load and their cards are built. Before the cards are built (with any unsaved entries
  // restored from the draft), loadGroup can't see who has unsaved entries: it would drop those students, and the
  // draft would then be saved again without them.
  // The link is then taken out of the address, so reopening or reloading the page doesn't load the group again
  // over the students chosen since.
  const searchParams = useSearchParams();
  const groupFromLink = searchParams.get('group');
  const studentFromLink = searchParams.get('studentId');
  const goalFromLink = searchParams.get('goalId');
  const router = useRouter();
  const groupLinkHandled = useRef(false);
  useEffect(() => {
    if (!groupFromLink || groupLinkHandled.current || activeStudents.length === 0 || !statesBuilt) return;
    groupLinkHandled.current = true;
    const group = getStudentGroups(uid).find(g => g.id === groupFromLink);
    if (group) loadGroup(group);
    else toast({ title: 'Group not found', description: 'That group has been deleted. Choose one with Load Group.' });
    router.replace('/data-entry', { scroll: false });
  }, [groupFromLink, activeStudents.length, statesBuilt, uid, loadGroup, toast, router]);

  // A student's goal opened from their profile (src/lib/student-nav.ts keeps the request on the device, not in
  // the address); an old link with ?studentId=&goalId= still works and is then taken out of the address.
  const studentLinkHandled = useRef(false);
  useEffect(() => {
    if (studentLinkHandled.current || activeStudents.length === 0 || !statesBuilt || isStudentAccessLocked) return;
    const request = studentFromLink ? { studentId: studentFromLink, goalId: goalFromLink ?? undefined } : takeDataEntryRequest();
    if (!request) return;
    studentLinkHandled.current = true;
    const targetStudent = activeStudents.find(s => s.id === request.studentId);
    if (targetStudent) {
      let slotIndex = selectedStudentIds.indexOf(targetStudent.id);
      if (slotIndex === -1) {
        slotIndex = selectedStudentIds.length;
        setSelectedStudentIds(prev => (prev.includes(targetStudent.id) ? prev : [...prev, targetStudent.id]));
      }
      setFocusedStudentSlotIndex(slotIndex);
      if (request.goalId) {
        const activeGoals = (targetStudent.goals || []).filter(g => !g.isArchived);
        const goalIndex = activeGoals.findIndex(g => g.id === request.goalId);
        if (goalIndex !== -1) {
          setFocusedGoalIndexByStudentId(prev => ({ ...prev, [targetStudent.id]: goalIndex }));
        }
      }
    }
    if (studentFromLink) router.replace('/data-entry', { scroll: false });
  }, [studentFromLink, goalFromLink, activeStudents, statesBuilt, isStudentAccessLocked, selectedStudentIds, setSelectedStudentIds, setFocusedStudentSlotIndex, setFocusedGoalIndexByStudentId, router]);

  // Editing the student (name, goals) from Data Entry is also covered by the Student Access Lock.
  const openEditStudentModalUnlocked = useCallback((student: Student) => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.' });
      return;
    }
    openEditStudentModal(student);
  }, [isStudentAccessLocked, openEditStudentModal, toast]);

  const availableStudentsForDropdown = useMemo(() => {
    return activeStudents.filter(s => !selectedStudentIds.includes(s.id));
  }, [activeStudents, selectedStudentIds]);

  const handleOpenResetConfirmation = () => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Student access is locked. Unlock to make changes.' });
      return;
    }
    if (selectedStudentIds.length === 0) {
      toast({ title: "Info", description: "No students selected to reset data for.", variant: "default" });
      return;
    }
    setIsResetConfirmationOpen(true);
  };
  
  const studentSlotsForModal = useMemo(() => {
    const activeStudentsInSlots = selectedStudentIds
      .map(id => students.find(s => s.id === id))
      .filter((s): s is Student => !!s);
    return activeStudentsInSlots.map((student, index) => ({
      id: index.toString(),
      name: student.name,
    }));
  }, [selectedStudentIds, students]);
  
  const focusedStudentIdForModal = useMemo(() => {
    return focusedStudentSlotIndex.toString();
  }, [focusedStudentSlotIndex]);

  const handleSelectStudentFromModal = (indexStr: string) => {
    setFocusedStudentSlotIndex(parseInt(indexStr, 10));
    setSelectionModalType(null);
  };
  
  const activeStudentsInSlots = useMemo(() => selectedStudentIds
      .map(id => students.find(s => s.id === id))
      .filter((s): s is Student => !!s), [selectedStudentIds, students]);

  const localHandleGoalDataChange = useCallback((studentId: string, goalId: string, field: string, value: any) => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Unlock to make changes.', variant: 'default' });
      return;
    }
    handleGoalDataChange(studentId, goalId, field, value);
  }, [isStudentAccessLocked, handleGoalDataChange, toast]);


  // Records a hotkey's data for a goal. Works from the latest state, so keys pressed in quick
  // succession all count.
  const applyHotkeyToGoal = useCallback((studentId: string, goalId: string, key: string) => {
    if (isStudentAccessLocked) {
      toast({ title: 'Access Locked', description: 'Unlock to make changes.', variant: 'default' });
      return;
    }
    setStudentSessionStates(prevStates => {
      const studentState = prevStates[studentId];
      const goal = studentState?.originalGoalHeaders.find(g => g.id === goalId);
      if (!studentState || !goal || goal.isArchived) return prevStates;
      const type = captureTypeOf(goal);
      const current = studentState.goalData[goalId] || freshGoalData(goal);
      const next = applyGoalHotkey(type, key, current, hotkeyList(goal), usesPromptCounters(goal));
      if (!next) return prevStates;
      return { ...prevStates, [studentId]: { ...studentState, goalData: { ...studentState.goalData, [goalId]: { ...next, recorded: true } } } };
    });
  }, [isStudentAccessLocked, toast]);

  useDataEntryShortcuts({
    selectedStudentIds, focusedStudentSlotIndex, studentSessionStates, showArchivedByStudentId, focusedGoalIndexByStudentId,
    activeStudentsInSlots, isStudentAccessLocked, setFocusedStudentSlotIndex, setFocusedGoalIndexByStudentId,
    setSelectionModalType, addStudentSlot, removeStudentSlot, openEditStudent: openEditStudentModalUnlocked,
    requestAccessLock, save: handleSaveAll, applyHotkeyToGoal,
  });

  const { rootRef, headerRef, cardsRegionRef, saveBarRef, viewportProbeRef, cardScroll, scrollCards } = useDataEntryLayout(selectedStudentIds.length);

  return (
    <ConfettiProvider>
      <div ref={rootRef} className="flex flex-col h-full">
        <div ref={viewportProbeRef} aria-hidden className="pointer-events-none invisible fixed inset-y-0 left-0 w-px" />
        <GoalFocusManager
          focusedStudentSlotIndex={focusedStudentSlotIndex}
          studentId={selectedStudentIds[focusedStudentSlotIndex]}
          focusedGoalIndex={focusedGoalIndexByStudentId[selectedStudentIds[focusedStudentSlotIndex]]}
          studentState={studentSessionStates[selectedStudentIds[focusedStudentSlotIndex]]}
          showArchived={showArchivedByStudentId[selectedStudentIds[focusedStudentSlotIndex]]}
        />
        <AccessLockDialog
          uid={uid}
          mode={accessLockDialog}
          onClose={() => setAccessLockDialog(null)}
          onDone={() => { setIsStudentAccessLocked(accessLockDialog === 'set'); setAccessLockDialog(null); }}
          onForgot={() => {
            // Discarding unsaved entries unlocks only this Data Entry session. The stored PIN stays
            // set, so the next lock still needs it; forgetting the PIN is no longer a way to clear it.
            Object.keys(studentSessionStates).forEach(resetSessionStateForStudent);
            setIsStudentAccessLocked(false);
            setAccessLockDialog(null);
            toast({ title: 'Unlocked', description: 'Unsaved entries were discarded. The PIN is still set and will be needed the next time you lock.' });
          }}
        />
        {pendingSlotChange && (
          <LazyBoundary label="Confirmation dialog" onDismiss={() => setPendingSlotChange(null)}>
            <Suspense fallback={null}>
              <ConfirmationModal
                isOpen={!!pendingSlotChange}
                onClose={() => setPendingSlotChange(null)}
                onConfirm={() => {
                  resetSessionStateForStudent(pendingSlotChange.studentId);
                  pendingSlotChange.apply();
                  setPendingSlotChange(null);
                }}
                title={`Discard ${pendingSlotChange.studentName}'s unsaved data?`}
                description={`${pendingSlotChange.studentName} has data entered that hasn't been saved. Save it first, or continue to discard it.`}
                confirmText="Discard and Continue"
              />
            </Suspense>
          </LazyBoundary>
        )}
        {confirmRemoveAll && (
          <LazyBoundary label="Confirmation dialog" onDismiss={() => setConfirmRemoveAll(null)}>
            <Suspense fallback={null}>
              <ConfirmationModal
                isOpen={!!confirmRemoveAll}
                onClose={() => setConfirmRemoveAll(null)}
                onConfirm={applyRemoveAll}
                title={confirmRemoveAll.length ? 'Remove all students and discard unsaved data?' : (selectedStudentIds.length === 1 ? 'Remove the student?' : `Remove all ${selectedStudentIds.length} students?`)}
                description={confirmRemoveAll.length
                  ? `${confirmRemoveAll.join(', ')} ${confirmRemoveAll.length === 1 ? 'has' : 'have'} data entered that hasn't been saved. Use Save All first to keep it, or continue to discard it.`
                  : 'They are taken out of Data Entry. Their saved sessions and goals aren\'t affected.'}
                confirmText={confirmRemoveAll.length ? 'Discard and Remove All' : 'Remove All'}
              />
            </Suspense>
          </LazyBoundary>
        )}
        {isResetConfirmationOpen && (
          <LazyBoundary label="Confirmation dialog" onDismiss={() => setIsResetConfirmationOpen(false)}>
            <Suspense fallback={null}>
              <ConfirmationModal
                isOpen={isResetConfirmationOpen}
                onClose={() => setIsResetConfirmationOpen(false)}
                onConfirm={handleReset}
                title="Reset This Student?"
                description="This clears the activity, notes and data entered but not saved for the highlighted student. It can't be undone."
                confirmText="Yes, Reset Data"
              />
            </Suspense>
          </LazyBoundary>
        )}
        {selectionModalType === 'student' && (
          <SelectionModal
            isOpen={selectionModalType === 'student'}
            onClose={() => setSelectionModalType(null)}
            title="Select Focused Student"
            items={studentSlotsForModal}
            onSelect={handleSelectStudentFromModal}
            selectedId={focusedStudentIdForModal}
          />
        )}
        
        {/* Draft recovery: the autosave could not store the unsaved entries on this device, so they
            live only in memory on this screen. The indicator names whose entries are at risk and
            offers a retry; saving the sessions keeps them regardless of the draft. It shows only
            while there are unsaved entries to lose. */}
        {draftFailure && unsavedStudentNames.length > 0 && (
          <Alert variant="destructive" className="mb-3 flex-shrink-0">
            <TriangleAlert className="h-4 w-4" />
            <AlertTitle>Unsaved work could not be saved on this device{ draftFailure.quota ? ' — storage is full' : '' }</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>
                {unsavedStudentNames.join(', ')} {unsavedStudentNames.length === 1 ? 'has' : 'have'} entries that are
                only kept on this screen. If you leave Data Entry before saving, they will be lost.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={retryDraftSave}>Try saving the draft again</Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        <div ref={headerRef} className="flex-shrink-0">
          <DataEntryHeaderCard
            isHeaderCardCollapsed={isHeaderCardCollapsed}
            setIsHeaderCardCollapsed={setIsHeaderCardCollapsed}
            dataEntrySessionDate={sessionDate}
            setDataEntrySessionDate={chooseSessionDate}
            dataEntrySessionTime={sessionTime}
            setDataEntrySessionTime={chooseSessionTime}
            dataEntrySessionEndTime={sessionEndTime}
            setDataEntrySessionEndTime={chooseSessionEndTime}
            onResetToNow={resetSessionToNow}
            onResetToBefore={resetSessionToBefore}
            isStudentAccessLocked={isStudentAccessLocked}
            setIsStudentAccessLocked={requestAccessLock}
          />
        </div>

        <div ref={cardsRegionRef} className="flex-grow min-h-0 relative group">
          <ScrollArea 
            className="h-full w-full" 
          >
            {/* The session's date, for behavior times changed by hand (they go on the session's day). */}
            <SessionDateProvider date={validSessionDate}>
              <StudentCardsList
                  dataEntrySelectedStudentIds={selectedStudentIds}
                  students={students}
                  dataEntryStudentSessionStates={studentSessionStates}
                  dataEntryFocusedStudentSlotIndex={focusedStudentSlotIndex}
                  availableStudentsForDropdown={availableStudentsForDropdown}
                  dataEntryShowArchivedByStudentId={showArchivedByStudentId}
                  setDataEntryShowArchivedByStudentId={setShowArchivedByStudentId}
                  dataEntryVisibleGoalCountByStudentId={visibleGoalCountByStudentId}
                  setDataEntryVisibleGoalCountByStudentId={setVisibleGoalCountByStudentId}
                  dataEntryFocusedGoalIndexByStudentId={focusedGoalIndexByStudentId}
                  setDataEntryFocusedGoalIndexByStudentId={setFocusedGoalIndexByStudentId}
                  setDataEntryFocusedStudentSlotIndex={setFocusedStudentSlotIndex}
                  openEditStudentModal={openEditStudentModalUnlocked}
                  handleStudentSelect={handleStudentSelect}
                  removeStudentSlot={removeStudentSlot}
                  handleInputChange={handleInputChange}
                  sessionDuration={sessionMinutes({ time: sessionTime, endTime: sessionEndTime })}
                  handleServiceMinutesChange={handleServiceMinutesChange}
                  handleAccessBarriersChange={handleAccessBarriersChange}
                  handleGoalDataChange={localHandleGoalDataChange}
                  handleMoveGoal={handleMoveGoal}
                  recordMissedSession={recordMissedSession}
                  addStudentSlot={addStudentSlot}
                  isStudentAccessLocked={isStudentAccessLocked}
              />
            </SessionDateProvider>
            {/* Without a horizontal scrollbar the scroll area hides sideways overflow, so swiping, a trackpad or
                Shift+wheel couldn't move the cards (only the arrows in the save bar could). */}
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
        </div>
        
        {selectedStudentIds.length > 0 && (
          <DataEntrySaveBar
            barRef={saveBarRef}
            touchControls={{
              activeStudentsInSlots, studentSessionStates, focusedStudentSlotIndex, setFocusedStudentSlotIndex,
              focusedGoalIndexByStudentId, setFocusedGoalIndexByStudentId, showArchivedByStudentId,
              selectionModalType, setSelectionModalType,
            }}
            onLoadGroup={loadGroup}
            onRemoveAll={removeAllStudents}
            isStudentAccessLocked={isStudentAccessLocked}
            cardScroll={cardScroll}
            onScrollCards={scrollCards}
            canAddStudent={selectedStudentIds.length < activeStudents.length}
            onAddStudent={addStudentSlot}
            onReset={handleOpenResetConfirmation}
            onSave={handleSave}
            onSaveAll={handleSaveAll}
            isSaving={isSaving}
            isSavingAll={isSavingAll}
          />
        )}
        {selectedStudentIds.length === 0 && (
            <Card className="mt-6 flex-shrink-0">
              <CardContent className="p-8 text-center text-muted-foreground">
                  <Info className="h-10 w-10 mx-auto mb-3 text-primary"/>
                  <p className="text-lg mb-4">No students selected for data entry.</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button variant="outline" onClick={addStudentSlot}>
                      <PlusCircle className="mr-2 h-5 w-5" />
                      Add a Student
                    </Button>
                    <LoadGroupMenu onLoad={loadGroup} disabled={isStudentAccessLocked} />
                  </div>
                  {students.length === 0 && (
                    <div className="mt-4 space-y-2 text-sm">
                      <p>You don&apos;t have any students yet. Add one first, then come back to record a session.</p>
                      <Button onClick={openAddStudentModal}><PlusCircle className="mr-2 h-4 w-4" aria-hidden />Add Student</Button>
                    </div>
                  )}
              </CardContent>
            </Card>
          )}
      </div>
    </ConfettiProvider>
  );
}

    