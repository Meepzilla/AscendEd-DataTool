import type { Goal, SessionData, SessionGoalData, Student, StudentSessionState } from './types';
import { captureTypeOf } from './goal-constants';
import { getGoalTypeDef } from './goal-types';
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

/** A student's unsaved entry as the draft stores it. `goalKinds` (each goal's goalKindOf) is missing in older drafts. */
export type DraftedEntry = Pick<StudentSessionState, 'activity' | 'notes' | 'goalData' | 'serviceMinutes'> & { goalKinds?: Record<string, string> };

// Fields many goal types share, which say nothing about which type the data was entered for.
const SHARED_FIELDS = new Set<string>(['notes', 'recorded', ...PROMPT_TYPES]);

/**
 * Whether drafted data for a goal still fits it. With the goal's kind stored, the kinds must match. An older draft
 * has none: its data fits unless it has fields of its own (not the shared notes and prompt counts) and none of them
 * is one the goal's type uses (trials drafted on a goal that now counts correct and incorrect).
 */
function draftedDataFits(goal: Goal, data: Record<string, unknown>, goalKinds: Record<string, string> | undefined): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (goalKinds) return goalKinds[goal.id] === goalKindOf(goal);
  const fresh = freshGoalData(goal);
  const own = Object.keys(data).filter(key => !SHARED_FIELDS.has(key));
  return own.length === 0 || own.some(key => key in fresh);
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
export function syncSessionStates(
  prev: Record<string, StudentSessionState>,
  students: Student[],
  drafted: Record<string, DraftedEntry> | undefined,
): Record<string, StudentSessionState> {
  const next: Record<string, StudentSessionState> = {};
  let changed = false;
  for (const student of students) {
    const existing = prev[student.id];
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
    const draft = existing ? undefined : drafted?.[student.id];
    const goalData = { ...(existing?.goalData || draft?.goalData || {}) };
    const previousGoals = new Map((existing?.originalGoalHeaders || []).map(g => [g.id, g]));
    for (const goal of goals) {
      const previous = previousGoals.get(goal.id);
      // Data entered with another type's inputs doesn't fit the new ones, so that goal starts over.
      const typeChanged = previous
        ? goalKindOf(previous) !== goalKindOf(goal)
        // Restored from the draft: the goal's type may have changed since it was saved.
        : !existing && !!goalData[goal.id] && !draftedDataFits(goal, goalData[goal.id], draft?.goalKinds);
      if (!goalData[goal.id] || typeChanged) goalData[goal.id] = freshGoalData(goal);
    }
    next[student.id] = {
      studentId: student.id,
      studentName: student.name,
      activity: existing?.activity || draft?.activity || '',
      notes: existing?.notes || draft?.notes || '',
      ...(existing?.serviceMinutes ?? draft?.serviceMinutes ? { serviceMinutes: existing?.serviceMinutes ?? draft?.serviceMinutes } : {}),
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
      data: getGoalTypeDef(goal).finalizeData(state.goalData[goal.id] || freshGoalData(goal)),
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
 * 'serviceMinutes') whose snapshot value couldn't be put back because of it. State updates replace what they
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
      goalData,
    },
    lost,
  };
}
