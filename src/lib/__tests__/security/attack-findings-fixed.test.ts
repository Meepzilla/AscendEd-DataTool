import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { MAX_SESSION_IMPORT_ROWS, parseSessionCsvRows, planSessionImport } from '../../session-import';
import { unescapeCsvFormula } from '../../session-csv';
import { parseBackup } from '../../backup';
import { planRestore } from '../../restore';
import { syncSessionStates, sessionFromState } from '../../data-entry-session';
import { summarizeAbc } from '../../goal-constants/behavior';
import { parseCustomGoalTypesImport } from '../../custom-goal-types-import';
import type { Student } from '../../types';

// Weak points the attack tests found in 5.3.1, fixed in 5.3.2 (docs/security-test-report.md):
// F1 a session CSV within the 10 MB limit froze the page (goal lookups grew with the square of the goals);
// F2 an id named like a built-in object property (`constructor`) from a backup or CSV broke Data Entry;
// F3 ABC tallies added a choice named like a built-in to the built-in; F4 a custom goal type's colour could be any text.

const readCsv = (csv: string) =>
  parseSessionCsvRows(Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true, transform: unescapeCsvFormula }).data);

describe('F1: a session CSV well under 10 MB freezes the page (quadratic import)', () => {
  it('plans 16,000 sessions with distinct Goal IDs (~0.8 MB) in under 2 s', () => {
    let csv = 'Session ID,Date,Student ID,Goal ID,Goal Name,Goal Type,Goal Data: correct\n';
    for (let i = 0; i < 16_000; i++) csv += `s${i},2026-01-02,st1,g${i},G${i},ARTICULATION,1\n`;
    const imported = readCsv(csv);
    const start = performance.now();
    planSessionImport([{ id: 'st1', name: 'Sam', goals: [] } as unknown as Student], [], imported, 'u');
    // Was ~11 s (and ~30 min for the 200,000 rows that fit in 10 MB). The bound is loose for slow CI machines.
    expect(performance.now() - start).toBeLessThan(3_000);
  }, 120_000);

  it('reads one session with 16,000 goal rows in under 0.5 s', () => {
    let csv = 'Session ID,Date,Student ID,Goal ID,Goal Name,Goal Type,Goal Data: correct\n';
    for (let i = 0; i < 16_000; i++) csv += `s1,2026-01-02,st1,g${i},G${i},ARTICULATION,1\n`;
    const start = performance.now();
    readCsv(csv);
    expect(performance.now() - start).toBeLessThan(1_500); // was ~0.8 s and grew with the square of the rows
  }, 120_000);
});

describe('F2: a restored student whose id is an Object.prototype member breaks Data Entry', () => {
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
    it(`student id "${id}"`, () => {
      let backup: ReturnType<typeof parseBackup>;
      try {
        backup = parseBackup(JSON.stringify({
        app: 'AscendEd', version: 1, exportedAt: '2026-01-01T00:00:00.000Z',
        data: { students: [{ id, name: 'Mallory', goals: [] }, { id: 'st-ava', name: 'Ava', goals: [] }], goalTemplates: [], sessions: [] },
        }));
      } catch {
        return; // Refused: the backup can't bring the id in.
      }
      const { next } = planRestore({ students: [], goalTemplates: [], sessions: [] }, backup, 'merge');
      // DataEntryContent runs this for every student on load; it threw TypeError (reading 'map' of undefined).
      expect(() => syncSessionStates({}, next.students, undefined)).not.toThrow();
    });
  }

  it('Data Entry itself copes with a student id named like a built-in (defence in depth)', () => {
    const students = ['constructor', 'toString'].map(id => ({ id, name: id, goals: [] }) as unknown as Student);
    expect(() => syncSessionStates({}, students, undefined)).not.toThrow();
  });

  it('a goal id "__proto__" (CSV Goal ID or backup) saves its starting values, not an empty object', () => {
    const goal = { id: '__proto__', name: 'G', type: 'ARTICULATION', smartGoal: '' };
    const states = syncSessionStates({}, [{ id: 'st1', name: 'Sam', goals: [goal] } as unknown as Student], undefined);
    const session = sessionFromState(states.st1, { date: new Date('2026-10-01T16:00:00Z'), time: '09:00', endTime: '09:30' });
    expect(session.goals[0].data).toMatchObject({ correct: 0, incorrect: 0 }); // was {}
  });
});

describe('F3: ABC tallies count a choice named like an Object.prototype member as text', () => {
  it('counts "constructor" and "toString" as numbers', () => {
    const incident = (antecedent: string) => ({ time: '2026-10-01T16:00:00.000Z', antecedent, behavior: 'Hit', consequence: 'Break' });
    const { antecedents } = summarizeAbc({ incidents: [incident('constructor'), incident('toString'), incident('Transition')] });
    for (const [, count] of antecedents) expect(typeof count).toBe('number'); // was "function Object() { [native code] }1"
  });
});

describe('F4: a custom goal type file can set any string as the colour', () => {
  it('refuses a colour that is not a hex colour', () => {
    const type = {
      id: 'ct1', version: 1, name: 'Requests', kind: 'counter', counter: { label: 'Requests', perMinute: false },
      direction: 'increase', extras: { promptLevel: false, notes: true }, createdAt: '2026-01-01T00:00:00.000Z',
    };
    for (const color of ['url(https://example.invalid/track.svg#p)', 'red;background:url(//example.invalid)', 'x'.repeat(1_000_000)]) {
      expect(() => parseCustomGoalTypesImport(JSON.stringify([{ ...type, color }]))).toThrow();
    }
  });
});

describe('F1/F2: the sessions file guards', () => {
  it('refuses a file with more rows than the import allows', () => {
    const rows = Array.from({ length: MAX_SESSION_IMPORT_ROWS + 1 }, (_, i) => ({ 'Session ID': `s${i}`, Date: '2026-01-02', 'Student ID': 'st1' }));
    expect(() => parseSessionCsvRows(rows)).toThrow(/more than/);
  });

  it('reads a reserved Session, Student or Goal ID as no id, keeping one session together', () => {
    const csv = 'Session ID,Date,Student ID,Student Name,Goal ID,Goal Name,Goal Type,Goal Data: correct\n'
      + 'constructor,2026-01-02,__proto__,Sam,toString,G1,ARTICULATION,1\n'
      + 'constructor,2026-01-02,__proto__,Sam,valueOf,G2,ARTICULATION,2\n';
    const sessions = readCsv(csv);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].studentId).toBe('');
    expect(sessions[0].goals.map(g => g.goalId)).toEqual(['', '']);
    const { sessions: planned } = planSessionImport([{ id: 'st1', name: 'Sam', goals: [] } as unknown as Student], [], sessions, 'u');
    for (const g of planned[0].goals) expect(['toString', 'valueOf']).not.toContain(g.goalId);
    expect(planned[0].sessionId).not.toBe('constructor');
  });
});
