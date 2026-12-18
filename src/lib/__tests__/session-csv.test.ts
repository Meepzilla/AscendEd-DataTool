import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { buildSessionsCsv, deidentifiedSessionRows, parseAccessBarriers, parseServiceMinutesByType, sessionsCsvFileName, unescapeCsvFormula } from '../session-csv';
import { parseSessionCsvRows } from '../session-import';
import { isPlaintextBackupAcknowledged, PLAINTEXT_BACKUP_ACKNOWLEDGEMENT } from '../backup';
import { session } from './helpers';
import type { SessionGoalData } from '../types';

const deidentified = () => buildSessionsCsv(
  [session({
    sessionId: 's1', studentId: 'st1', studentName: 'Ava Example', date: '2026-10-05', time: '09:00', endTime: '09:30',
    activity: 'Circle time game', notes: 'Ava was very chatty today, asked for mom.',
    goals: [{
      goalId: 'g1', goalName: 'Say two-word phrases', goalType: 'LANGUAGE_EXPRESSION',
      data: { correct: 4, incorrect: 1, promptLevel: 'verbal prompt', observation: 'She smiled a lot' },
    }],
  })],
  'Ava Example',
  { deidentified: true },
  new Date('2026-11-06T12:00:00'),
);

describe('de-identified session CSV', () => {
  it('has no student name, notes, activity, goal name, or free-text goal data', () => {
    const { csv } = deidentified();
    expect(csv).not.toContain('Ava Example');
    expect(csv).not.toContain('chatty');
    expect(csv).not.toContain('Circle time');
    expect(csv).not.toContain('Say two-word phrases');
    expect(csv).not.toContain('verbal prompt');
    expect(csv).not.toContain('smiled');
    expect(csv).not.toContain('Student Name');
    expect(csv).not.toContain('Session Notes');
    expect(csv).not.toContain('Activity');
    expect(csv).not.toContain('Goal Name');
  });

  it('keeps IDs, dates, minutes, and numeric goal measures', () => {
    const { csv } = deidentified();
    const rows = Papa.parse<Record<string, string>>(csv, { header: true }).data;
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row['Session ID']).toBe('s1');
    expect(row['Student ID']).toBe('st1');
    expect(row['Goal ID']).toBe('g1');
    expect(row['Goal Type']).toBe('LANGUAGE_EXPRESSION');
    expect(row['Date']).toContain('2026');
    expect(row['Minutes']).toBe('30');
    expect(row['Goal Data: correct']).toBe('4');
    expect(row['Goal Data: incorrect']).toBe('1');
    expect(row['Attendance']).toBe('Held');
  });

  it('keeps a unit only from the codes of the goal\'s own type', () => {
    const rows = deidentifiedSessionRows([session({
      goals: [
        { goalId: 'i1', goalName: 'Intelligibility', goalType: 'INTELLIGIBILITY', data: { understood: 3, unit: 'morphemes' } },
        { goalId: 'i2', goalName: 'Intelligibility', goalType: 'INTELLIGIBILITY', data: { understood: 3, unit: 'utterances' } },
        { goalId: 'm1', goalName: 'MLU', goalType: 'LANGUAGE_SAMPLE', data: { unit: 'morphemes' } },
        { goalId: 'm2', goalName: 'MLU', goalType: 'LANGUAGE_SAMPLE', data: { unit: 'utterances' } },
      ],
    })]);
    expect(rows.map(r => r['Goal Data: unit'])).toEqual([undefined, 'utterances', 'morphemes', undefined]);
  });

  it('keeps Communication Trials codes and item results, never typed mode names, item names or notes', () => {
    const rows = deidentifiedSessionRows([session({
      sessionId: 's4', studentId: 'st1', studentName: 'Ava Example',
      goals: [
        {
          goalId: 'g2', goalName: 'Request help', goalType: 'COMMUNICATION_TRIALS',
          data: {
            trials: [
              { mode: 'aac', support: 'V', outcome: 'correct', at: '2026-10-05T09:01:00.000Z' },
              { mode: 'ava-board', support: 'M', outcome: 'declined' },
            ],
            context: { partner: 'Ms. Rivera' }, nextStep: 'Try at lunch with Ava\'s brother',
          },
        },
        { goalId: 'g3', goalName: 'Sight words', goalType: 'CUSTOM', data: { items: [{ label: 'the', result: 'correct' }, { label: 'Ava', result: '' }] } },
      ],
    })]);
    expect(JSON.parse(rows[0]['Goal Data: trials'] as string)).toEqual([
      { mode: 'aac', support: 'V', outcome: 'correct' },
      { mode: 'other', support: 'M', outcome: 'declined' },
    ]);
    expect(JSON.parse(rows[1]['Goal Data: items'] as string)).toEqual(['correct', '']);
    const text = JSON.stringify(rows);
    for (const typed of ['Rivera', 'lunch', 'ava-board', 'Ava', '"the"']) expect(text).not.toContain(typed);
  });

  it('round-trips trial grids, converted counts and Intelligibility settings, with nothing typed', () => {
    const goals = [
      { goalId: 'd1', goalName: 'Ava sorts colors', goalType: 'DISCRETE_TRIALS', data: { trials: ['correct', 'incorrect', 'untouched'] } },
      { goalId: 'q1', goalName: 'Steps', goalType: 'SEQUENCED_TRIALS', data: { trials: ['approximate', 'correct'] } },
      {
        goalId: 'o1', goalName: 'Opportunities', goalType: 'COMMUNICATION_OPPORTUNITIES',
        data: { count: 2, trials: ['correct', 'correct'], countConverted: 'COMMUNICATION_OPPORTUNITIES' },
      },
      { goalId: 'c1', goalName: 'Cleared', goalType: 'COMMUNICATION_TRIALS', data: { count: 4, trials: [], countConverted: 'COMMUNICATION_TRIALS' } },
      {
        goalId: 'i1', goalName: 'Ava is understood', goalType: 'INTELLIGIBILITY',
        data: { understood: 6, partly: 2, notUnderstood: 2, unit: 'words', listener: 'unfamiliar', task: 'sentences' },
      },
      { goalId: 'x1', goalName: 'Typed', goalType: 'INTELLIGIBILITY', data: { listener: 'Ava\'s mom', task: 'at lunch' } },
    ] as SessionGoalData[];
    const { csv } = buildSessionsCsv([session({ sessionId: 's9', studentId: 'st1', studentName: 'Ava Example', goals })], 'Ava Example', { deidentified: true });
    expect(csv).not.toContain('Ava');
    expect(csv).not.toContain('lunch');
    const imported = parseSessionCsvRows(Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data);
    const byId = new Map(imported[0].goals.map(g => [g.goalId, g.data]));
    expect(byId.get('d1')).toMatchObject({ trials: ['correct', 'incorrect', 'untouched'] });
    expect(byId.get('q1')).toMatchObject({ trials: ['approximate', 'correct'] });
    expect(byId.get('o1')).toMatchObject({ count: 2, trials: ['correct', 'correct'], countConverted: 'COMMUNICATION_OPPORTUNITIES' });
    expect(byId.get('c1')).toMatchObject({ count: 4, trials: [], countConverted: 'COMMUNICATION_TRIALS' });
    expect(byId.get('i1')).toMatchObject({ understood: 6, partly: 2, notUnderstood: 2, unit: 'words', listener: 'unfamiliar', task: 'sentences' });
    expect(byId.get('x1')).not.toHaveProperty('listener');
    expect(byId.get('x1')).not.toHaveProperty('task');
  });

  it('names the file without the student name', () => {
    const { fileName } = deidentified();
    expect(fileName).toBe('sessions_deidentified_2026-11-06.csv');
    expect(fileName).not.toContain('ava');
    expect(sessionsCsvFileName('Ava Example', { deidentified: true }, new Date('2026-11-06T12:00:00')))
      .toBe('sessions_deidentified_2026-11-06.csv');
  });

  it('still exports a row for a session with no goals, and a missed session without its note', () => {
    const rows = deidentifiedSessionRows([
      session({ sessionId: 's2', studentId: 'st1', studentName: 'Ava Example', goals: [] }),
      session({
        sessionId: 's3', studentId: 'st1', studentName: 'Ava Example', goals: [],
        missed: { reason: 'student-absent', note: 'Home sick with a fever, mom called.' },
      }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]['Student Name']).toBeUndefined();
    expect(rows[1]['Attendance']).toBe('Missed: Student absent');
    expect(JSON.stringify(rows)).not.toContain('fever');
    expect(JSON.stringify(rows)).not.toContain('Ava Example');
  });

  it('identified export (the default) is unchanged: name and notes stay in, file is named for the student', () => {
    const { csv, fileName } = buildSessionsCsv(
      [session({ studentName: 'Ava Example', notes: 'Ava was chatty.' })],
      'Ava Example',
      {},
      new Date('2026-11-06T12:00:00'),
    );
    expect(csv).toContain('Ava Example');
    expect(csv).toContain('Ava was chatty.');
    expect(fileName).toBe('sessions_ava_example_2026-11-06.csv');
  });

  it('exports the stored date on the right day, not a day early', () => {
    const { csv } = buildSessionsCsv(
      [session({ date: '2026-10-05', time: '09:00', endTime: '09:30', goals: [] })],
      'Ava Example',
      {},
      new Date('2026-11-06T12:00:00'),
    );
    const rows = Papa.parse<Record<string, string>>(csv, { header: true }).data;
    expect(rows).toHaveLength(1);
    // In America/Los_Angeles the old formatDate read "2026-10-05" as UTC midnight: Oct 4.
    expect(rows[0]['Date']).toBe('Oct 5, 2026');
    const deidentifiedRows = deidentifiedSessionRows([session({ date: '2026-10-05', goals: [] })]);
    expect(deidentifiedRows[0]['Date']).toBe('Oct 5, 2026');
  });
});

