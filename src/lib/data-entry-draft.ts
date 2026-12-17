import type { Goal, StudentSessionState } from './types';
import { goalKindOf, type DraftedEntry } from './data-entry-session';
import * as secureStore from './secure-store';
import { clearStorageFailure, reportStorageFailure } from './storage-failure';
import { CROSS_TAB_PREFIX, KEY_PREFIX } from './storage-names';

// Unsaved Data Entry work, kept on the device so it is still there after switching pages, closing the app
// or reloading. It is updated on every change; a student drops out of it once their session is saved or
// reset (nothing left that differs from the starting values).
//
// A failed save is no longer swallowed: saveDataEntryDraft returns whether the draft landed, and records
// the failure (shown as a persistent warning on the Data Entry screen until a save lands) — the entries
// themselves stay in memory on that screen, so the user can still save the sessions or retry the draft.

const DRAFT_KEY_BASE = `${KEY_PREFIX}data_entry_draft_v1`;

const draftKey = (uid: string | undefined) => `${DRAFT_KEY_BASE}_${uid}`;
/** The draft's storage key (for matching a background write failure back to the draft). */
export const dataEntryDraftKey = draftKey;

export interface DataEntryDraft {
  savedAt: string; // ISO
  sessionDate?: string; // ISO
  /** Whether the teacher picked sessionDate (a past date kept for later sessions too), not just "now" when it was saved. */
  sessionDateChosen?: boolean;
  sessionTime: string;
  sessionEndTime: string;
  selectedStudentIds: string[];
  focusedStudentSlotIndex: number;
  focusedGoalIndexByStudentId: Record<string, number>;
  isStudentAccessLocked: boolean;
  isHeaderCardCollapsed: boolean;
  /** Each student's entry; `goalKinds` (added later, so missing in older drafts) checks it still fits the goals on restore. */
  students: Record<string, DraftedEntry>;
}

export function loadDataEntryDraft(uid: string | undefined): DataEntryDraft | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const stored = secureStore.getItem(draftKey(uid));
    if (!stored) return null;
    const draft = JSON.parse(stored) as DataEntryDraft;
    return draft && typeof draft === 'object' && draft.students && Array.isArray(draft.selectedStudentIds) ? draft : null;
  } catch {
    return null;
  }
}

/**
 * Saves the draft; true when it landed (or there was no user to save it for). False when storage is
 * full or unavailable — and the failure is recorded, so the Data Entry screen can show that the
 * unsaved work is only in memory until it is saved or the draft is retried. A later successful
 * save clears the failure. Note this only covers the synchronous write: with passcode protection
 * on, the encrypted write lands in the background, and a failure there is reported through the
 * secure-store write-error handler instead (matched back to the draft by its key).
 */
export function saveDataEntryDraft(uid: string | undefined, draft: DataEntryDraft): boolean {
  if (!uid) return true;
  try {
    secureStore.setItem(draftKey(uid), JSON.stringify(draft));
    // With protection on the write finishes in the background: the warning clears once it is stored, not
    // before (clearing early made every later failure look new, so it was reported again on every save).
    secureStore.afterStored(draftKey(uid), () => clearStorageFailure('draft'));
    return true;
  } catch (error) {
    reportStorageFailure('draft', error);
    return false;
  }
}

type DraftEntry = DataEntryDraft['students'][string];

/** A student's entry as the draft stores it, with the kind of each goal it was entered for (see goalKindOf). */
export function draftEntryOf(state: DraftEntry & { originalGoalHeaders?: Goal[] }): DraftEntry {
  const goalKinds = state.originalGoalHeaders
    ? Object.fromEntries(state.originalGoalHeaders.map(goal => [goal.id, goalKindOf(goal)]))
    : state.goalKinds;
  return {
    activity: state.activity, notes: state.notes, goalData: state.goalData,
    ...(state.serviceMinutes ? { serviceMinutes: state.serviceMinutes } : {}),
    ...(state.accessBarriers?.length ? { accessBarriers: state.accessBarriers } : {}),
    ...(goalKinds ? { goalKinds } : {}),
  };
}

/** What was entered, without the goal kinds (for telling whether two entries hold the same work). */
const enteredWork = (entry: DraftEntry) => {
  const { goalKinds: _kinds, ...work } = draftEntryOf(entry);
  return JSON.stringify(work);
};

/**
 * Takes a student's entry out of the stored draft once their session is saved, if it is still exactly what was
 * saved. The Data Entry screen keeps a saving student's entry in the draft until the save lands (so closing the app
 * mid-save loses nothing) and normally rewrites the draft when it does; but if the screen was left while the save
 * ran, nothing would, and the saved entry came back as unsaved work the next time (saving it again made a
 * duplicate session). An entry that changed since (new work typed in) is left alone.
 */
