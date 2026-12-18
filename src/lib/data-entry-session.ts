import { cleanBarriers } from './communication-trials';
import { CUSTOM_MEASURE_KINDS, type Goal, type SessionData, type SessionGoalData, type Student, type StudentSessionState } from './types';
import { GOAL_TYPE_FIELDS, captureTypeOf, keepsSessionData } from './goal-constants';
import { convertsCountsToTrials, countDataAsTrials } from './count-to-trials';
import { getGoalTypeDef } from './goal-types';
import { withIntelligibilitySettings } from './intelligibility';
import { PROMPT_TYPES } from './promptConstants';

// Data Entry's per-student state (what is entered on each student's card before it is saved), as plain
// functions: blank data for a goal, keeping the state in step with the students' goals, and the session saved.

/** A goal's starting data for its data entry type (a fresh copy). */
export function freshGoalData(goal: Goal): Record<string, any> {
  return getGoalTypeDef(goal).initialData(goal);
}

/** A student's card with nothing entered. */
export function freshStudentState(student: Student): StudentSessionState {
  return {
    studentId: student.id,
    studentName: student.name,
    activity: '',
    notes: '',
    originalGoalHeaders: student.goals,
    goalData: Object.fromEntries(student.goals.map(goal => [goal.id, freshGoalData(goal)])),
  };
}

/**
 * What a goal's entered data is shaped by: its data capture type, and for a custom type its kind. Data entered for
 * one doesn't fit another. Stored with each goal's entry in the unsaved draft, so a draft restored after the goal's
 * type changed starts that goal over instead of putting the old data on the new type.
 */
export function goalKindOf(goal: Goal): string {
  const capture = captureTypeOf(goal);
  return goal.customType?.kind ? `${capture}:${goal.customType.kind}` : capture;
}

/**
 * What data entered for a goal of kind `fromKind` (goalKindOf) becomes now that the goal is `goal`, or null when it
 * doesn't fit and the goal starts over. The same kind keeps it; so does a switch between two methods recorded by the
 * same tool (keepsSessionData: Behavior Frequency and Communication Count, say), which past sessions survive too. A
 * count switched to a trial method is converted the way its past sessions are (countDataAsTrials); a count of 0 has
 * nothing to convert.
 */
function enteredDataFor(fromKind: string, goal: Goal, data: Record<string, any>): Record<string, any> | null {
  const toKind = goalKindOf(goal);
  if (fromKind === toKind) return data;
  // Custom kinds ("CUSTOM:counter") only ever match themselves.
  if (fromKind.includes(':') || toKind.includes(':')) return null;
  if (keepsSessionData(fromKind, toKind)) return data;
  if (convertsCountsToTrials(fromKind, toKind)) {
    const converted = countDataAsTrials(data, goal);
    return converted === data ? null : converted;
  }
  return null;
}

/** A student's unsaved entry as the draft stores it. `goalKinds` (each goal's goalKindOf) is missing in older drafts. */
export type DraftedEntry = Pick<StudentSessionState, 'activity' | 'notes' | 'goalData' | 'serviceMinutes' | 'accessBarriers'> & { goalKinds?: Record<string, string> };

// Fields many goal types share, which say nothing about which type the data was entered for.
const SHARED_FIELDS = new Set<string>(['notes', 'recorded', ...PROMPT_TYPES]);

// Fields Data Entry adds to a goal's data beyond its starting data, by goal kind (goalKindOf).
const ADDED_FIELDS: Record<string, string[]> = {
  'CUSTOM:accuracy': ['approximate'],
  'CUSTOM:counter': ['observationMinutes'],
  'GOAL_ATTAINMENT_SCALE': ['gasLevel'],
  'LANGUAGE_SAMPLE': ['unit'],
  'INTELLIGIBILITY': ['unit', 'listener', 'task'],
  'CUSTOM:utterances': ['unit'],
};
const fieldsOfKind = (goal: Goal) => new Set([...Object.keys(freshGoalData(goal)), ...(ADDED_FIELDS[goalKindOf(goal)] ?? [])]);

// Every field some goal type's data has (built-in types and each custom kind): a drafted field among these that the
// goal's own type doesn't have shows the data was entered for another type.
let typeFields: Set<string> | null = null;
function anyTypeFields(): Set<string> {
  if (typeFields) return typeFields;
  const goals: Goal[] = [
    ...Object.keys(GOAL_TYPE_FIELDS).map(type => ({ id: 'g', name: '', type, smartGoal: '' }) as unknown as Goal),
    ...CUSTOM_MEASURE_KINDS.map(kind => ({ id: 'g', name: '', type: 'CUSTOM', smartGoal: '', customType: { id: kind, name: kind, kind, version: 1 } }) as unknown as Goal),
  ];
  const fields = new Set<string>();
  for (const goal of goals) {
    try { fieldsOfKind(goal).forEach(field => fields.add(field)); } catch { /* a type without starting data adds nothing */ }
  }
  return (typeFields = fields);
}