describe('plaintext backup acknowledgement', () => {
  it('accepts the confirmation word, case-insensitively and with surrounding space', () => {
    expect(PLAINTEXT_BACKUP_ACKNOWLEDGEMENT).toBe('PLAINTEXT');
    expect(isPlaintextBackupAcknowledged('PLAINTEXT')).toBe(true);
    expect(isPlaintextBackupAcknowledged('plaintext')).toBe(true);
    expect(isPlaintextBackupAcknowledged('  Plaintext  ')).toBe(true);
  });

  it('rejects anything that is not the word', () => {
    expect(isPlaintextBackupAcknowledged('')).toBe(false);
    expect(isPlaintextBackupAcknowledged('PLAIN')).toBe(false);
    expect(isPlaintextBackupAcknowledged('PLAINTEXT!')).toBe(false);
    expect(isPlaintextBackupAcknowledged('yes')).toBe(false);
  });
});

describe('CSV formula injection (CWE-1236)', () => {
  it('writes formula-like text as text, and leaves numbers alone', () => {
    const s = session({ notes: '=HYPERLINK("http://example.com","click")', activity: '-cmd|calc', goals: [{ goalId: 'g', goalName: '@SUM(A1)', goalType: 'GOAL_ATTAINMENT_SCALE', data: { gasLevel: -1 } }] });
    const { csv } = buildSessionsCsv([s], 'Ava');
    expect(csv).toContain(`"'=HYPERLINK(""http://example.com"",""click"")"`);
    expect(csv).toContain(`"'-cmd|calc"`);
    expect(csv).toContain(`"'@SUM(A1)"`);
    expect(csv).not.toMatch(/,=|,@|,\+/);
    expect(csv).toMatch(/,-1(,|\r?\n|$)/); // a GAS level of -1 stays a number
  });

  it('comes back unchanged when the CSV is imported again', () => {
    const notes = '=1+2 and +plus, -minus @at';
    const { csv } = buildSessionsCsv([session({ notes, activity: 'plain words' })], 'Ava');
    const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true, transform: (v: string) => unescapeCsvFormula(v) }).data;
    expect(rows[0]['Session Notes']).toBe(notes);
    expect(rows[0]['Activity']).toBe('plain words');
    expect(unescapeCsvFormula("'plain")).toBe("'plain"); // an apostrophe the user typed stays
  });

  it('escapes a formula starter hiding behind leading whitespace', () => {
    const s = session({ notes: ' =HYPERLINK("http://example.com","click")', activity: '\t@SUM(A1)' });
    const { csv } = buildSessionsCsv([s], 'Ava');
    const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data;
    expect(rows[0]['Session Notes']).toBe('\' =HYPERLINK("http://example.com","click")');
    expect(rows[0]['Activity']).toBe('\'\t@SUM(A1)');
  });

  it('a whitespace-hidden formula note comes back unchanged when the CSV is imported again', () => {
    const notes = ' =1+2';
    const { csv } = buildSessionsCsv([session({ notes })], 'Ava');
    const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true, transform: (v: string) => unescapeCsvFormula(v) }).data;
    expect(rows[0]['Session Notes']).toBe(notes);
    expect(unescapeCsvFormula("' =1+2")).toBe(' =1+2');
  });

  it('leaves ordinary text and plain negative numbers alone, with or without leading spaces', () => {
    const s = session({ notes: '   worked on turn taking', activity: ' -5' });
    const { csv } = buildSessionsCsv([s], 'Ava');
    const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data;
    expect(rows[0]['Session Notes']).toBe('   worked on turn taking');
    expect(rows[0]['Activity']).toBe(' -5');
  });
});