export function forgetSavedDraftEntry(
  uid: string | undefined,
  studentId: string,
  saved: DraftEntry,
  replacement?: DraftEntry,
): void {
  const draft = loadDataEntryDraft(uid);
  const stored = draft?.students[studentId];
  if (!draft || !stored || enteredWork(stored) !== enteredWork(saved)) return;
  if (replacement) {
    saveDataEntryDraft(uid, { ...draft, students: { ...draft.students, [studentId]: draftEntryOf(replacement) } });
    return;
  }
  const { [studentId]: _saved, ...rest } = draft.students;
  saveDataEntryDraft(uid, { ...draft, students: rest });
}

/** Whether two entries hold the same entered work (activity, notes, goal data, service minutes). */
export function sameEnteredWork(a: DraftEntry, b: DraftEntry): boolean {
  return enteredWork(a) === enteredWork(b);
}

// Saves still running, keyed by unique save id (not student), for every Data Entry screen (including one that has
// since been left). Multiple saves for the same student can be in flight at once (e.g. a reopened screen starts a
// new save while an earlier visit's save is still writing), so keying by save id ensures a newer save never
// replaces an older snapshot. Screens subscribe with useSyncExternalStore so a save ending between render and effect
// never leaves an entry stuck "saving", and recent ended outcomes let a newly mounted screen catch up on failures.
export interface InFlightDraftSave<T extends DraftEntry = DraftEntry> {
  id: number;
  uid: string | undefined;
  studentId: string;
  snapshot: T;
  owner: object;
}

export interface EndedDraftSave<T extends DraftEntry = DraftEntry> extends InFlightDraftSave<T> {
  saved: boolean;
}

let nextSaveId = 1;
const savesInFlight = new Map<number, InFlightDraftSave>();
let inFlightSnapshot: readonly InFlightDraftSave[] = [];
const endedSaves = new Map<number, EndedDraftSave>();
const MAX_ENDED_HISTORY = 50;

const registryListeners = new Set<() => void>();
type SaveListener = (event: EndedDraftSave) => void;
const saveListeners = new Set<SaveListener>();

function emitRegistryChange(): void {
  inFlightSnapshot = [...savesInFlight.values()];
  for (const listener of [...registryListeners]) listener();
}

/** Current saves in progress (referentially stable between changes, for useSyncExternalStore). */
export function getInFlightDraftSaves(): readonly InFlightDraftSave[] {
  return inFlightSnapshot;
}

/** Subscribes to changes in the in-flight saves list (for useSyncExternalStore). */
export function subscribeInFlightDraftSaves(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => { registryListeners.delete(listener); };
}

/** Every save currently in progress for this user and student (in start order). */
export function draftEntriesSaving<T extends DraftEntry = DraftEntry>(
  uid: string | undefined,
  studentId: string,
): InFlightDraftSave<T>[] {
  return inFlightSnapshot.filter(s => s.uid === uid && s.studentId === studentId) as InFlightDraftSave<T>[];
}

/** Whether any in-flight save for this user and student holds the same entered work as `entry`. */
export function hasInFlightSaveMatching(
  uid: string | undefined,
  studentId: string,
  entry: DraftEntry,
): boolean {
  return inFlightSnapshot.some(s => s.uid === uid && s.studentId === studentId && sameEnteredWork(s.snapshot, entry));
}

/** Outcome of a save that has already ended (closes the render-to-effect gap on a reopened screen). */
export function getEndedDraftSave<T extends DraftEntry = DraftEntry>(saveId: number): EndedDraftSave<T> | undefined {
  return endedSaves.get(saveId) as EndedDraftSave<T> | undefined;
}

/** Records that `owner` (a Data Entry screen) started saving `snapshot` for the student. Returns a unique save id. */
export function beginDraftEntrySave(
  uid: string | undefined,
  studentId: string,
  snapshot: DraftEntry,
  owner: object,
): number {
  const id = nextSaveId++;
  savesInFlight.set(id, { id, uid, studentId, snapshot, owner });
  emitRegistryChange();
  return id;
}

/**
 * Restores a failed save's snapshot into the stored draft when the draft has no newer unsaved work for that student
 * (either empty, or currently holding only another in-flight save's snapshot). If no draft exists yet, creates a
 * minimal draft; if the student is missing from selectedStudentIds, adds them back so reopening doesn't drop them.
 */
function restoreFailedDraftEntry(uid: string | undefined, studentId: string, failed: DraftEntry): void {
  const draft = loadDataEntryDraft(uid);
  if (!draft) {
    saveDataEntryDraft(uid, {
      savedAt: new Date().toISOString(),
      sessionTime: '',
      sessionEndTime: '',
      selectedStudentIds: [studentId],
      focusedStudentSlotIndex: 0,
      focusedGoalIndexByStudentId: {},
      isStudentAccessLocked: false,
      isHeaderCardCollapsed: false,
      students: { [studentId]: draftEntryOf(failed) },
    });
    return;
  }
  const stored = draft.students[studentId];
  if (stored && !hasInFlightSaveMatching(uid, studentId, stored)) return;
  const selectedStudentIds = draft.selectedStudentIds.includes(studentId)
    ? draft.selectedStudentIds
    : [...draft.selectedStudentIds, studentId];
  saveDataEntryDraft(uid, {
    ...draft,
    selectedStudentIds,
    students: { ...draft.students, [studentId]: draftEntryOf(failed) },
  });
}

