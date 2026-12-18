import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { parseSessionCsvRows, planSessionImport, type ImportedSession } from '../../session-import';
import { buildSessionsCsv, unescapeCsvFormula } from '../../session-csv';
import { mergeSessions } from '../../session-merge';
import { buildProgressReport } from '../../report-narrative';
import { backupFileText, createBackup, mergeBackupData, parseBackup, type BackupData } from '../../backup';
import { planRestore } from '../../restore';
import { parseCustomGoalTypesImport } from '../../custom-goal-types-import';
import { parseAbcLists } from '../../abc-lists';
import { parseCommFunctions } from '../../comm-functions';
import { applyStudentImport, matchExistingStudents, readStudentRows } from '../../student-import';
import { checkImportFileSize, MAX_IMPORT_FILE_BYTES } from '../../helpers';
import type { GoalTemplate, SessionData, Student } from '../../types';

// Penetration-style tests for the files a user imports: session CSVs (Reports → Import), student spreadsheets,
// custom goal type files and backups. hostile-imports.test.ts covers the parsers themselves (zip bombs, XXE,
// nested JSON, regex blow-ups, fuzzing); these follow hostile data past the parser, into what the import plans to
// store and into the code that later reads it, and check that a file can only ever add data, never replace or
// re-point what is already on the device.

const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</script>',
  'javascript:alert(1)',
  '<svg onload=alert(1)>',
  '"><iframe srcdoc="<script>alert(1)</script>">',
];

// Nothing an import holds may add a property to every object in the app.
let prototypeBefore = '';
beforeEach(() => {
  prototypeBefore = Object.getOwnPropertyNames(Object.prototype).sort().join(',');
});
afterEach(() => {
  expect(Object.getOwnPropertyNames(Object.prototype).sort().join(',')).toBe(prototypeBefore);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  expect(([] as unknown as Record<string, unknown>).polluted).toBeUndefined();
});

/** A session CSV as the import modal reads it: Papa Parse with headers and the formula escape taken off. */
function readCsv(csv: string): ImportedSession[] {
  const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true, transform: unescapeCsvFormula }).data;
  return parseSessionCsvRows(rows);
}

/** CSV text from rows (Papa quotes every cell that needs it). */
function csvOf(rows: Record<string, string>[]): string {
  const columns = [...new Set(rows.flatMap(r => Object.keys(r)))];
  return Papa.unparse(rows, { columns });
}

const ava = (): Student => ({
  id: 'st-ava', name: 'Ava Smith', createdAt: '2026-01-01T00:00:00.000Z', isArchived: false,
  goals: [{ id: 'g-ava', name: 'Say /s/', type: 'ARTICULATION', smartGoal: 'Ava will say /s/.' }],
} as unknown as Student);
const ben = (): Student => ({
  id: 'st-ben', name: 'Ben Jones', createdAt: '2026-01-01T00:00:00.000Z', isArchived: false,
  goals: [{ id: 'g-ben', name: 'Requests', type: 'ARTICULATION', smartGoal: 'Ben will request.' }],
} as unknown as Student);
const storedSession = (): SessionData => ({
  sessionId: 'sess-1', studentId: 'st-ava', studentName: 'Ava Smith', date: '2026-10-05', time: '09:00', endTime: '09:30',
  activity: 'Cards', notes: 'Original note', goals: [{ goalId: 'g-ava', goalName: 'Say /s/', goalType: 'ARTICULATION', data: { correct: 8, incorrect: 2 } }],
  originalGoalHeaders: [],
} as unknown as SessionData);

