import type { Goal, SessionData } from './types';
import { goalNotes } from './goal-measures';
import { fillNameBlanks } from './goal-blanks';
import { compareSessionsOldestFirst, formatDateOnly } from './helpers';
import { MISSED_REASON_SHORT } from './attendance';

// The notes written across a student's sessions, for the Reports Notes tab: each session's General Notes, each goal's
// notes, and the note on a missed session. Newest first; sessions without a note are left out.

/** Which notes to show: every note, only the General Notes (and missed-session notes), or one goal's notes. */
export type NotesFilter = 'all' | 'general' | { goalId: string };

export interface GoalNoteEntry {
  goalId: string;
  goalName: string;
  text: string;
}

export interface SessionNotesEntry {
  sessionId: string;
  date: string;
  time: string;
  /** The reason a missed session didn't take place (short label). */
  missedReason?: string;
  /** The session's General Notes, or the note on a missed session. */
  general: string;
  goals: GoalNoteEntry[];
}

/** A goal's name as Reports show it (blanks such as "STUDENT will…" filled from the goal text). */
function goalLabel(goal: Goal | undefined, fallback: string): string {
  if (!goal) return fallback || 'Goal';
  return fillNameBlanks(goal) || goal.name || fallback || 'Goal';
}

const matches = (text: string, query: string) => text.toLowerCase().includes(query);

/**
 * The notes in `sessions` (any order), newest first. `goals` gives the goals' current names and order; a note on a
 * goal no longer on the student's list keeps the name it was saved with. `query` keeps only notes containing it
 * (any case).
 */
export function collectSessionNotes(
  sessions: SessionData[],
  goals: Goal[],
  filter: NotesFilter = 'all',
  query = '',
): SessionNotesEntry[] {
  const q = query.trim().toLowerCase();
  const byId = new Map(goals.map(g => [g.id, g]));
  const order = new Map(goals.map((g, i) => [g.id, i]));
  const goalId = typeof filter === 'object' ? filter.goalId : null;
  const entries: SessionNotesEntry[] = [];

  for (const session of [...sessions].sort(compareSessionsOldestFirst).reverse()) {
    const generalText = String((session.missed ? session.missed.note : session.notes) ?? '').trim();
    const general = goalId === null && generalText && (!q || matches(generalText, q)) ? generalText : '';
    const goalEntries: GoalNoteEntry[] = filter === 'general' || session.missed ? [] : (session.goals ?? [])
      .filter(g => goalId === null || g.goalId === goalId)
      .map(g => ({ goalId: g.goalId, goalName: goalLabel(byId.get(g.goalId), g.goalName), text: goalNotes(g.data) }))
      .filter(g => g.text && (!q || matches(g.text, q) || matches(g.goalName, q)))
      .sort((a, b) => (order.get(a.goalId) ?? Infinity) - (order.get(b.goalId) ?? Infinity));
    if (!general && goalEntries.length === 0) continue;
    entries.push({
      sessionId: session.sessionId,
      date: session.date,
      time: session.time,
      ...(session.missed ? { missedReason: MISSED_REASON_SHORT[session.missed.reason] ?? 'Missed' } : {}),
      general,
      goals: goalEntries,
    });
  }
  return entries;
}

/** The goals with at least one note in `sessions`, in the student's goal order: the Notes tab's goal choices. */
export function goalsWithNotes(sessions: SessionData[], goals: Goal[]): Goal[] {
  const noted = new Set<string>();
  for (const session of sessions) {
    if (session.missed) continue;
    for (const g of session.goals ?? []) if (goalNotes(g.data)) noted.add(g.goalId);
  }
  return goals.filter(g => noted.has(g.id));
}

/** Whether a goal has any note in `sessions` (for the goal card's View notes link). */
export function goalHasNotes(sessions: SessionData[], goalId: string): boolean {
  return sessions.some(s => !s.missed && (s.goals ?? []).some(g => g.goalId === goalId && goalNotes(g.data)));
}

/** "09:05" as "9:05 AM"; anything else as it is. */
export function formatSessionTime(time: string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? '');
  if (!m) return time ?? '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The notes as plain text, one session after another, for Copy notes. */
export function notesAsText(entries: SessionNotesEntry[]): string {
  return entries.map(e => {
    const heading = [formatDateOnly(e.date), formatSessionTime(e.time), e.missedReason ? `Missed (${e.missedReason})` : '']
      .filter(Boolean).join(' · ');
    const lines = [heading];
    if (e.general) lines.push(`${e.missedReason ? 'Note' : 'General'}: ${e.general}`);
    for (const g of e.goals) lines.push(`${g.goalName}: ${g.text}`);
    return lines.join('\n');
  }).join('\n\n');
}
