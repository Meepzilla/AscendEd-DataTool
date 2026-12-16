import { describe, expect, it } from 'vitest';
import { NOTE_PARTS, commSessionNote, nextStepOf, sessionNoteText } from '../session-note';
import { studentModes, type CommTrial } from '../communication-trials';
import { mergeSessions } from '../session-merge';
import type { Goal, SessionData } from '../types';

const row = (outcome: CommTrial['outcome'], support: CommTrial['support'] = 'I', mode = 'aac'): CommTrial => ({ mode, support, outcome, at: null });
const modes = studentModes({ commModes: { labels: { aac: 'Core board' } } });
const goal: Pick<Goal, 'name' | 'plan'> = { name: 'Request help', plan: { routine: 'Centers', partner: 'Peer', response: 'Requests help' } };
const data = { trials: [row('correct', 'V'), row('understood', 'G', 'sign'), row('incorrect', 'M'), row('declined'), row('correct', 'V')], context: { material: 'Puzzle' } };

describe('session note', () => {
  it('is written in order: context, communication action, mode, support, result, next step', () => {
    const lines = commSessionNote(goal, { ...data, nextStep: '  Try the peer at snack  ' }, modes)!;
    expect(lines.map(l => l.part)).toEqual([...NOTE_PARTS]);
    expect(lines.map(l => l.text)).toEqual([
      'Centers, with Peer, using Puzzle',
      'Requests help',
      'Core board (4), Sign (1)',
      'Least support for a success: V (visual or environmental support). Used: I ×1, V ×2, G ×1, M ×1.',
      '75% (3/4) · 1 declined · 5 attempts',
      'Try the peer at snack',
    ]);
  });

  it('leaves out parts with nothing to say; the next step is optional', () => {
    const lines = commSessionNote({ name: 'Request help' }, { trials: [row('declined')] }, modes)!;
    expect(lines.map(l => l.part)).toEqual(['action', 'mode', 'support', 'result']);
    expect(lines[0].text).toBe('Request help');
    expect(lines[3].text).toBe('Not scored · 1 declined · 1 attempt');
  });

  it('is null without opportunities', () => {
    expect(commSessionNote(goal, { trials: [] }, modes)).toBeNull();
    expect(sessionNoteText(null)).toBe('');
  });

  it('follows the goal\'s criterion in the result', () => {
    const lines = commSessionNote({ ...goal, plan: { ...goal.plan, criterion: 'support', criterionSupport: 'V' } }, data, modes)!;
    expect(lines.find(l => l.part === 'result')!.text).toBe('% successful at V or less support: 50% (75% (3/4) · 1 declined · 5 attempts)');
  });

  it('never mentions access barriers', () => {
    const text = sessionNoteText(commSessionNote(goal, { ...data, accessBarriers: ['fatigue'] }, modes));
    expect(text).not.toMatch(/fatigue/i);
    expect(text.startsWith('Context: Centers, with Peer, using Puzzle. Communication action: Requests help.')).toBe(true);
  });

  it('caps the next step and joins it when two parts of a session are merged', () => {
    expect(nextStepOf({ nextStep: 'x'.repeat(300) })).toHaveLength(200);
    const base = { studentId: 'st', studentName: 'A.B.', date: '2026-11-02T09:00:00.000Z', time: '09:00', activity: '', notes: '', originalGoalHeaders: [] };
    const part = (id: string, nextStep: string): SessionData => ({
      ...base, sessionId: id, goals: [{ goalId: 'g', goalName: 'Request help', goalType: 'COMMUNICATION_TRIALS', data: { trials: [row('correct')], nextStep } }],
    });
    expect(mergeSessions([part('a', 'Model on device'), part('b', 'Try at lunch')]).goals[0].data.nextStep).toBe('Model on device; Try at lunch');
  });
});