describe('parseServiceMinutesByType', () => {
  it('parses a full split', () => {
    expect(parseServiceMinutesByType('Related Service: 20; AAC: 10')).toEqual({ related: 20, aac: 10 });
  });

  it('parses a single type', () => {
    expect(parseServiceMinutesByType('AAC: 15')).toEqual({ aac: 15 });
  });

  it('matches labels case-insensitively, ignoring surrounding space', () => {
    expect(parseServiceMinutesByType(' related service : 20 ; aac: 5')).toEqual({ related: 20, aac: 5 });
  });

  it('returns undefined for garbage, empty, and missing values', () => {
    expect(parseServiceMinutesByType('nonsense')).toBeUndefined();
    expect(parseServiceMinutesByType('Related Service: twenty')).toBeUndefined();
    expect(parseServiceMinutesByType('')).toBeUndefined();
    expect(parseServiceMinutesByType(undefined)).toBeUndefined();
  });

  it('returns undefined when every entry is zero, and drops zero entries from a split', () => {
    expect(parseServiceMinutesByType('Related Service: 0; AAC: 0')).toBeUndefined();
    expect(parseServiceMinutesByType('Related Service: 0; AAC: 10')).toEqual({ aac: 10 });
  });

  it('round-trips the export format for a split session', () => {
    const { csv } = buildSessionsCsv(
      [session({ time: '09:00', endTime: '09:30', serviceMinutes: { related: 20, aac: 10 } })],
      'Ava',
    );
    const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data;
    expect(rows[0]['Service Minutes by Type']).toBe('Related Service: 20; AAC: 10');
    expect(parseServiceMinutesByType(rows[0]['Service Minutes by Type'])).toEqual({ related: 20, aac: 10 });
  });

  it('exports Data Capture Type on both identified and de-identified goal rows', () => {
    const s = session({
      originalGoalHeaders: [{ id: 'g1', name: 'Fluency via GAS', type: 'FLUENCY_SYLLABLE_STUTTER', dataCaptureType: 'GOAL_ATTAINMENT_SCALE', smartGoal: '' }],
      goals: [{ goalId: 'g1', goalName: 'Fluency via GAS', goalType: 'FLUENCY_SYLLABLE_STUTTER', data: { gasLevel: 1, recorded: true } }],
    });
    const identifiedRows = Papa.parse<Record<string, string>>(buildSessionsCsv([s], 'Ava').csv, { header: true, skipEmptyLines: true }).data;
    expect(identifiedRows[0]['Goal Type']).toBe('FLUENCY_SYLLABLE_STUTTER');
    expect(identifiedRows[0]['Data Capture Type']).toBe('GOAL_ATTAINMENT_SCALE');

    const deidRows = Papa.parse<Record<string, string>>(buildSessionsCsv([s], 'Ava', { deidentified: true }).csv, { header: true, skipEmptyLines: true }).data;
    expect(deidRows[0]['Goal Type']).toBe('FLUENCY_SYLLABLE_STUTTER');
    expect(deidRows[0]['Data Capture Type']).toBe('GOAL_ATTAINMENT_SCALE');
  });
});

