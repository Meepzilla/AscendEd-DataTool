import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { zipSync, strToU8 } from 'fflate';
import { parseDate, readStudentRows } from '../student-import';
import { readXlsx } from '../xlsx-read';
import { buildSessionsCsv, unescapeCsvFormula } from '../session-csv';
import { parseSessionCsvRows } from '../session-import';
import type { SessionData } from '../types';

describe('dates as Excel re-saves them', () => {
  it('reads d-Mon-yy and d-Mon-yyyy', () => {
    expect(parseDate('1-Aug-26')).toBe('2026-08-01');
    expect(parseDate('29-Oct-2025')).toBe('2025-10-29');
    expect(parseDate('29-October-2025')).toBe('2025-10-29');
    expect(parseDate('31-Feb-26')).toBeUndefined();
    expect(parseDate('1-Foo-26')).toBeUndefined();
  });

  it('a sessions CSV with an Excel-style date imports', () => {
    const rows = [{ 'Session ID': 's1', 'Student ID': 'st1', Date: '1-Aug-26', 'Start Time': '09:00' }];
    expect(parseSessionCsvRows(rows)[0].date).toBe('2026-08-01');
  });
});

describe('xlsx ISO date cells (t="d")', () => {
  it('reads them as the day, and imports them as IEP dates', () => {
    const files = {
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Student Name</t></is></c><c r="B1" t="inlineStr"><is><t>IEP Start Date</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Ava Smith</t></is></c><c r="B2" t="d"><v>2025-10-29T00:00:00Z</v></c></row></sheetData></worksheet>'),
    };
    const rows = readXlsx(zipSync(files));
    expect(rows[1][1]).toBe('2025-10-29');
    expect(readStudentRows(rows).students[0].iep?.iepDate).toBe('2025-10-29');
  });
});

describe('sessions CSV round trip of service minutes', () => {
  const base = { sessionId: 's9', studentId: 'st1', studentName: 'Ava', date: new Date(2026, 7, 1, 9).toISOString(), time: '09:00', endTime: '09:30', activity: '', notes: '', goals: [], originalGoalHeaders: [] };
  const roundTrip = (s: SessionData) => {
    const { csv } = buildSessionsCsv([s], 'Ava');
    const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true, transform: unescapeCsvFormula }).data;
    return parseSessionCsvRows(rows)[0];
  };

  it('a session without its own split comes back without one', () => {
    expect(roundTrip(base as unknown as SessionData).serviceMinutes).toBeUndefined();
  });

  it('a session with its own split keeps it', () => {
    expect(roundTrip({ ...base, serviceMinutes: { related: 20, aac: 10 } } as unknown as SessionData).serviceMinutes).toEqual({ related: 20, aac: 10 });
  });
});
