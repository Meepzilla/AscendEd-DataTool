import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { backupFileText, createBackup, parseBackup } from '../backup';
import type { Student } from '../types';

// A backup keeps every field the app stores. Restore strips fields it doesn't know (so a file can't smuggle in
// others), so a field added to a type but not to the backup schemas is silently lost on every restore.

const source = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');

/** The field names of an interface in types.ts. */
function interfaceFields(name: string): string[] {
  const body = new RegExp(`export interface ${name}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(source('types.ts'))?.[1];
  if (!body) throw new Error(`interface ${name} not found`);
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map(m => m[1]);
}

/** The names in one of backup.ts's KNOWN_KEYS sets. */
function knownKeys(kind: string): string[] {
  const list = new RegExp(`\\b${kind}: new Set\\(\\[([^\\]]*)\\]\\)`).exec(source('backup.ts'))?.[1];
  if (!list) throw new Error(`KNOWN_KEYS.${kind} not found`);
  return [...list.matchAll(/'(\w+)'/g)].map(m => m[1]);
}

describe('backup fields', () => {
  it.each([
    ['Student', 'student'],
    ['Goal', 'goal'],
    ['GoalTemplate', 'template'],
    ['SessionData', 'session'],
    ['StudentIep', 'iep'],
  ])('keeps every field of %s', (iface, kind) => {
    const missing = interfaceFields(iface).filter(field => !knownKeys(kind).includes(field));
    expect(missing).toEqual([]);
  });

  it('keeps a vocabulary goal\'s and template\'s target word type', async () => {
    const goal = { id: 'g1', name: 'Verbs', type: 'VOCABULARY_GROWTH', smartGoal: '', wordCategory: 'verb' };
    const student = { id: 's1', name: 'Ava', userId: 'u', createdAt: '2026-01-01', goals: [goal] } as unknown as Student;
    const template = { id: 't1', name: 'Nouns', type: 'VOCABULARY_GROWTH', createdAt: '2026-01-01', wordCategory: 'noun' };
    const parsed = parseBackup(await backupFileText(createBackup({ students: [student], goalTemplates: [template as never], sessions: [] })));
    expect(parsed.data.students[0].goals[0].wordCategory).toBe('verb');
    expect(parsed.data.goalTemplates[0].wordCategory).toBe('noun');
    expect(parsed.strippedUnknownFields).toBe(false);
  });
});
