import { describe, expect, it } from 'vitest';
import type { Goal, SessionData } from '../types';
import { collectSessionNotes, formatSessionTime, goalHasNotes, goalsWithNotes, notesAsText } from '../report-notes';

const goal = (id: string, name: string, extra: Partial<Goal> = {}) => ({ id, name, type: 'DISCRETE_TRIALS', smartGoal: `Test Student Ada will ${name}.`, ...extra }) as Goal;
const goals = [goal('g-art', 'Produce /s/ in words'), goal('g-comm', 'Use a variety of functions')];

const session = (id: string, date: string, time: string, notes: string, goalNotes: Record<string, Record<string, unknown>>, extra: Partial<SessionData> = {}): SessionData => ({
  sessionId: id, studentId: 'st-0', studentName: 'Test Student Ada', date, time, activity: '', notes,
  goals: Object.entries(goalNotes).map(([goalId, data]) => ({ goalId, goalName: `Saved name ${goalId}`, goalType: 'DISCRETE_TRIALS', data })),
  originalGoalHeaders: [], ...extra,
}) as SessionData;

const sessions = [
  session('s1', '2026-11-02', '09:00', 'Tired after recess', { 'g-art': { notes: 'Better in initial position' }, 'g-comm': {} }),
  session('s2', '2026-11-04', '13:30', '', { 'g-art': {}, 'g-comm': {} }),
  session('s3', '2026-11-06', '09:00', '', { 'g-comm': { notes: 'Requested bubbles twice' }, 'g-art': { observationNotes: 'Used mirror' } }),
  session('s4', '2026-11-05', '10:15', '', [] as never, { goals: [], missed: { reason: 'student-absent', note: 'Field trip' } }),
  session('s5', '2026-11-07', '10:15', '', [] as never, { goals: [], missed: { reason: 'no-school' } }),
];

describe('Reports Notes tab', () => {
  it('lists sessions with notes newest first, goal notes in the goal list order, and leaves out sessions without notes', () => {
    const entries = collectSessionNotes(sessions, goals);
    expect(entries.map(e => e.sessionId)).toEqual(['s3', 's4', 's1']);
    expect(entries[0].goals.map(g => [g.goalName, g.text])).toEqual([
      ['Produce /s/ in words', 'Used mirror'],
      ['Use a variety of functions', 'Requested bubbles twice'],
    ]);
    expect(entries[2]).toMatchObject({ general: 'Tired after recess', goals: [{ goalId: 'g-art', text: 'Better in initial position' }] });
  });

  it('shows a missed session note with its reason', () => {
    const missed = collectSessionNotes(sessions, goals).find(e => e.sessionId === 's4');
    expect(missed).toMatchObject({ general: 'Field trip', missedReason: 'Student absent', goals: [] });
  });

  it('filters to General Notes only, or to one goal', () => {
    expect(collectSessionNotes(sessions, goals, 'general').map(e => [e.sessionId, e.general, e.goals.length]))
      .toEqual([['s4', 'Field trip', 0], ['s1', 'Tired after recess', 0]]);
    const comm = collectSessionNotes(sessions, goals, { goalId: 'g-comm' });
    expect(comm.map(e => e.sessionId)).toEqual(['s3']);
    expect(comm[0]).toMatchObject({ general: '', goals: [{ goalId: 'g-comm' }] });
  });

  it('searches the notes in any case, and a goal name finds that goal\'s notes', () => {
    expect(collectSessionNotes(sessions, goals, 'all', 'BUBBLES').map(e => e.goals.map(g => g.text))).toEqual([['Requested bubbles twice']]);
    expect(collectSessionNotes(sessions, goals, 'all', 'recess').map(e => [e.general, e.goals.length])).toEqual([['Tired after recess', 0]]);
    expect(collectSessionNotes(sessions, goals, 'all', 'produce /s/').map(e => e.sessionId)).toEqual(['s3', 's1']);
    expect(collectSessionNotes(sessions, goals, 'all', 'no such words')).toEqual([]);
  });

  it('keeps the saved name of a goal no longer on the student\'s list', () => {
    const entries = collectSessionNotes([session('s9', '2026-11-10', '09:00', '', { 'g-old': { notes: 'Old goal note' } })], goals);
    expect(entries[0].goals[0].goalName).toBe('Saved name g-old');
  });

  it('knows which goals have notes, for the goal choices and the View notes button', () => {
    expect(goalsWithNotes(sessions, goals).map(g => g.id)).toEqual(['g-art', 'g-comm']);
    expect(goalsWithNotes(sessions.slice(0, 2), goals).map(g => g.id)).toEqual(['g-art']);
    expect(goalHasNotes(sessions, 'g-comm')).toBe(true);
    expect(goalHasNotes(sessions.slice(0, 2), 'g-comm')).toBe(false);
  });

  it('copies the notes as plain text and shows times on a 12-hour clock', () => {
    expect(formatSessionTime('09:05')).toBe('9:05 AM');
    expect(formatSessionTime('13:30')).toBe('1:30 PM');
    expect(formatSessionTime('00:10')).toBe('12:10 AM');
    expect(formatSessionTime('')).toBe('');
    expect(notesAsText(collectSessionNotes(sessions, goals))).toBe([
      'Nov 6, 2026 · 9:00 AM\nProduce /s/ in words: Used mirror\nUse a variety of functions: Requested bubbles twice',
      'Nov 5, 2026 · 10:15 AM · Missed (Student absent)\nNote: Field trip',
      'Nov 2, 2026 · 9:00 AM\nGeneral: Tired after recess\nProduce /s/ in words: Better in initial position',
    ].join('\n\n'));
  });
});