/**
 * Whether data from an older draft, which stores no goal kinds, still fits a goal. Its fields are checked: besides the shared notes and prompt counts, it may only have fields the goal's
 * type uses (fields no type knows are let through), and needs at least one of them. Sharing a field or two isn't
 * enough: Language Comprehension data shares `approximate` with Articulation, but its questionsCorrect isn't one of
 * Articulation's fields.
 */
function draftedDataFits(goal: Goal, data: Record<string, unknown>): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const own = Object.keys(data).filter(key => !SHARED_FIELDS.has(key));
  if (own.length === 0) return true;
  const fits = fieldsOfKind(goal);
  const known = anyTypeFields();
  return own.some(key => fits.has(key)) && own.every(key => fits.has(key) || !known.has(key));
}

// Rebuilt when goals are added or removed, and when a goal is edited mid-session (its name, type, data capture
// type, target or archived state), so the cards and the save use the current goal.
// The order doesn't count: goals moved up or down on a card keep their place.
const goalSignature = (goals: Goal[]) =>
  JSON.stringify(goals.map(g => [g.id, g.name, g.type, g.dataCaptureType, g.isArchived, g.sessionTargetValue, g.targetDirection, g.customType?.id, g.customType?.version])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))));

/**
 * The cards' states kept in step with the students: a new student gets a state (from the unsaved draft if it has
 * one), a student whose goals changed keeps what was entered for goals that still fit, and students no longer
 * on the device are dropped. Returns `prev` itself when nothing changed.
 */
/** The object's own entry for the key, or undefined: never a property every object has (`constructor`...). */
function ownEntry<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

export function syncSessionStates(
  prev: Record<string, StudentSessionState>,
  students: Student[],
  drafted: Record<string, DraftedEntry> | undefined,
): Record<string, StudentSessionState> {
  const next: Record<string, StudentSessionState> = {};
  let changed = false;
  for (const student of students) {
    // Read as own entries only: an id like `constructor` must find nothing, not a built-in (see isReservedKey).
    const existing = ownEntry(prev, student.id);
    let goals = student.goals || [];
    if (existing && goalSignature(existing.originalGoalHeaders) === goalSignature(goals)) {
      // The same goals, but one may have been edited in a way that keeps its data (its text, blanks, target
      // date, baseline, mastery) or the student may have been renamed: the card shows the current goal, in the card's own order.
      const current = new Map(goals.map(g => [g.id, g]));
      const refreshed = existing.originalGoalHeaders.map(g => current.get(g.id) ?? g);
      const goalsChanged = refreshed.some((g, i) => g !== existing.originalGoalHeaders[i]);
      const nameChanged = existing.studentName !== student.name;
      if (goalsChanged || nameChanged) {
        next[student.id] = {
          ...existing,
          studentName: student.name,
          ...(goalsChanged ? { originalGoalHeaders: refreshed } : {}),
        };
        changed = true;
      } else {
        next[student.id] = existing;
      }
      continue;
    }
    changed = true;
    // Goals keep the order they have on the card (moved up or down there); new goals go at the end.
    if (existing) {
      const position = new Map(existing.originalGoalHeaders.map((g, i) => [g.id, i]));
      goals = [...goals].sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity));
    }
    // A student's first state comes from the unsaved draft, if it has one.
    const draft = existing || !drafted ? undefined : ownEntry(drafted, student.id);
    const goalData = { ...(existing?.goalData || draft?.goalData || {}) };
    const previousGoals = new Map((existing?.originalGoalHeaders || []).map(g => [g.id, g]));
    for (const goal of goals) {
      const previous = previousGoals.get(goal.id);
      const entered = ownEntry(goalData, goal.id);
      let kept: Record<string, any> | null | undefined = entered;
      if (!entered || typeof entered !== 'object' || Array.isArray(entered)) kept = null;
      // Data entered with another type's inputs doesn't fit the new ones (unless enteredDataFor carries it over).
      else if (previous) kept = enteredDataFor(goalKindOf(previous), goal, entered);
      // Restored from the draft: the goal's type may have changed since it was saved.
      else if (!existing && draft?.goalKinds) {
        const kind = ownEntry(draft.goalKinds, goal.id);
        kept = kind ? enteredDataFor(kind, goal, entered) : null;
      } else if (!existing && !draftedDataFits(goal, entered)) kept = null;
      goalData[goal.id] = kept ?? freshGoalData(goal);
    }
    next[student.id] = {
      studentId: student.id,
      studentName: student.name,
      activity: existing?.activity || draft?.activity || '',
      notes: existing?.notes || draft?.notes || '',
      ...(existing?.serviceMinutes ?? draft?.serviceMinutes ? { serviceMinutes: existing?.serviceMinutes ?? draft?.serviceMinutes } : {}),
      ...(existing?.accessBarriers ?? draft?.accessBarriers ? { accessBarriers: cleanBarriers(existing?.accessBarriers ?? draft?.accessBarriers) } : {}),
      originalGoalHeaders: goals,
      goalData,
    };
  }
  return changed || Object.keys(prev).length !== students.length ? next : prev;
}