describe('session CSV import: prototype pollution through JSON cells', () => {
  const proto = '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"prototype":{"polluted":1}}';
  const csv = csvOf([{
    'Session ID': 'p1', 'Date': '2026-10-06', 'Student ID': 'st-ava', 'Student Name': 'Ava Smith', 'Start Time': '09:00', 'End Time': '09:30',
    'Goal ID': 'g-abc', 'Goal Name': 'Behavior', 'Goal Type': 'BEHAVIOR_ABC',
    'Goal Data: incidents': `[${proto},{"antecedent":"Transition","behavior":"Hit","consequence":"Break","time":"2026-10-06T16:00:00.000Z","__proto__":{"polluted":1}}]`,
    'Goal Data: incident Count': '2',
    'Goal Data: notes': proto,
    'Goal Data: __proto__': proto,
    'Goal Data: constructor': proto,
    'Service Minutes by Type': '__proto__: 5; constructor: 10',
  }]);

  it('keeps the nested keys as plain data all the way through import, merge, reports and a backup round trip', async () => {
    const imported = readCsv(csv);
    const data = imported[0].goals[0].data as Record<string, unknown>;
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
    expect(Object.keys(data).sort()).toEqual(['incidentCount', 'incidents', 'notes']);
    expect(imported[0].serviceMinutes).toBeUndefined();

    const plan = planSessionImport([ava()], [storedSession()], imported, 'u1');
    expect(plan.newCount).toBe(1);
    const added = plan.sessions.find(s => s.sessionId === 'p1')!;

    // Code that reads the data later: Merge Sessions (which copies fields key by key) and the Progress Report.
    const second = { ...added, sessionId: 'p2', goals: added.goals.map(g => ({ ...g, data: { ...g.data } })) };
    const merged = mergeSessions([added, second]);
    expect(Object.getPrototypeOf(merged.goals[0].data)).toBe(Object.prototype);
    const student = plan.students.find(s => s.id === 'st-ava')!;
    buildProgressReport({ student, goals: student.goals, sessions: [added, merged] });

    // Into a backup and back: the restored session holds no own __proto__ at its top level either.
    const text = await backupFileText(createBackup({ students: plan.students, goalTemplates: [], sessions: plan.sessions }));
    const restored = parseBackup(text);
    const restoredData = restored.data.sessions.find(s => s.sessionId === 'p1')!.goals[0].data as Record<string, unknown>;
    expect(Object.getPrototypeOf(restoredData)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(restoredData, '__proto__')).toBe(false);
  });

  it('ignores a "Custom Goal Type" cell that tries to pollute, or is oversized', () => {
    const custom = (cell: string) => readCsv(csvOf([{
      'Session ID': 'c1', 'Date': '2026-10-06', 'Student ID': 'st-ava', 'Goal ID': 'g-c', 'Goal Name': 'Custom', 'Goal Type': 'CUSTOM',
      'Custom Goal Type': cell, 'Goal Data: count': '3',
    }]))[0].goals[0];
    expect(custom(proto).customType).toBeUndefined();
    expect(custom(`{"id":"x","version":1,"name":"${'x'.repeat(100_000)}","color":"#123456","kind":"counter","direction":"increase","extras":{"promptLevel":false,"notes":false},"createdAt":"2026-01-01"}`).customType).toBeUndefined();
    expect(custom('{"__proto__":{"kind":"counter"}}').customType).toBeUndefined();
  });
});

