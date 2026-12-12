import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { backupFileText, createBackup, describeLeftOut, parseBackup } from '../backup';
import { parseSessionCsvRows, planSessionImport } from '../session-import';
import { isValidStoredCustomGoalType } from '../custom-goal-types';
import { CustomGoalTypeSchema } from '../schemas';
import type { Student } from '../types';

// A rating type without levelLabels (from another version, or a hand-edited file): the stored check and the
// schema a backup uses must agree on it, and one bad definition in a backup must not make it unrestorable.
const ratingType = {
  id: 'ct1', version: 1, name: 'Rating thing', color: '#123456', kind: 'rating',
  rating: { min: 1, max: 5 }, direction: 'increase', extras: { promptLevel: false, notes: true }, createdAt: '2026-01-01T00:00:00.000Z',
};
const student = (goals: unknown[] = []) => ({ id: 'st1', name: 'Ava', userId: 'u', createdAt: '2026-01-01T00:00:00.000Z', goals }) as unknown as Student;

describe('custom goal type checks agree between storage, CSV import and backups', () => {
  it('a rating type without level labels passes both checks', () => {
    expect(isValidStoredCustomGoalType(ratingType)).toBe(true);
    expect(CustomGoalTypeSchema.safeParse(ratingType).success).toBe(true);
  });

  it('a custom goal imported from a sessions CSV still makes a backup that restores', async () => {
    const csv = Papa.unparse([{ 'Session ID': 's1', 'Student ID': 'st1', 'Student Name': 'Ava', Date: 'Aug 1, 2026', 'Start Time': '09:00', 'End Time': '09:30',
      'Goal ID': 'gX', 'Goal Name': 'Rate it', 'Goal Type': 'CUSTOM', 'Custom Goal Type': JSON.stringify(ratingType), 'Goal Data: rating': '3' }]);
    const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data;
    const plan = planSessionImport([student()], [], parseSessionCsvRows(rows), 'u');
    expect(plan.students[0].goals[0].customType?.id).toBe('ct1');
    const parsed = parseBackup(await backupFileText(createBackup({ students: plan.students, goalTemplates: [], sessions: plan.sessions })));
    expect(parsed.data.students[0].goals[0].customType?.id).toBe('ct1');
    expect(parsed.droppedRecords).toEqual([]);
  });

  it('a CSV custom type the backup schema rejects is left off the imported goal', () => {
    const bad = { ...ratingType, rating: { min: 1, max: 5, levelLabels: ['x'.repeat(31)] } };
    const rows = [{ 'Session ID': 's1', 'Student ID': 'st1', Date: '2026-08-01', 'Goal ID': 'gX', 'Goal Name': 'Rate it', 'Goal Type': 'CUSTOM', 'Custom Goal Type': JSON.stringify(bad) }];
    expect(parseSessionCsvRows(rows)[0].goals[0].customType).toBeUndefined();
  });

  it('a backup with one damaged goal custom type restores, keeping the goal without it, with a warning', async () => {
    const good = { ...ratingType, id: 'ct2', rating: { min: 1, max: 5, levelLabels: [] } };
    const damaged = { ...ratingType, id: 'ct3', kind: 'not-a-kind' };
    const backup = createBackup({
      students: [student([
        { id: 'g1', name: 'Good', type: 'CUSTOM', smartGoal: '', customType: good },
        { id: 'g2', name: 'Bad', type: 'CUSTOM', smartGoal: '', customType: damaged },
      ])],
      goalTemplates: [{ id: 't1', name: 'Tpl', type: 'CUSTOM', createdAt: '2026-01-01T00:00:00.000Z', customType: damaged }] as never,
      sessions: [],
    });
    const parsed = parseBackup(await backupFileText(backup));
    const goals = parsed.data.students[0].goals;
    expect(goals.map(g => g.id)).toEqual(['g1', 'g2']);
    expect(goals[0].customType).toEqual(good);
    expect(goals[1].customType).toBeUndefined();
    expect(parsed.data.goalTemplates[0].customType).toBeUndefined();
    expect(parsed.droppedRecords.map(r => [r.kind, r.id])).toEqual([['goal', 'g2, on student st1'], ['goalTemplate', 't1']]);
    expect(describeLeftOut(parsed).join('; ')).toMatch(/custom goal type is damaged/);
  });

  it('a changed custom type still fails the checksum', async () => {
    const good = { ...ratingType, rating: { min: 1, max: 5, levelLabels: [] } };
    const text = await backupFileText(createBackup({ students: [student([{ id: 'g1', name: 'Good', type: 'CUSTOM', smartGoal: '', customType: good }])], goalTemplates: [], sessions: [] }));
    expect(() => parseBackup(text.replace('Rating thing', 'Rating thinG'))).toThrow(/checksum/);
  });
});