/** The session saved from a student's card: its active goals' data, with running behavior timers stopped. */
export function sessionFromState(
  state: StudentSessionState,
  when: { date: Date; time: string; endTime: string },
): Omit<SessionData, 'sessionId'> {
  const goals: SessionGoalData[] = state.originalGoalHeaders
    .filter(goal => !goal.isArchived)
    .map(goal => ({
      goalId: goal.id,
      goalName: goal.name,
      goalType: goal.type,
      data: withIntelligibilitySettings(goal, getGoalTypeDef(goal).finalizeData(ownEntry(state.goalData, goal.id) || freshGoalData(goal))),
    }));
  return {
    studentId: state.studentId,
    studentName: state.studentName,
    date: when.date.toISOString(),
    time: when.time,
    endTime: when.endTime,
    activity: state.activity,
    notes: state.notes,
    ...(state.serviceMinutes ? { serviceMinutes: state.serviceMinutes } : {}),
    // Session-level and apart from every goal's data: barriers never enter a score.
    ...(state.accessBarriers?.length ? { accessBarriers: cleanBarriers(state.accessBarriers) } : {}),
    goals,
    originalGoalHeaders: state.originalGoalHeaders,
  };
}

/** The goal order with one goal moved up or down, or null when it can't move. */
export function moveGoal(goals: Goal[], goalId: string, direction: 'up' | 'down'): Goal[] | null {
  const index = goals.findIndex(g => g.id === goalId);
  if (index === -1) return null;
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= goals.length) return null;
  const next = [...goals];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}

/**
 * A card's state after a save that failed. The card was cleared (`cleared`) when the save started, so anything
 * entered meanwhile counts toward the next session instead of being wiped when the save ends; `snapshot` is what
 * was being saved. Every field and goal still untouched since the clear gets the snapshot's value back; one
 * entered again meanwhile keeps the new entry, and `lost` names the goals (and 'activity', 'notes',
 * 'serviceMinutes', 'accessBarriers') whose snapshot value couldn't be put back because of it. State updates replace what they
 * change, so "untouched" is "still the same object (or value) the clear set".
 */
export function restoreAfterFailedSave(
  current: StudentSessionState | undefined,
  cleared: StudentSessionState,
  snapshot: StudentSessionState,
): { state: StudentSessionState; lost: string[] } {
  if (!current || current === cleared) return { state: snapshot, lost: [] };
  const lost: string[] = [];
  const pick = <T,>(field: string, now: T, clearedValue: T, saved: T): T => {
    if (now === clearedValue) return saved;
    if (JSON.stringify(saved ?? null) !== JSON.stringify(clearedValue ?? null)) lost.push(field);
    return now;
  };
  const goalData = { ...current.goalData };
  for (const [goalId, saved] of Object.entries(snapshot.goalData)) {
    // A goal removed from the card meanwhile (edited elsewhere) has nowhere to go back to.
    if (!(goalId in current.goalData)) continue;
    goalData[goalId] = pick(goalId, current.goalData[goalId], cleared.goalData[goalId], saved);
  }
  return {
    state: {
      ...current,
      activity: pick('activity', current.activity, cleared.activity, snapshot.activity),
      notes: pick('notes', current.notes, cleared.notes, snapshot.notes),
      serviceMinutes: pick('serviceMinutes', current.serviceMinutes, cleared.serviceMinutes, snapshot.serviceMinutes),
      accessBarriers: pick('accessBarriers', current.accessBarriers, cleared.accessBarriers, snapshot.accessBarriers),
      goalData,
    },
    lost,
  };
}

/** A card's state with nothing entered, keeping its goals and their order. */
export function blankStudentState(state: StudentSessionState): StudentSessionState {
  const { serviceMinutes: _minutes, accessBarriers: _barriers, ...rest } = state;
  return { ...rest, activity: '', notes: '', goalData: Object.fromEntries(state.originalGoalHeaders.map(goal => [goal.id, freshGoalData(goal)])) };
}

/**
 * A card's state after a save that failed, when the save was started from an earlier visit to Data Entry (this card
 * never held what was being saved): like restoreAfterFailedSave, each field and goal still at its starting value gets
 * the snapshot's value back, and one with something entered meanwhile keeps it (named in `lost`).
 */
export function restoreSaveFailedElsewhere(
  current: StudentSessionState,
  snapshot: StudentSessionState,
): { state: StudentSessionState; lost: string[] } {
  const blank = blankStudentState(current);
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  // "Untouched" for restoreAfterFailedSave is "the same value the clear set": a field still at its starting value
  // stands in for itself.
  const cleared: StudentSessionState = {
    ...current,
    activity: same(current.activity, blank.activity) ? current.activity : blank.activity,
    notes: same(current.notes, blank.notes) ? current.notes : blank.notes,
    serviceMinutes: same(current.serviceMinutes, undefined) ? current.serviceMinutes : undefined,
    accessBarriers: same(current.accessBarriers, undefined) ? current.accessBarriers : undefined,
    goalData: Object.fromEntries(Object.keys(current.goalData).map(goalId =>
      [goalId, same(current.goalData[goalId], blank.goalData[goalId]) ? current.goalData[goalId] : blank.goalData[goalId] ?? {}])),
  };
  return restoreAfterFailedSave(current, cleared, snapshot);
}