describe('session CSV import: a file cannot replace or re-point data already on the device', () => {
  it('a row reusing a stored Session ID adds nothing and leaves the stored session as it was', () => {
    const before = storedSession();
    const imported = readCsv(csvOf([{
      'Session ID': 'sess-1', 'Date': '2026-10-05', 'Student ID': 'st-ava', 'Student Name': 'Ava Smith', 'Start Time': '09:00',
      'Activity': PAYLOADS[0], 'Session Notes': 'Overwritten note', 'Goal ID': 'g-ava', 'Goal Name': 'Say /s/', 'Goal Type': 'ARTICULATION', 'Goal Data: correct': '0',
    }]));
    const plan = planSessionImport([ava()], [before], imported, 'u1');
    expect(plan.newCount).toBe(0);
    expect(plan.duplicateCount).toBe(1);
    expect(plan.sessions).toEqual([storedSession()]);
  });

  it('a row with one student\'s ID and another\'s name is filed under the ID, and renames no one', () => {
    const imported = readCsv(csvOf([{
      'Session ID': 'x1', 'Date': '2026-10-07', 'Student ID': 'st-ben', 'Student Name': 'Ava Smith', 'Goal ID': 'g-ben', 'Goal Name': 'Requests', 'Goal Type': 'ARTICULATION', 'Goal Data: correct': '1',
    }]));
    const plan = planSessionImport([ava(), ben()], [], imported, 'u1');
    expect(plan.newCount).toBe(1);
    expect(plan.sessions[0]).toMatchObject({ studentId: 'st-ben', studentName: 'Ben Jones' });
    expect(plan.students.map(s => [s.id, s.name])).toEqual([['st-ava', 'Ava Smith'], ['st-ben', 'Ben Jones']]);
  });

  it('never creates a student: a row for a student not on the device is skipped', () => {
    const imported = readCsv(csvOf([{
      'Session ID': 'x2', 'Date': '2026-10-07', 'Student ID': 'st-attacker', 'Student Name': PAYLOADS[1], 'Goal ID': 'g1', 'Goal Name': 'G', 'Goal Type': 'ARTICULATION',
    }]));
    const plan = planSessionImport([ava()], [], imported, 'u1');
    expect(plan).toMatchObject({ newCount: 0, unmatchedCount: 1, addedGoalCount: 0 });
    expect(plan.students).toEqual([ava()]);
  });

  it('a Goal ID that belongs to another student adds the goal to this student only, and leaves the other student alone', () => {
    const imported = readCsv(csvOf([{
      'Session ID': 'x3', 'Date': '2026-10-07', 'Student ID': 'st-ava', 'Goal ID': 'g-ben', 'Goal Name': PAYLOADS[0], 'Goal Type': 'ARTICULATION', 'Goal Data: correct': '4',
    }]));
    const plan = planSessionImport([ava(), ben()], [], imported, 'u1');
    expect(plan.students.find(s => s.id === 'st-ben')).toEqual(ben());
    const avaAfter = plan.students.find(s => s.id === 'st-ava')!;
    expect(avaAfter.goals.map(g => g.name)).toEqual(['Say /s/', PAYLOADS[0]]);
    expect(avaAfter.goals[0]).toEqual(ava().goals[0]);
  });

  it('a Goal ID matching one of the student\'s own goals only adds data to it, never renames or retypes it', () => {
    const imported = readCsv(csvOf([{
      'Session ID': 'x4', 'Date': '2026-10-07', 'Student ID': 'st-ava', 'Goal ID': 'g-ava', 'Goal Name': PAYLOADS[2], 'Goal Type': 'ARTICULATION', 'Goal Data: correct': '4',
    }]));
    const plan = planSessionImport([ava()], [], imported, 'u1');
    expect(plan.students).toEqual([ava()]);
    expect(plan.sessions[0].goals[0]).toMatchObject({ goalId: 'g-ava', goalName: 'Say /s/' });
  });

  it('keeps ids that look like storage keys or paths as plain values, without touching stored data', () => {
    const odd = ['tallymetrics_students_v1_guest', '../../../etc/passwd', 'tallymetrics_passcode_v1', '%2e%2e%2f', 'C:\\Windows\\x'];
    const imported = readCsv(csvOf(odd.map((id, i) => ({
      'Session ID': id, 'Date': '2026-10-08', 'Student ID': 'st-ava', 'Start Time': `10:0${i}`, 'Goal ID': `../${id}`, 'Goal Name': `G${i}`, 'Goal Type': 'ARTICULATION', 'Goal Data: correct': '1',
    }))));
    const plan = planSessionImport([ava()], [storedSession()], imported, 'u1');
    expect(plan.newCount).toBe(odd.length);
    expect(plan.sessions.map(s => s.sessionId).sort()).toEqual([...odd, 'sess-1'].sort());
    expect(plan.sessions.find(s => s.sessionId === 'sess-1')).toEqual(storedSession());
  });
});

