import type { Goal, StudentSessionState } from './types';
import { goalKindOf, type DraftedEntry } from './data-entry-session';
import * as secureStore from './secure-store';
import { clearStorageFailure, reportStorageFailure } from './storage-failure';

// Unsaved Data Entry work, kept on the device so it is still there after switching pages, closing the app
// or reloading. It is updated on every change; a student drops out of it once their session is saved or
// reset (nothing left that differs from the starting values).
//
// A failed save is no longer swallowed: saveDataEntryDraft returns whether the draft landed, and records
// the failure (shown as a persistent warning on the Data Entry screen until a save lands) — the entries
// themselves stay in memory on that screen, so the user can still save the sessions or retry the draft.

const DRAFT_KEY_BASE = 'ascended_data_entry_draft_v1';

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
export function forgetSavedDraftEntry(uid: string | undefined, studentId: string, saved: DraftEntry): void {
  const draft = loadDataEntryDraft(uid);
  const stored = draft?.students[studentId];
  if (!draft || !stored || enteredWork(stored) !== enteredWork(saved)) return;
  const { [studentId]: _saved, ...rest } = draft.students;
  saveDataEntryDraft(uid, { ...draft, students: rest });
}

/** Whether two entries hold the same entered work (activity, notes, goal data, service minutes). */
export function sameEnteredWork(a: DraftEntry, b: DraftEntry): boolean {
  return enteredWork(a) === enteredWork(b);
}

// Saves still running, by user and student, for every Data Entry screen (including one that has since been left).
// A screen opened while a save from an earlier visit is still running would otherwise load the entry being saved
// from the draft as unsaved work, and saving it again made a duplicate session. It waits for that save instead,
// and hears how it went through subscribeDraftEntrySaves.
type SaveInFlight<T extends DraftEntry> = { snapshot: T; owner: object };
const savesInFlight = new Map<string, SaveInFlight<DraftEntry>>();
const saveKey = (uid: string | undefined, studentId: string) => `${uid ?? ''}\u0000${studentId}`;
type SaveListener = (event: { uid: string | undefined; studentId: string; snapshot: DraftEntry; saved: boolean; owner: object }) => void;
const saveListeners = new Set<SaveListener>();

/** Records that `owner` (a Data Entry screen) started saving `snapshot` for the student. */
export function beginDraftEntrySave(uid: string | undefined, studentId: string, snapshot: DraftEntry, owner: object): void {
  savesInFlight.set(saveKey(uid, studentId), { snapshot, owner });
}

/** The entry being saved for the student right now, if any (the snapshot given to beginDraftEntrySave). */
export function draftEntrySaving<T extends DraftEntry = DraftEntry>(uid: string | undefined, studentId: string): { snapshot: T; owner: object } | undefined {
  return savesInFlight.get(saveKey(uid, studentId)) as SaveInFlight<T> | undefined;
}

/**
 * Ends a save begun with beginDraftEntrySave: a saved entry leaves the stored draft (forgetSavedDraftEntry), and every
 * Data Entry screen listening hears how the save went.
 */
export function endDraftEntrySave(uid: string | undefined, studentId: string, snapshot: DraftEntry, saved: boolean, owner: object): void {
  const key = saveKey(uid, studentId);
  if (savesInFlight.get(key)?.snapshot === snapshot) savesInFlight.delete(key);
  if (saved) forgetSavedDraftEntry(uid, studentId, snapshot);
  for (const listener of [...saveListeners]) listener({ uid, studentId, snapshot, saved, owner });
}

/** Hears every save ended with endDraftEntrySave. Returns the unsubscribe function. */
export function subscribeDraftEntrySaves(listener: SaveListener): () => void {
  saveListeners.add(listener);
  return () => { saveListeners.delete(listener); };
}

/**
 * Whether a student has anything entered that hasn't been saved: activity, notes, or goal data that
 * differs from the goal type's starting values (`defaultsFor`).
 */
export function hasUnsavedEntry(
  state: Pick<StudentSessionState, 'activity' | 'notes' | 'goalData' | 'serviceMinutes'> | undefined,
  defaultsFor: (goalId: string) => Record<string, any> | undefined,
): boolean {
  if (!state) return false;
  if (String(state.activity || '').trim() || String(state.notes || '').trim()) return true;
  if (state.serviceMinutes && Object.values(state.serviceMinutes).some(v => typeof v === 'number' && v > 0)) return true;
  return Object.entries(state.goalData || {}).some(([goalId, data]) => {
    const defaults = defaultsFor(goalId);
    return defaults !== undefined && JSON.stringify(data) !== JSON.stringify(defaults);
  });
}
