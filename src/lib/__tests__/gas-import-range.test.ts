import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { isGasLevel, withoutInvalidGasLevel } from '../gas';
import { backupFileText, createBackup, parseBackup } from '../backup';
import { buildSessionsCsv, unescapeCsvFormula } from '../session-csv';
import { parseSessionCsvRows } from '../session-import';
import { session } from './helpers';
import type { Student } from '../types';

// GAS levels are -2 to +2. Data Entry only records those; a file can hold anything, so import and restore
// leave out any other level instead of storing it.

const gasGoal = { id: 'g1', name: 'Social', type: 'LANGUAGE_EXPRESSION', dataCaptureType: 'GOAL_ATTAINMENT_SCALE', smartGoal: '' };
const student = { id: 'st1', name: 'Ava', userId: 'u', createdAt: '2026-01-01', goals: [gasGoal] } as unknown as Student;
const withLevel = (gasLevel: unknown, sessionId = 'x1') => session({
  sessionId, studentId: 'st1', studentName: 'Ava', date: '2026-10-08',
  originalGoalHeaders: [gasGoal] as never,
  goals: [{ goalId: 'g1', goalName: 'Social', goalType: 'LANGUAGE_EXPRESSION', data: { gasLevel, recorded: true } }] as never,
});

describe('GAS levels from files', () => {
  it('knows the five levels', () => {
    for (const level of [-2, -1, 0, 1, 2]) expect(isGasLevel(level)).toBe(true);
    for (const value of [-3, 3, 0.5, -2.5, NaN, Infinity, '1', null, undefined]) expect(isGasLevel(value)).toBe(false);
  });

  it('removes only a level outside -2 to +2', () => {
    const kept = { gasLevel: -2, recorded: true };
    expect(withoutInvalidGasLevel(kept).data).toBe(kept);
    expect(withoutInvalidGasLevel({ recorded: true }).removed).toBeUndefined();
    expect(withoutInvalidGasLevel({ gasLevel: -7, recorded: true })).toEqual({ data: { recorded: true }, removed: -7 });
  });

  it('a restored backup leaves out a level outside the scale, and says so', async () => {
    const text = await backupFileText(createBackup({ students: [student], goalTemplates: [], sessions: [withLevel(-5), withLevel(1, 'x2')] }));
    const parsed = parseBackup(text);
    const levels = Object.fromEntries(parsed.data.sessions.map(s => [s.sessionId, s.goals?.[0]?.data]));
    expect(levels.x1).toEqual({ recorded: true });
    expect(levels.x2).toEqual({ gasLevel: 1, recorded: true });
    expect(parsed.droppedRecords).toEqual([expect.objectContaining({ kind: 'sessionGoal', reason: expect.stringContaining('GAS level -5') })]);
  });

  it('an imported CSV leaves out a level outside the scale', () => {
    const rows = (sessions: ReturnType<typeof withLevel>[]) => Papa.parse<Record<string, string>>(buildSessionsCsv(sessions, 'Ava').csv, {
      header: true, skipEmptyLines: true, transform: (v: string) => unescapeCsvFormula(v),
    }).data;
    const [bad] = parseSessionCsvRows(rows([withLevel(9)]));
    expect(bad.goals[0].data.gasLevel).toBeUndefined();
    const [good] = parseSessionCsvRows(rows([withLevel(-1)]));
    expect(good.goals[0].data.gasLevel).toBe(-1);
  });
});