describe('session CSV import: hostile field values', () => {
  const row = (extra: Record<string, string>) => ({ 'Session ID': 'h1', 'Date': '2026-10-06', 'Student ID': 'st-ava', 'Goal ID': 'g1', 'Goal Name': 'G', 'Goal Type': 'ARTICULATION', ...extra });

  it('refuses dates that are not real days, including script-looking text', () => {
    for (const date of ['2026-02-30', '13/45/2026', 'javascript:alert(1)', '<img src=x onerror=alert(1)>', '99999-01-01', '0000-00-00', '__proto__']) {
      expect(() => readCsv(csvOf([row({ 'Date': date })])), date).toThrow(/isn't a real date|missing required fields/);
    }
  });

  it('refuses goal types and data capture types the app does not know, including prototype member names', () => {
    for (const goalType of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '<script>', 'CUSTOM ']) {
      expect(() => readCsv(csvOf([row({ 'Goal Type': goalType })])), goalType).toThrow(/goal type this app doesn't know/);
      expect(() => readCsv(csvOf([row({ 'Data Capture Type': goalType })])), goalType).toThrow(/data capture type this app doesn't know/);
    }
  });

  it('keeps script payloads in text fields as the exact text, unexecuted, and the error messages short', () => {
    const imported = readCsv(csvOf([row({ 'Activity': PAYLOADS.join(' '), 'Session Notes': PAYLOADS[3], 'Goal Name': PAYLOADS[4] })]));
    expect(imported[0].activity).toBe(PAYLOADS.join(' '));
    expect(imported[0].notes).toBe(PAYLOADS[3]);
    expect(imported[0].goals[0].goalName).toBe(PAYLOADS[4]);
    // An error quotes at most a short piece of the bad cell, so a toast cannot carry a whole payload.
    try {
      readCsv(csvOf([row({ 'Goal Type': `<script>${'x'.repeat(10_000)}</script>` })]));
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message.length).toBeLessThan(200);
    }
  });

  it('refuses an import file over 10 MB before it is read', () => {
    expect(() => checkImportFileSize(MAX_IMPORT_FILE_BYTES + 1)).toThrow(/larger than 10 MB/);
    expect(() => checkImportFileSize(MAX_IMPORT_FILE_BYTES)).not.toThrow();
  });

  it('reads 100,000-character cells and a few thousand rows quickly', () => {
    const big = 'A'.repeat(100_000);
    const rows = Array.from({ length: 2_000 }, (_, i) => row({ 'Session ID': `r${i}`, 'Session Notes': i === 0 ? big : `n${i}`, 'Goal ID': 'g1' }));
    const start = performance.now();
    const imported = readCsv(csvOf(rows));
    const plan = planSessionImport([ava()], [], imported, 'u1');
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(plan.newCount).toBe(2_000);
    expect(plan.addedGoalCount).toBe(1);
  });
});

describe('student spreadsheet import', () => {
  it('keeps payload names as text, numbers a payload that repeats, and gives new students fresh ids', () => {
    const rows = [
      ['Student Name', 'IEP Start Date', 'Goals'],
      [PAYLOADS[0], '2026-09-01', `Goal 1: ${PAYLOADS[1]} will produce /s/ with 80% accuracy`],
      [PAYLOADS[0], '2026-09-01', ''],
      ['__proto__', '2026-09-01', 'constructor'],
    ];
    const preview = readStudentRows(rows);
    expect(preview.students.map(s => s.name)).toEqual([PAYLOADS[0], `${PAYLOADS[0]} (2)`, '__proto__']);
    const result = applyStudentImport([ava()], matchExistingStudents(preview.students, [ava()]), 'u1');
    expect(result.added).toBe(3);
    const ids = result.students.map(s => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of result.students.slice(1)) expect(s.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.students[0]).toEqual(ava());
  });

  it('updates an existing student only by name match, never by an id the file supplies', () => {
    const rows = [['Student ID', 'Student Name', 'Goals'], ['st-ava', 'Mallory', 'Goal: will greet peers']];
    const preview = readStudentRows(rows);
    const result = applyStudentImport([ava()], matchExistingStudents(preview.students, [ava()]), 'u1');
    expect(result).toMatchObject({ added: 1, updated: 0 });
    expect(result.students[0]).toEqual(ava());
  });
});

describe('custom goal type, ABC list and communication function files', () => {
  const type = (extra: Record<string, unknown> = {}) => ({
    id: 'ct1', version: 1, name: 'Requests', color: '#123456', kind: 'counter', counter: { label: 'Requests', perMinute: false },
    direction: 'increase', extras: { promptLevel: false, notes: true }, createdAt: '2026-01-01T00:00:00.000Z', ...extra,
  });

  it('keeps script payloads in names and labels as text, within the length limits', () => {
    const [parsed] = parseCustomGoalTypesImport(JSON.stringify([type({ name: '<img src=x onerror=alert(1)>', counter: { label: '<svg onload=alert(1)>', perMinute: false } })]));
    expect(parsed.name).toBe('<img src=x onerror=alert(1)>');
    expect(() => parseCustomGoalTypesImport(JSON.stringify([type({ name: `<script>${'x'.repeat(60)}</script>` })]))).toThrow();
  });

  it('drops a nested __proto__ in a type instead of copying it', () => {
    const text = JSON.stringify([type()]).replace('"extras":{', '"extras":{"__proto__":{"polluted":1},');
    const [parsed] = parseCustomGoalTypesImport(text);
    expect(Object.prototype.hasOwnProperty.call(parsed.extras, '__proto__')).toBe(false);
    expect((parsed.extras as unknown as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('refuses communication function keys that would collide with object members or break out of a field name', () => {
    // A key is stored with a suffix ("requestingSpontaneous"), so only these three could ever reach an object's prototype.
    for (const key of ['__proto__', 'constructor', 'prototype', 'a-b', '<x>', 'x y', '1abc', '_x', 'x'.repeat(61)]) {
      expect(parseCommFunctions([{ key, label: 'L' }, { key: 'requesting', label: 'Requesting' }]).ok, key).toBe(false);
    }
    expect(parseCommFunctions([{ key: 'requesting', label: '<img src=x onerror=alert(1)>' }])).toMatchObject({ ok: true });
  });

  it('refuses ABC list entries that are not short strings', () => {
    expect(parseAbcLists({ antecedents: ['x'.repeat(61)], behaviors: [], consequences: [] })).toBeNull();
    expect(parseAbcLists({ antecedents: [{ toString: 'x' }], behaviors: [], consequences: [] })).toBeNull();
    expect(parseAbcLists({ antecedents: [], behaviors: [], consequences: [{ label: 'x', fn: '__proto__' }] })).toBeNull();
    expect(parseAbcLists({ antecedents: [PAYLOADS[0]], behaviors: [], consequences: [] })?.antecedents).toEqual([PAYLOADS[0]]);
  });
});

// ---- Backups ----

const backupJson = (data: Partial<BackupData>, extra: Record<string, unknown> = {}) => JSON.stringify({
  app: 'AscendEd', version: 1, exportedAt: '2026-01-01T00:00:00.000Z',
  data: { students: [], goalTemplates: [], sessions: [], ...data }, ...extra,
});

describe('tampered backups', () => {
  it('rejects a checksum that was edited, truncated or swapped for another backup\'s', async () => {
    const text = await backupFileText(createBackup({ students: [ava()], goalTemplates: [], sessions: [storedSession()] }));
    const { checksum } = JSON.parse(text) as { checksum: string };
    const other = JSON.parse(await backupFileText(createBackup({ students: [ben()], goalTemplates: [], sessions: [] }))) as { checksum: string };
    const flipped = checksum.slice(0, -1) + (checksum.endsWith('0') ? '1' : '0');
    for (const bad of [flipped, checksum.slice(0, 32), checksum.toUpperCase(), other.checksum, ' ']) {
      expect(() => parseBackup(text.replace(checksum, bad)), bad).toThrow(/checksum/);
    }
  });

  it('rejects a backup whose fields have the wrong types', () => {
    const bad: Partial<BackupData>[] = [
      { students: {} as unknown as Student[] },
      { students: [{ id: 'a', name: 5, goals: [] }] as unknown as Student[] },
      { students: [{ id: 'a', name: 'A', goals: 'x' }] as unknown as Student[] },
      { students: [{ id: '', name: 'A', goals: [] }] as unknown as Student[] },
      { students: [{ id: ['a'], name: 'A', goals: [] }] as unknown as Student[] },
      { sessions: [{ sessionId: 's', studentId: 'a', date: 20261005 }] as unknown as SessionData[] },
      { sessions: [{ sessionId: 's', studentId: 'a', date: '2026-10-05', goals: [{ goalId: 'g', goalName: 'G', goalType: 'ARTICULATION', data: [1, 2] }] }] as unknown as SessionData[] },
      { sessions: [{ sessionId: 's', studentId: 'a', date: '2026-10-05', serviceMinutes: { related: '30' } }] as unknown as SessionData[] },
      { goalTemplates: [{ id: 't', name: 'T', type: 'ARTICULATION', sessionTargetValue: '80' }] as unknown as GoalTemplate[] },
    ];
    for (const data of bad) expect(() => parseBackup(backupJson(data)), JSON.stringify(data)).toThrow(/not a Tallymetrics backup|damaged/);
  });

  it('drops sessions whose dates are not real dates, including script-looking text', () => {
    const sessions = ['2026-02-30', 'javascript:alert(1)', '<img src=x onerror=alert(1)>', '', 'NaN', '+275760-09-14'].map((date, i) => ({ sessionId: `s${i}`, studentId: 'st-ava', date }));
    const parsed = parseBackup(backupJson({ sessions: sessions as unknown as SessionData[] }));
    expect(parsed.data.sessions).toEqual([]);
    expect(parsed.droppedRecords.map(r => r.id)).toEqual(sessions.map(s => s.sessionId));
  });

  it('a merge restore never replaces a student, goal, template or session already on the device with one claiming its id', () => {
    const current: BackupData = {
      students: [ava()],
      goalTemplates: [{ id: 't1', name: 'Mine', type: 'ARTICULATION', createdAt: new Date('2026-01-01') } as unknown as GoalTemplate],
      sessions: [storedSession()],
    };
    const incoming = parseBackup(backupJson({
      students: [
        { ...ava(), name: PAYLOADS[0], goals: [{ id: 'g-ava', name: PAYLOADS[1], type: 'BEHAVIOR_ABC', smartGoal: 'x' }, { id: 'g-new', name: 'New', type: 'ARTICULATION' }] },
      ] as unknown as Student[],
      goalTemplates: [{ id: 't1', name: PAYLOADS[2], type: 'ARTICULATION' }] as unknown as GoalTemplate[],
      sessions: [{ ...storedSession(), notes: 'Replaced?', goals: [] }, { ...storedSession(), sessionId: 'sess-new' }] as unknown as SessionData[],
    }));
    const { next, summary } = planRestore(current, incoming, 'merge');
    const avaAfter = next.students.find(s => s.id === 'st-ava')!;
    expect(next.students).toHaveLength(1);
    expect(avaAfter.name).toBe('Ava Smith');
    expect(avaAfter.goals[0]).toEqual(ava().goals[0]);
    expect(avaAfter.goals.map(g => g.id)).toEqual(['g-ava', 'g-new']);
    expect(next.goalTemplates).toEqual(current.goalTemplates);
    expect(next.sessions.find(s => s.sessionId === 'sess-1')).toEqual(storedSession());
    expect(summary).toMatchObject({ students: 0, goalTemplates: 0, sessions: 1, goals: 1 });
  });

  it('a backup holding the same id twice adds it once in a merge', () => {
    const twice = { students: [], goalTemplates: [], sessions: [storedSession(), { ...storedSession(), notes: 'second copy' }] };
    const { merged, added } = mergeBackupData({ students: [], goalTemplates: [], sessions: [] }, twice);
    expect(added.sessions).toBe(1);
    expect(merged.sessions).toEqual([storedSession()]);
  });

  it('a session claiming another student\'s id stays a record of that id: it cannot rename or move the student', () => {
    const incoming = parseBackup(backupJson({
      sessions: [{ sessionId: 'evil', studentId: 'st-ava', studentName: PAYLOADS[0], date: '2026-10-09' }] as unknown as SessionData[],
    }));
    const { next } = planRestore({ students: [ava()], goalTemplates: [], sessions: [] }, incoming, 'merge');
    expect(next.students).toEqual([ava()]);
    expect(next.sessions).toHaveLength(1);
  });

  it('a restored payload holds no __proto__ or constructor key at any record level and pollutes nothing', () => {
    const text = backupJson({
      students: [{ id: 'st-ava', name: 'Ava', goals: [{ id: 'g', name: 'G', type: 'ARTICULATION', __proto__: { polluted: 1 } }], iep: { __proto__: { polluted: 1 } } }] as unknown as Student[],
    }).replace('"goals":[{', '"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"goals":[{"__proto__":{"polluted":1},');
    const parsed = parseBackup(text);
    const student = parsed.data.students[0] as unknown as Record<string, unknown>;
    expect(Object.entries(student).filter(([, v]) => v !== undefined).map(([k]) => k).sort()).toEqual(['goals', 'id', 'iep', 'name']);
    expect(Object.keys(parsed.data.students[0].iep!)).toEqual([]);
    expect(Object.prototype.hasOwnProperty.call(student, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(student, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parsed.data.students[0].goals[0], '__proto__')).toBe(false);
    expect(parsed.strippedUnknownFields).toBe(true);
  });
});

describe('a session CSV exported, then imported back', () => {
  it('returns every payload exactly as it was, without adding or losing characters', () => {
    const notes = [...PAYLOADS, '=HYPERLINK("http://example.invalid","x")', '@SUM(1)', '+1', '-1+1', '\t=1', ' =1'].join('\n');
    const session = { ...storedSession(), sessionId: 'rt', notes, activity: PAYLOADS[0], studentName: PAYLOADS[1] } as SessionData;
    const { csv } = buildSessionsCsv([session], 'x', {}, new Date('2026-10-10T00:00:00Z'));
    const [back] = readCsv(csv);
    expect(back).toMatchObject({ notes, activity: PAYLOADS[0], studentName: PAYLOADS[1] });
  });
});
