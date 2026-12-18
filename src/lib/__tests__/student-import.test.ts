import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readXlsx, serialToDate } from '../xlsx-read';
import {
  applyStudentImport, classifyGoal, goalName, goalSimilarity, goalTarget, goalTargetDate, iepGlanceRows, importedIep, matchExistingStudents, moveIepToCurrentYear, parseDate, parseService,
  readStudentRows, splitGoals, yearLessADay,
} from '../student-import';
import { serviceLines } from '../student-overview';
import type { Student } from '../types';

// Made-up students; the layout follows an "IEP at a glance" sheet.

/** A minimal .xlsx: shared strings, an inline string, and dates in a built-in and a custom date format. */
function workbook(): Uint8Array {
  const shared = ['Student Name', 'IEP Start Date', 'IEP End Date', 'Service Time(s)', 'Goals', 'Pat &amp; Lee',
    'Language: Pat will use 3 plurals in 4 of 5 opportunities by Mar 2027. | Goal 2: By Mar 2027, given a model, use AAC to greet peers in 80% of opportunities.'];
  const files = {
    'xl/workbook.xml': '<workbook><sheets><sheet name="IEPs" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst>${shared.map(s => `<si><t>${s}</t></si>`).join('')}<si><r><t>Ri</t></r><r><t>ch</t></r></si></sst>`,
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="mmm d, yyyy"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row>
      <row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2" s="1"><v>46154</v></c><c r="C2" s="2"><v>46518</v></c><c r="D2" t="inlineStr"><is><t>120 min/month - Related</t></is></c><c r="E2" t="s"><v>6</v></c></row>
      <row r="4"><c r="A4" t="s"><v>7</v></c><c r="C4"><v>12</v></c></row>
    </sheetData></worksheet>`,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

describe('reading an .xlsx', () => {
  it('reads shared and inline strings, dates by their style, numbers and gaps', () => {
    const rows = readXlsx(workbook());
    expect(rows[0]).toEqual(['Student Name', 'IEP Start Date', 'IEP End Date', 'Service Time(s)', 'Goals']);
    expect(rows[1].slice(0, 4)).toEqual(['Pat & Lee', '2026-05-12', '2027-05-11', '120 min/month - Related']);
    expect(rows[2]).toEqual([]);
    expect(rows[3]).toEqual(['Rich', null, 12]);
  });
  it('rejects a file that isn\'t a workbook', () => {
    expect(() => readXlsx(strToU8('Student Name,Goals'))).toThrow(/isn't an Excel workbook/);
  });
  it('converts date numbers in both date systems', () => {
    expect(serialToDate(45000)).toBe('2023-03-15');
    expect(serialToDate(45000 - 1462, true)).toBe('2023-03-15');
  });
});

describe('reading students from the rows', () => {
  it('finds the columns by heading and gives each goal a type, target and target date', () => {
    const { students, warnings } = readStudentRows(readXlsx(workbook()));
    expect(warnings).toEqual([]);
    expect(students).toHaveLength(2);
    const [pat] = students;
    expect(pat).toMatchObject({ row: 2, name: 'Pat & Lee', iep: { iepDate: '2026-05-12', annualReviewDate: '2027-05-11', serviceMinutes: 120, servicePer: 'month' } });
    expect(pat.goals.map(g => [g.type, g.target, g.targetDate, g.name])).toEqual([
      ['LANGUAGE_EXPRESSION', 80, '2027-03-31', 'Use 3 plurals'],
      ['AAC', 80, '2027-03-31', 'Use AAC to greet peers'],
    ]);
  });

  it('works with CSV-style text cells, numbers students who share a name, and skips rows without a name', () => {
    const { students, warnings } = readStudentRows([
      ['Notes about this sheet'],
      ['Name', 'Eligibility', 'Annual IEP Date', 'Goal 1', 'Goal 2'],
      ['Sam', 'ASD', '3/9/2027', 'Use 2-word phrases in 4 of 5 opportunities', ''],
      ['Sam', 'ID', '', 'Answer wh- questions with 70% accuracy', 'Retell a story with 3 story elements'],
      ['', '', '', 'A goal without a student', ''],
    ]);
    expect(students.map(s => s.name)).toEqual(['Sam', 'Sam (2)']);
    expect(students[0].iep).toEqual({ annualReviewDate: '2027-03-09' });
    expect(students[1].goals.map(g => g.type)).toEqual(['LANGUAGE_COMPREHENSION', 'STORY_ELEMENTS']);
    expect(students[1].goals[0].target).toBe(70);
    expect(warnings).toEqual(['Row 5 was skipped: it has no student name.']);
  });

  it('reads "Annual Goals" as goals and keeps date headings that mention goals as dates', () => {
    const { students } = readStudentRows([
      ['Student Name', 'IEP Start Date', 'Goal Review Date', 'Annual Goals'],
      ['Sam', '9/1/2026', '8/31/2027', 'Use 2-word phrases in 4 of 5 opportunities | Answer wh- questions with 70% accuracy'],
    ]);
    expect(students[0].goals).toHaveLength(2);
    expect(students[0].iep).toMatchObject({ iepDate: '2026-09-01', annualReviewDate: '2027-08-31' });
  });

  it('takes the name from "Student Name", not a "Student ID" column before it', () => {
    const { students } = readStudentRows([
      ['Student ID', 'Student Name', 'Goals'],
      ['123', 'Sam Lee', 'Use 2-word phrases in 4 of 5 opportunities'],
    ]);
    expect(students.map(s => s.name)).toEqual(['Sam Lee']);
  });

  it('prefers a "Name" heading over a bare "Student" one, but not a later "Case Manager Name"', () => {
    expect(readStudentRows([['Student', 'Name', 'Goals'], ['7th', 'Sam Lee', 'Use words']]).students.map(s => s.name)).toEqual(['Sam Lee']);
    expect(readStudentRows([['Student', 'Case Manager Name', 'Goals'], ['Sam Lee', 'Ms. Ray', 'Use words']]).students.map(s => s.name)).toEqual(['Sam Lee']);
  });

  it('needs a name column', () => {
    expect(() => readStudentRows([['Goals'], ['Use words']])).toThrow(/Student Name/);
  });
});

describe('goal wording', () => {
  it('splits goals on "|" and lines, keeping labels other than "Goal N" as the area', () => {
    expect(splitGoals('Speech: Produce /s/ | Goal 2: Answer questions\nRetell')).toEqual([
      { area: 'Speech', text: 'Produce /s/' }, { text: 'Answer questions' }, { text: 'Retell' },
    ]);
  });

  it.each([
    ['eliminate final consonant deletion in 7/10 trials', 'PHONOLOGICAL_PROCESSES', 70],
    ['produce /r/ in words with 80% accuracy', 'ARTICULATION', 80],
    ['use present progressive verb tense (-ing) in 4 of 5 opportunities (identify verb with 80% accuracy)', 'LANGUAGE_EXPRESSION', 80],
    ['use a communication breakdown strategy (restating, volume, rate, articulation) in 4 of 5 opportunities', 'DISCRETE_TRIALS', 80],
    ['given unrestricted AAC access, use multimodal communication to initiate interactions during daily routines (play, feedings, diaper changes)', 'AAC', 80],
    ['use symbolic communication at least 5 times for at least 3 functions within a 15-minute period', 'COMMUNICATION_FUNCTIONS', 3],
    ['communicate to request, reject, socialize, or share info at least 4 times per 15-minute period', 'BEHAVIOR_FREQUENCY', 4],
    // Wording that names communicative functions is about which functions are used, even with a number of times.
    ['use a variety of communicative functions (requesting, commenting, protesting, greeting) at least 10 times per session', 'COMMUNICATION_FUNCTIONS', 4],
    ['use an AAC device to communicate for a variety of functions (request, protest, comment) 5 times per session', 'COMMUNICATION_FUNCTIONS', 3],
    ['communicate for 3 different purposes (requesting, commenting, protesting) during structured activities', 'COMMUNICATION_FUNCTIONS', 3],
    ['demonstrate 3 communicative intents (request, reject, comment) during play', 'COMMUNICATION_FUNCTIONS', 3],
    ['use 3 social functions during snack', 'COMMUNICATION_FUNCTIONS', 3],
    ['use 4  social\n functions during play (spacing as pasted)', 'COMMUNICATION_FUNCTIONS', 4],
    ['use 2 (spoken or signed) different functions at circle time', 'COMMUNICATION_FUNCTIONS', 2],
    ['clarify communicative intent with an introductory prompt across 3 out of 4 trials', 'DISCRETE_TRIALS', 75],
    ['ask a "who, what, where" question at least once in a 20-minute period', 'BEHAVIOR_FREQUENCY', 1],
    ['accept 5 bites of a new texture without gagging', 'FEEDING_SWALLOWING', 80],
    ['use easy onset to reduce stuttering in conversation with 90% fluent syllables', 'FLUENCY_SYLLABLE_STUTTER', 90],
    ['identify 10 literary elements in a novel', 'STORY_ELEMENTS', 80],
    ['engage in problem solving by naming one solution in 3 of 5 opportunities', 'DISCRETE_TRIALS', 60],
    ['speak in conversation with utterances understood by an unfamiliar listener in 70% of utterances', 'INTELLIGIBILITY', 70],
    ['increase speech intelligibility to 85% in structured sentences', 'INTELLIGIBILITY', 85],
    // A sound target worked on to improve intelligibility is still articulation.
    ['produce /k/ in words with 80% accuracy to improve intelligibility', 'ARTICULATION', 80],
    // Goal bank wording (bank-0295, bank-0310, bank-0817): how much of the speech is understood.
    ['maintain clear intelligibility while increasing their speech rate during peer presentations, with at least 80% of their utterances understood', 'INTELLIGIBILITY', 80],
    ['use pacing strategies to maintain an intelligible speaking rate during conversational speech, with at least 80% of their utterances understood', 'INTELLIGIBILITY', 80],
    ['given a communication breakdown, use clear slow speech to improve their intelligibility level so that the listener can understand their request with 80% accuracy', 'INTELLIGIBILITY', 80],
  ])('"%s" is %s with target %d', (text, type, target) => {
    const classified = classifyGoal(text).type;
    expect(classified).toBe(type);
    expect(goalTarget(classified, text)).toBe(target);
  });

  it('names a goal by what the student will do, without its conditions or criteria', () => {
    expect(goalName('By Oct 2026, given unrestricted AAC access, modeling, and 10s wait-time, use symbolic communication at least 3 times')).toBe('Use symbolic communication');
    expect(goalName('Given visual support, produce a complete sentence with articles in 4 of 5 opportunities')).toBe('Produce a complete sentence with articles');
    expect(goalName('By May 2027 SJ will: i. eliminate cluster reduction, ii. final consonant deletion')).toBe('Eliminate cluster reduction, final consonant deletion');
    expect(goalName('Communicate at least 10 times within a 30-minute period using a preferred modality for 3 functions').length).toBeLessThanOrEqual(61);
  });

  it('reads dates, service minutes and a goal\'s target month', () => {
    expect(parseDate('2027-3-9')).toBe('2027-03-09');
    expect(parseDate('12/1/26')).toBe('2026-12-01');
    expect(parseDate('13/1/2026')).toBeUndefined();
    expect(parseDate('soon')).toBeUndefined();
    expect(parseDate('Oct 29, 2025')).toBe('2025-10-29');
    expect(parseDate('September 3 2026')).toBe('2026-09-03');
    expect(parseDate('3 Sept 2026')).toBe('2026-09-03');
    expect(parseService('120 min/month Related + 240 min/year Feeding')).toEqual({ serviceMinutes: 120, servicePer: 'month' });
    expect(parseService('30 minutes per week')).toEqual({ serviceMinutes: 30, servicePer: 'week' });
    expect(parseService('Consult')).toEqual({});
    expect(goalTargetDate('… by Feb 2028.')).toBe('2028-02-29');
    expect(goalTargetDate('by June 2027')).toBe('2027-06-30');
  });
});

describe('importing into the student list', () => {
  const existing = [{
    id: 'a', name: 'Pat', userId: 'u', createdAt: '2026-01-01', iep: { reevaluationDate: '2028-01-01', serviceMinutes: 60, servicePer: 'week' },
    goals: [{ id: 'g', name: 'Old', type: 'AAC', smartGoal: 'Use AAC to greet peers.' }],
  }] as Student[];
  const { students } = readStudentRows([
    ['Student', 'IEP End Date', 'Goals'],
    ['pat', '2027-05-01', 'Use AAC to greet peers | Use 2 plurals in 4 of 5 opportunities'],
    ['Quinn', '2027-06-01', ''],
  ]);

  it('matches students by name and marks goals they already have', () => {
    const matched = matchExistingStudents(students, existing);
    expect(matched.map(s => s.existingId)).toEqual(['a', undefined]);
    expect(matched[0].goals.map(g => g.duplicate)).toEqual([true, false]);
  });

  it('updates existing students, adds new ones, and keeps IEP details the file leaves out', () => {
    const result = applyStudentImport(existing, matchExistingStudents(students, existing), 'u', new Date('2026-11-01T12:00:00Z'));
    expect(result).toMatchObject({ added: 1, updated: 1, goals: 1 });
    const pat = result.students.find(s => s.id === 'a')!;
    expect(pat.iep).toEqual({ reevaluationDate: '2028-01-01', serviceMinutes: 60, servicePer: 'week', annualReviewDate: '2027-05-01' });
    expect(pat.goals.map(g => [g.name, g.type, g.sessionTargetValue, g.targetDate])).toEqual([
      ['Old', 'AAC', undefined, undefined],
      ['Use 2 plurals', 'LANGUAGE_EXPRESSION', 80, '2027-05-01'],
    ]);
    const quinn = result.students.find(s => s.name === 'Quinn')!;
    expect(quinn).toMatchObject({ userId: 'u', goals: [], iep: { annualReviewDate: '2027-06-01' }, isArchived: false, createdAt: '2026-11-01T12:00:00.000Z' });
  });
});

describe('IEP at a Glance PDF', () => {
  /** A minimal PDF with one Helvetica text line per [x, y, text], page by page. */
  function pdf(pages: [number, number, string][][]): Uint8Array {
    const objects: string[] = [];
    const pageIds = pages.map((_, i) => 4 + i * 2);
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
    pages.forEach((lines, i) => {
      const escape = (t: string) => t.replace(/[\\()]/g, c => `\\${c}`);
      const stream = lines.map(([x, y, text]) => `BT /F1 11 Tf ${x} ${y} Td (${escape(text)}) Tj ET`).join('\n');
      objects[pageIds[i]] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`;
      objects[pageIds[i] + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    });
    let out = '%PDF-1.4\n';
    const offsets: number[] = [];
    for (let id = 1; id < objects.length; id++) { offsets[id] = out.length; out += `${id} 0 obj\n${objects[id]}\nendobj\n`; }
    const xref = out.length;
    out += `xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return strToU8(out);
  }

  const footer = (n: number): [number, number, string][] => [[230, 30, 'Copyright 2026 SLP Toolkit'], [480, 30, `Page ${n} of 3`]];
  const file = () => pdf([
    [
      [250, 740, 'IEP at a Glance'], [260, 710, 'Student Information:'],
      [72, 680, 'Name: Pat Lee'], [330, 680, 'Eligibility: ASD'],
      [72, 655, 'IEP Start Date: Oct 29, 2025'], [330, 655, 'IEP End Date: Oct 28, 2026'],
      [72, 620, 'Case Manager:'], [72, 600, 'Service time(s): 180 min/month - Related'], [72, 580, 'Goals:'],
      [80, 560, '1. Speech: Given minimal pairs, Pat will eliminate final consonant'], [95, 545, 'deletion in 7/10 trials by October 2026.'],
      [80, 525, '2. Language: a. Given a model, by October 2026 Pat will produce 3'],
      ...footer(1),
    ],
    [
      [95, 740, 'multiword utterances per session.'],
      [72, 700, 'This student has...'], [72, 680, 'Testing Accommodations: NO YES*'],
      ...footer(2),
    ],
    [
      [250, 740, 'IEP at a Glance'], [72, 680, 'Name: Quinn "Q" Moss'], [330, 680, 'Eligibility: ID'],
      [72, 655, 'IEP Start Date: 2 Mar 2026'], [330, 655, 'IEP End Date: 1 Mar 2027'], [72, 600, 'Service time(s): 900 min/year - Related'],
      [72, 580, 'Goals:'], [80, 560, '1. Communication Goal: By March 2027, Quinn will demonstrate an ability to'],
      [95, 545, 'communicate at least two times for at least two different functions within a'], [95, 530, '15-minute period.'],
      ...footer(3),
    ],
  ]);

  // pdf.js is slow to load the first time under full-suite load; the 5s default flaked there.
  it('reads each student\'s name, dates, service time and goals, across a page break', { timeout: 30000 }, async () => {
    const { readPdfLines } = await import('../pdf-text');
    const pages = await readPdfLines(file());
    expect(pages[0][2]).toBe('Name: Pat Lee Eligibility: ASD');
    const rows = iepGlanceRows(pages);
    expect(rows.slice(1)).toEqual([
      ['Pat Lee', 'Oct 29, 2025', 'Oct 28, 2026', '', '180 min/month - Related',
        'Speech: Given minimal pairs, Pat will eliminate final consonant deletion in 7/10 trials by October 2026. | Language: a. Given a model, by October 2026 Pat will produce 3 multiword utterances per session.'],
      ['Quinn "Q" Moss', '2 Mar 2026', '1 Mar 2027', '', '900 min/year - Related',
        'Communication Goal: By March 2027, Quinn will demonstrate an ability to communicate at least two times for at least two different functions within a 15-minute period.'],
    ]);
    const { students } = readStudentRows(rows);
    expect(students[0]).toMatchObject({ name: 'Pat Lee', iep: { iepDate: '2025-10-29', annualReviewDate: '2026-10-28', serviceMinutes: 180, servicePer: 'month' } });
    expect(students[0].goals.map(g => [g.type, g.target, g.targetDate])).toEqual([['PHONOLOGICAL_PROCESSES', 70, '2026-10-31'], ['BEHAVIOR_FREQUENCY', 3, '2026-10-31']]);
    expect(students[1].goals.map(g => [g.type, g.target, g.name])).toEqual([['COMMUNICATION_FUNCTIONS', 2, 'Communicate at least two times for at least two different…']]);
  });

  it('rejects a file that isn\'t a PDF', async () => {
    const { readPdfLines } = await import('../pdf-text');
    await expect(readPdfLines(strToU8('not a pdf'))).rejects.toThrow(/couldn't be read as a PDF/);
  });
});

describe('matching students and goals written differently', () => {
  const existing = [
    { id: 'j', name: 'Sam (SJ)', iep: { iepDate: '2025-10-29' }, goals: [{ smartGoal: 'Speech: SJ will eliminate cluster reduction, final consonant deletion and stopping over 80% (8/10 trials) by May 2027.' }] },
    { id: 'a1', name: 'Nora', iep: { iepDate: '2026-02-18' }, goals: [] },
    { id: 'a2', name: 'Nora (2)', iep: { iepDate: '2026-04-15' }, goals: [] },
  ] as unknown as Student[];
  const row = (name: string, iepDate: string, goals: string[] = []) => ({ row: 2, name, iep: { iepDate }, goals: goals.map(smartGoal => ({ name: 'G', smartGoal, type: 'DISCRETE_TRIALS' as const, target: 80 })) });

  it('matches a fuller name when the IEP started the same day', () => {
    const [sj, noraO, noraL, other] = matchExistingStudents([
      row('Sam (SJ) Pemberton', '2025-10-29'), row('Nora Okafor', '2026-02-18'), row('Nora Lindqvist', '2026-04-15'), row('Sam Brooks', '2026-01-01'),
    ], existing);
    expect([sj.existingId, noraO.existingId, noraL.existingId, other.existingId]).toEqual(['j', 'a1', 'a2', undefined]);
    expect(sj.existingName).toBe('Sam (SJ)');
  });

  it('marks a goal the student has in other words, but not a different goal', () => {
    const [sj] = matchExistingStudents([row('Sam (SJ) Pemberton', '2025-10-29', [
      'Speech: Given a full description of SJ\'s speech sound patterns, SJ will: i. eliminate their use of Cluster Reduction, ii. Final Consonant Deletion, iii. and Stopping to produce correct sounds over 80% (8/10 trials) by May 2027.',
      'Language: by May 2027 SJ will produce 3 multiword utterances per session.',
    ])], existing);
    expect(sj.goals.map(g => g.duplicate)).toEqual([true, false]);
    expect(goalSimilarity('use AAC to greet', 'answer wh- questions')).toBe(0);
  });

  it('reads targets written as 4/5 and numbers written as words', () => {
    expect(classifyGoal('engage in simple problem solving given visual cues in 4/5 opportunities').type).toBe('DISCRETE_TRIALS');
    expect(goalTarget('AAC', 'use a switch to request in 2/5 opportunities')).toBe(40);
    expect(goalTarget('COMMUNICATION_FUNCTIONS', 'communicate at least 5 times for at least four different functions')).toBe(4);
    expect(classifyGoal('ask a question at least one time in a 20-minute period').type).toBe('BEHAVIOR_FREQUENCY');
    expect(classifyGoal('activate a switch at least once during a structured task across 5 opportunities').type).toBe('AAC');
  });
});

describe('IEP dates from last year', () => {
  const NOW = new Date(2026, 10, 1, 12); // 1 November 2026
  const student = (iep: Record<string, string>) => ({ row: 2, name: 'Pat', iep, goals: [] });

  it('ends an IEP a year less a day after it starts', () => {
    expect(yearLessADay('2025-10-29')).toBe('2026-10-28');
    expect(yearLessADay('2026-01-01')).toBe('2026-12-31');
    expect(yearLessADay('2024-02-29')).toBe('2025-02-28');
    expect(yearLessADay('2027-03-01')).toBe('2028-02-29');
  });

  it('moves an IEP that has ended to the next one, and leaves current IEPs alone', () => {
    const [ended, current, endsToday, longAgo, noEnd] = moveIepToCurrentYear([
      student({ iepDate: '2025-10-29', annualReviewDate: '2026-10-28', reevaluationDate: '2027-05-01' }),
      student({ iepDate: '2026-03-10', annualReviewDate: '2027-03-09' }),
      student({ iepDate: '2025-11-02', annualReviewDate: '2026-11-01' }),
      student({ iepDate: '2024-01-30', annualReviewDate: '2025-01-29' }),
      student({ iepDate: '2025-06-01' }),
    ], NOW);
    expect(ended.iep).toEqual({ iepDate: '2026-10-29', annualReviewDate: '2027-10-28', reevaluationDate: '2027-05-01' });
    expect(ended.iepFromFile).toEqual({ iepDate: '2025-10-29', annualReviewDate: '2026-10-28', reevaluationDate: '2027-05-01' });
    expect(current.iepFromFile).toBeUndefined();
    expect(endsToday.iepFromFile).toBeUndefined();
    expect(longAgo.iep).toEqual({ iepDate: '2026-01-30', annualReviewDate: '2027-01-29' });
    expect(noEnd.iepFromFile).toBeUndefined();
  });

  it('gives a student with only a start date the annual review a year less a day later', () => {
    const { students } = readStudentRows([['Student', 'IEP Start Date'], ['Pat', '2026-04-17']]);
    expect(students[0].iep).toEqual({ iepDate: '2026-04-17', annualReviewDate: '2027-04-16' });
  });

  it('still matches a student imported before with the file\'s dates, or with the moved ones', () => {
    const [moved] = moveIepToCurrentYear([student({ iepDate: '2025-10-29', annualReviewDate: '2026-10-28' })], NOW);
    const before = [{ id: 'a', name: 'Pat', iep: { iepDate: '2025-10-29' }, goals: [] }] as unknown as Student[];
    const after = [{ id: 'b', name: 'Pat', iep: { iepDate: '2026-10-29' }, goals: [] }] as unknown as Student[];
    expect(matchExistingStudents([{ ...moved, name: 'Pat Lee' }], before)[0].existingId).toBe('a');
    expect(matchExistingStudents([{ ...moved, name: 'Pat Lee' }], after)[0].existingId).toBe('b');
  });
});

describe('IEP details when importing again (review fixes)', () => {
  const NOW = new Date(2026, 10, 1, 12);
  const saved = (iep: Record<string, string>) => [{ id: 'a', name: 'Pat', userId: 'u', createdAt: '2026-01-01', iep, goals: [] }] as unknown as Student[];

  it('keeps a saved annual review when the file only has a start date', () => {
    const existing = saved({ iepDate: '2026-04-17', annualReviewDate: '2027-05-20' });
    const rows = matchExistingStudents(readStudentRows([['Student', 'IEP Start Date'], ['Pat', '2026-04-17']]).students, existing);
    expect(rows[0].annualReviewDerived).toBe(true);
    const pat = applyStudentImport(existing, rows, 'u', NOW).students[0];
    expect(pat.iep).toEqual({ iepDate: '2026-04-17', annualReviewDate: '2027-05-20' });
    // A new student gets the worked-out one.
    expect(applyStudentImport([], rows.map(r => ({ ...r, existingId: undefined })), 'u', NOW).students[0].iep?.annualReviewDate).toBe('2027-04-16');
  });

  it('gives goals without their own date the annual review of the dates actually used', () => {
    const read = readStudentRows([['Student', 'IEP Start Date', 'IEP End Date', 'Goals'], ['Pat', '2025-10-29', '2026-10-28', 'Use AAC to greet peers | Use 2 plurals by June 2027']]).students;
    expect(read[0].goals.map(g => g.targetDate)).toEqual([undefined, '2027-06-30']);
    const moved = applyStudentImport([], moveIepToCurrentYear(read, NOW), 'u', NOW).students[0];
    expect(moved.goals.map(g => g.targetDate)).toEqual(['2027-10-28', '2027-06-30']);
    const asInFile = applyStudentImport([], read, 'u', NOW).students[0];
    expect(asInFile.goals.map(g => g.targetDate)).toEqual(['2026-10-28', '2027-06-30']);
  });

  it('keeps a newer IEP already saved instead of moving the file\'s dates over it', () => {
    const existing = saved({ iepDate: '2026-11-15', annualReviewDate: '2027-11-14' });
    const read = readStudentRows([['Student', 'IEP Start Date', 'IEP End Date', 'Goals'], ['Pat', '2025-10-29', '2026-10-28', 'Use AAC to greet peers']]).students;
    const [row] = matchExistingStudents(moveIepToCurrentYear(read, NOW), existing);
    expect(row.savedIep).toEqual({ iepDate: '2026-11-15', annualReviewDate: '2027-11-14' });
    const pat = applyStudentImport(existing, [row], 'u', NOW).students[0];
    expect(pat.iep).toEqual({ iepDate: '2026-11-15', annualReviewDate: '2027-11-14' });
    expect(pat.goals[0].targetDate).toBe('2027-11-14');
    // The same with the name written more fully in the file.
    const [fuller] = matchExistingStudents(moveIepToCurrentYear([{ ...read[0], name: 'Pat Lee' }], NOW), existing);
    expect([fuller.existingId, fuller.savedIep?.iepDate]).toEqual(['a', '2026-11-15']);
    // A student whose saved IEP is the file's (or older) gets the moved dates.
    const [older] = matchExistingStudents(moveIepToCurrentYear(read, NOW), saved({ iepDate: '2025-10-29', annualReviewDate: '2026-10-28' }));
    expect(older.savedIep).toBeUndefined();
    expect(importedIep(older, { iepDate: '2025-10-29', annualReviewDate: '2026-10-28' })).toEqual({ iepDate: '2026-10-29', annualReviewDate: '2027-10-28' });
  });

  it('puts re-imported service minutes into the services an IEP edited in the app already has', () => {
    const fromSheet = { iep: { serviceMinutes: 90, servicePer: 'week' as const } };
    const edited = { services: [{ type: 'aac' as const, minutes: 600, per: 'year' as const }, { type: 'related' as const, minutes: 60, per: 'week' as const }] };
    expect(serviceLines(importedIep(fromSheet, edited))).toEqual([
      { type: 'aac', minutes: 600, per: 'year' },
      { type: 'related', minutes: 90, per: 'week' },
    ]);
    // Without Related Service yet, it is added; without a services list, the single line is used as before.
    expect(serviceLines(importedIep(fromSheet, { services: [edited.services[0]] }))).toEqual([
      { type: 'related', minutes: 90, per: 'week' },
      { type: 'aac', minutes: 600, per: 'year' },
    ]);
    expect(serviceLines(importedIep(fromSheet, {}))).toEqual([{ type: 'related', minutes: 90, per: 'week' }]);
    // A sheet without minutes leaves the services alone.
    expect(importedIep({ iep: {} }, edited).services).toEqual(edited.services);
  });

});

describe('import target and frequency fixes', () => {
  it('takes the last percentage or ratio as the target, not the starting point', () => {
    expect(goalTarget('ARTICULATION', 'currently at 40%, will increase to 80% accuracy')).toBe(80);
    expect(goalTarget('DISCRETE_TRIALS', 'currently 2 of 5, will reach 4 of 5 opportunities')).toBe(80);
    expect(goalTarget('ARTICULATION', 'produce /r/ in words with 80% accuracy')).toBe(80);
  });
  it('classifies "3 times per day" and "3 times per week" as frequency goals', () => {
    expect(classifyGoal('initiate a greeting 3 times per day').type).toBe('BEHAVIOR_FREQUENCY');
    expect(goalTarget('BEHAVIOR_FREQUENCY', 'initiate a greeting 3 times per day')).toBe(3);
    expect(classifyGoal('use a break card 3 times per week').type).toBe('BEHAVIOR_FREQUENCY');
    expect(goalTarget('BEHAVIOR_FREQUENCY', 'use a break card 3 times per week')).toBe(3);
    expect(classifyGoal('ask for help at least 3 times per day').type).toBe('BEHAVIOR_FREQUENCY');
  });
  it('rejects impossible calendar dates', () => {
    expect(parseDate('02/30/2026')).toBeUndefined();
    expect(parseDate('2026-02-30')).toBeUndefined();
    expect(parseDate('Feb 30, 2026')).toBeUndefined();
    expect(parseDate('30 Feb 2026')).toBeUndefined();
    expect(parseDate('04/31/2026')).toBeUndefined();
    expect(parseDate('02/29/2024')).toBe('2024-02-29');
    expect(parseDate('02/29/2026')).toBeUndefined();
  });
  it('maps two-digit years 69-99 to 19xx and 00-68 to 20xx', () => {
    expect(parseDate('12/1/99')).toBe('1999-12-01');
    expect(parseDate('12/1/69')).toBe('1969-12-01');
    expect(parseDate('12/1/68')).toBe('2068-12-01');
    expect(parseDate('12/1/26')).toBe('2026-12-01');
  });
});