/**
 * Ends a save begun with beginDraftEntrySave: removes it by save id, updates the stored draft (removing its own
 * snapshot on success — or keeping another in-flight save's snapshot if one remains — or restoring it on failure if
 * the draft holds no newer unsaved work), notifies other open tabs on success so they clear matching cards instead
 * of saving twice, and notifies every Data Entry screen listening.
 */
export function endDraftEntrySave(saveId: number, saved: boolean): void {
  const entry = savesInFlight.get(saveId);
  if (!entry) return;
  savesInFlight.delete(saveId);
  // Refresh snapshot before draft updates so hasInFlightSaveMatching / draftEntriesSaving see only remaining saves.
  inFlightSnapshot = [...savesInFlight.values()];
  const ended: EndedDraftSave = { ...entry, saved };
  endedSaves.set(saveId, ended);
  if (endedSaves.size > MAX_ENDED_HISTORY) {
    const oldest = endedSaves.keys().next().value;
    if (oldest !== undefined) endedSaves.delete(oldest);
  }
  if (saved) {
    const remaining = draftEntriesSaving(entry.uid, entry.studentId);
    const fallback = remaining.length > 0 ? remaining[remaining.length - 1].snapshot : undefined;
    forgetSavedDraftEntry(entry.uid, entry.studentId, entry.snapshot, fallback);
    postDraftEntrySaved(entry.uid, entry.studentId, entry.snapshot);
  } else {
    restoreFailedDraftEntry(entry.uid, entry.studentId, entry.snapshot);
  }
  for (const listener of [...registryListeners]) listener();
  for (const listener of [...saveListeners]) listener(ended);
}

/** Hears every save ended with endDraftEntrySave. Returns the unsubscribe function. */
export function subscribeDraftEntrySaves(listener: SaveListener): () => void {
  saveListeners.add(listener);
  return () => { saveListeners.delete(listener); };
}

/** BroadcastChannel name posted when a tab finishes saving a student's Data Entry session. */
export const DRAFT_SAVED_CHANNEL = `${CROSS_TAB_PREFIX}-data-entry-saved`;
const TAB_ID = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : Math.random().toString(36).slice(2);

/** Synchronous 64-bit fingerprint + length of entered work (so cross-tab notices carry no student notes or data). */
export function workFingerprint(entry: DraftEntry): string {
  const s = enteredWork(entry);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `${s.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

function postDraftEntrySaved(uid: string | undefined, studentId: string, snapshot: DraftEntry): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(DRAFT_SAVED_CHANNEL);
    channel.postMessage({ sender: TAB_ID, uid, studentId, fingerprint: workFingerprint(snapshot) });
    channel.close();
  } catch {
    /* BroadcastChannel unavailable */
  }
}

/**
 * Listens for sessions saved in another open tab so Data Entry can clear a card holding the exact same entered work
 * (preventing the same session from being saved twice across tabs).
 */
export function subscribeOtherTabDraftSaves(
  listener: (event: { uid: string | undefined; studentId: string; workMatches: (entry: DraftEntry) => boolean }) => void,
): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  try {
    const channel = new BroadcastChannel(DRAFT_SAVED_CHANNEL);
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || msg.sender === TAB_ID) return;
      if (typeof msg.studentId !== 'string' || typeof msg.fingerprint !== 'string') return;
      listener({
        uid: typeof msg.uid === 'string' ? msg.uid : undefined,
        studentId: msg.studentId,
        workMatches: (entry: DraftEntry) => workFingerprint(entry) === msg.fingerprint,
      });
    };
    channel.addEventListener('message', onMessage);
    return () => {
      channel.removeEventListener('message', onMessage);
      channel.close();
    };
  } catch {
    return () => {};
  }
}

/**
 * Whether a student has anything entered that hasn't been saved: activity, notes, or goal data that
 * differs from the goal type's starting values (`defaultsFor`).
 */
export function hasUnsavedEntry(
  state: Pick<StudentSessionState, 'activity' | 'notes' | 'goalData' | 'serviceMinutes' | 'accessBarriers'> | undefined,
  defaultsFor: (goalId: string) => Record<string, any> | undefined,
): boolean {
  if (!state) return false;
  if (String(state.activity || '').trim() || String(state.notes || '').trim()) return true;
  if (state.serviceMinutes && Object.values(state.serviceMinutes).some(v => typeof v === 'number' && v > 0)) return true;
  if (state.accessBarriers?.length) return true;
  return Object.entries(state.goalData || {}).some(([goalId, data]) => {
    const defaults = defaultsFor(goalId);
    return defaults !== undefined && JSON.stringify(data) !== JSON.stringify(defaults);
  });
}