describe('access barriers column', () => {
  const withBarriers = (accessBarriers: unknown) => ({
    ...session({ goals: [{ goalId: 'g1', goalName: 'Request help', goalType: 'COMMUNICATION_TRIALS', data: { trials: [] } }] }),
    accessBarriers,
  }) as ReturnType<typeof session>;
  const parse = (csv: string) => Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data;

  it('writes the barriers as labels, in list order, on identified and de-identified rows', () => {
    const s = withBarriers(['fatigue', 'motor-access', 'not-a-barrier']);
    expect(parse(buildSessionsCsv([s], 'Ava').csv)[0]['Access Barriers']).toBe('Motor access; Fatigue');
    expect(parse(buildSessionsCsv([s], 'Ava', { deidentified: true }).csv)[0]['Access Barriers']).toBe('Motor access; Fatigue');
    expect(parse(buildSessionsCsv([withBarriers(undefined)], 'Ava').csv)[0]['Access Barriers']).toBe('');
  });

  it('reads the cell back as the session\'s barriers, dropping anything unknown', () => {
    expect(parseAccessBarriers('Motor access; Fatigue')).toEqual(['motor-access', 'fatigue']);
    expect(parseAccessBarriers(' fatigue ;UNFAMILIAR PARTNER; banana; fatigue')).toEqual(['fatigue', 'unfamiliar-partner']);
    expect(parseAccessBarriers('banana')).toBeUndefined();
    expect(parseAccessBarriers('')).toBeUndefined();
  });

  it('round-trips through export and import', () => {
    const [row] = parse(buildSessionsCsv([withBarriers(['device-location', 'other'])], 'Ava').csv);
    const [imported] = parseSessionCsvRows([row]);
    expect(imported.accessBarriers).toEqual(['device-location', 'other']);
    const [plain] = parseSessionCsvRows([{ ...row, 'Access Barriers': '' }]);
    expect(plain.accessBarriers).toBeUndefined();
  });
});
