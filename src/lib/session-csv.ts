import Papa from 'papaparse';
import type { ServiceType, SessionData, TrialStatus } from './types';
import { SERVICE_TYPE_LABELS, SERVICE_TYPES } from './types';
import { formatDateOnly } from './helpers';
import { MISSED_REASON_SHORT } from './attendance';
import { captureTypeOf } from './goal-constants';
import { sessionMinutes, sessionServiceMinutes } from './student-overview';
import { saveTextFile } from './save-file';
import { ACCESS_BARRIERS, CORE_COMM_MODES, barrierLabel, cleanBarriers, commTrials, type AccessBarrier } from './communication-trials';

// Session export as CSV, one row per goal in each session (one row for a session without goals). Goal data
// fields become "Goal Data: ..." columns; the import (import-data-modal) reads this same layout back.

// CSV formula injection (CWE-1236): a cell that starts with = + - @, a tab or a carriage return is run as a formula
// by Excel, Numbers and Sheets, so a note such as =HYPERLINK(...) could act when the export is opened. Those cells
// are written with a leading apostrophe, which spreadsheets show as text. A plain number (a GAS level of -1, say)
// isn't a formula and stays as it is.
export const CSV_FORMULA_START = /^(?:[=+@\t\r]|-(?!\d+(?:\.\d+)?$))/;
// The same starter hiding behind spaces or tabs is also a formula: spreadsheets strip leading
// whitespace before deciding, so " =HYPERLINK(...)" evaluates exactly like "=HYPERLINK(...)". One
// pattern covers both, because Papa Parse applies escapeFormulae as a single RegExp. The
// plain-number guard still applies to the starter once any whitespace is skipped, so a negative
// number such as " -5" stays a number.
export const CSV_FORMULA_ESCAPE = /^(?:[\t ]*(?:[=+@]|-(?!\d+(?:\.\d+)?$))|[=+@\t\r]|-(?!\d+(?:\.\d+)?$))/;

/** Undoes the export's formula escape when a CSV is imported, so a note exported and imported again is unchanged. */
export function unescapeCsvFormula(value: string): string {
  if (!value.startsWith("'")) return value;
  const rest = value.slice(1);
  return CSV_FORMULA_ESCAPE.test(rest) ? rest : value;
}

/**
 * Reads back the export's "Service Minutes by Type" cell ("Related Service: 20; AAC: 10") as a session's
 * per-type allocation, the inverse of the formatting in sessionRows below. Labels match SERVICE_TYPE_LABELS
 * case-insensitively; only positive entries are kept, and a cell with no parseable positive entry returns
 * undefined, so the imported session carries no allocation, as sessions exported before the column existed do.
 */
export function parseServiceMinutesByType(value: string | undefined): Partial<Record<ServiceType, number>> | undefined {
  if (!value) return undefined;
  const typeByLabel = new Map(SERVICE_TYPES.map(type => [SERVICE_TYPE_LABELS[type].toLowerCase(), type]));
  const allocation: Partial<Record<ServiceType, number>> = {};
  for (const entry of value.split(';')) {
    // Split on the colon rather than matching around it: a pattern there backtracks over long runs of spaces.
    const parts = entry.split(':');
    if (parts.length !== 2) continue;
    const label = parts[0].trim();
    const amount = parts[1].trim();
    if (!label || !/^\d+(?:\.\d+)?$/.test(amount)) continue;
    const type = typeByLabel.get(label.toLowerCase());
    const minutes = Number(amount);
    if (type && Number.isFinite(minutes) && minutes > 0) allocation[type] = minutes;
  }
  return Object.keys(allocation).length > 0 ? allocation : undefined;
}

/**
 * A session's access barriers as the export's "Access Barriers" cell ("Fatigue; Motor access"), in list order;
 * empty when none were noted. Labels come from the fixed list, never free text, so the de-identified export keeps it.
 */
export function formatAccessBarriers(value: unknown): string {
  return cleanBarriers(value).map(barrierLabel).join('; ');
}

/**
 * Reads back the "Access Barriers" cell as the session's barriers, the inverse of formatAccessBarriers. Labels
 * (or ids) match case-insensitively; anything else is dropped. Undefined when nothing matches.
 */
export function parseAccessBarriers(value: string | undefined): AccessBarrier[] | undefined {
  if (!value) return undefined;
  const byText = new Map<string, AccessBarrier>(ACCESS_BARRIERS.flatMap(b => [[b.label.toLowerCase(), b.id], [b.id, b.id]] as [string, AccessBarrier][]));
  const found = value.split(';').map(part => byText.get(part.trim().toLowerCase())).filter((id): id is AccessBarrier => !!id);
  const barriers = cleanBarriers(found);
  return barriers.length ? barriers : undefined;
}

function goalCaptureTypeForRow(session: SessionData, goalId: string, fallbackType: string, data?: Record<string, unknown>): string {
  const header = (session.originalGoalHeaders ?? []).find(h => h.id === goalId);
  if (header) return captureTypeOf(header);
  // A session without the goal list it was recorded with (an imported one) whose count was converted to trials
  // holds trials: its type is the method it was converted to, not the count goal's type.
  const converted = data?.countConverted;
  return converted === 'COMMUNICATION_OPPORTUNITIES' || converted === 'COMMUNICATION_TRIALS' ? converted : fallbackType;
}

function sessionRows(sessions: SessionData[]): Record<string, unknown>[] {
  return sessions.flatMap(session => {
    const allocation = sessionServiceMinutes(session);
    const base = {
      'Session ID': session.sessionId,
      'Student ID': session.studentId,
      'Student Name': session.studentName,
      'Date': formatDateOnly(session.date),
      'Start Time': session.time,
      'End Time': session.endTime || 'N/A',
      'Minutes': sessionMinutes(session),
      // Only a session with its own split: one without has its minutes worked out from its times, and writing
      // that out would make the import store it as a fixed split that no longer follows the times.
      'Service Minutes by Type': session.serviceMinutes ? SERVICE_TYPES
        .filter(type => allocation[type])
        .map(type => `${SERVICE_TYPE_LABELS[type]}: ${allocation[type]}`)
        .join('; ') : '',
      'Activity': session.activity,
      'Session Notes': session.notes,
      'Attendance': session.missed ? `Missed: ${MISSED_REASON_SHORT[session.missed.reason] ?? MISSED_REASON_SHORT.other}` : 'Held',
      'Access Barriers': formatAccessBarriers(session.accessBarriers),
    };
    if (!session.goals || session.goals.length === 0) return [{ ...base, 'Goal Name': session.missed ? 'N/A (Missed session)' : 'N/A (No goals recorded)' }];
    return session.goals.map(goalData => {
      const goalFields: Record<string, unknown> = {};
      Object.entries(goalData.data || {}).forEach(([key, value]) => {
        // Lists and objects (trials, incidents, ...) are stored as JSON.
        goalFields[`Goal Data: ${key.replace(/([A-Z])/g, ' $1').trim()}`] = value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
      });
      return {
        ...base,
        'Goal ID': goalData.goalId,
        'Goal Name': goalData.goalName,
        'Goal Type': goalData.goalType,
        'Data Capture Type': goalCaptureTypeForRow(session, goalData.goalId, goalData.goalType, goalData.data),
        ...customTypeColumn(session, goalData.goalId),
        ...goalFields,
      };
    });
  });
}

/**
 * A custom-type goal's type definition, as JSON: the import on another device needs it to read the goal's data
 * (without it the goal falls back to a generic counter). It holds only the type's labels and settings.
 */
function customTypeColumn(session: SessionData, goalId: string): Record<string, string> {
  const customType = (session.originalGoalHeaders ?? []).find(h => h.id === goalId)?.customType;
  return customType ? { 'Custom Goal Type': JSON.stringify(customType) } : {};
}

export interface SessionCsvOptions {
  /** IDs only: no student names, no notes, no free-text fields, and no student name in the file name. */
  deidentified?: boolean;
}

// Numbers, booleans, and arrays of those survive a de-identified export, plus the lists of fixed codes below
// (deidentifiedCodeList): every other string or object in goal data is free text (or could hold it), so it is
// dropped rather than guessed at.
function deidentifiedGoalValue(key: string, value: unknown, captureType: string): unknown {
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string' && deidentifiedCodes(key, captureType)?.includes(value)) return value;
  if (Array.isArray(value) && value.every(v => v === null || typeof v === 'number' || typeof v === 'boolean')) {
    return JSON.stringify(value);
  }
  return undefined;
}

// Goal data strings that are always one of a fixed set of codes (never typed), kept in a de-identified export.
const DEIDENTIFIED_CODES: Record<string, readonly string[]> = {
  listener: ['familiar', 'unfamiliar'],
  task: ['words', 'sentences', 'conversation'],
  countConverted: ['COMMUNICATION_OPPORTUNITIES', 'COMMUNICATION_TRIALS'],
};

// `unit` means a different thing per goal type: Intelligibility judges words or utterances; a language sample
// (built in, or a custom utterances goal) counts words or morphemes.
const INTELLIGIBILITY_UNITS: readonly string[] = ['words', 'utterances'];
const SAMPLE_UNITS: readonly string[] = ['words', 'morphemes'];

function deidentifiedCodes(key: string, captureType: string): readonly string[] | undefined {
  if (key === 'unit') return captureType === 'INTELLIGIBILITY' ? INTELLIGIBILITY_UNITS : SAMPLE_UNITS;
  return DEIDENTIFIED_CODES[key];
}

const TRIAL_STATUS_CODES: readonly unknown[] = ['correct', 'incorrect', 'approximate', 'untouched'] satisfies TrialStatus[];

// Lists of fixed codes kept in a de-identified export, with anything typed left out. Communication Trials rows keep
// their mode (a core mode id; a mode added for the student has a typed name, so it reads 'other'), support code and
// outcome. Item scores keep each item's result in list order, without the typed item names.
function deidentifiedCodeList(key: string, value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  // A trial grid (Discrete Trials, Sequenced Trials, Communication Opportunities, a custom type's trials): each
  // trial's outcome code, in order.
  if (value.length > 0 && value.every(v => TRIAL_STATUS_CODES.includes(v))) return JSON.stringify(value);
  if (key === 'trials') {
    const core = new Set<string>(CORE_COMM_MODES.map(m => m.id));
    return JSON.stringify(commTrials({ trials: value }).map(t => ({ mode: core.has(t.mode) ? t.mode : 'other', support: t.support, outcome: t.outcome })));
  }
  if (key === 'items' && value.every(v => v && typeof v === 'object' && ['correct', 'incorrect', ''].includes((v as { result?: unknown }).result as string))) {
    return JSON.stringify(value.map(v => (v as { result: string }).result));
  }
  return undefined;
}

/** One row per goal in each session, with IDs only: no names, notes, activity, or free-text goal data. */
export function deidentifiedSessionRows(sessions: SessionData[]): Record<string, unknown>[] {
  return sessions.flatMap(session => {
    const base = {
      'Session ID': session.sessionId,
      'Student ID': session.studentId,
      'Date': formatDateOnly(session.date),
      'Start Time': session.time,
      'End Time': session.endTime || 'N/A',
      'Minutes': sessionMinutes(session),
      'Attendance': session.missed ? `Missed: ${MISSED_REASON_SHORT[session.missed.reason] ?? MISSED_REASON_SHORT.other}` : 'Held',
      'Access Barriers': formatAccessBarriers(session.accessBarriers),
    };
    if (!session.goals || session.goals.length === 0) return [{ ...base, 'Goal ID': '' }];
    return session.goals.map(goalData => {
      const goalFields: Record<string, unknown> = {};
      const captureType = goalCaptureTypeForRow(session, goalData.goalId, goalData.goalType, goalData.data);
      Object.entries(goalData.data || {}).forEach(([key, value]) => {
        const kept = deidentifiedGoalValue(key, value, captureType) ?? deidentifiedCodeList(key, value);
        if (kept !== undefined) goalFields[`Goal Data: ${key.replace(/([A-Z])/g, ' $1').trim()}`] = kept;
      });
      return {
        ...base,
        'Goal ID': goalData.goalId,
        'Goal Type': goalData.goalType,
        'Data Capture Type': goalCaptureTypeForRow(session, goalData.goalId, goalData.goalType, goalData.data),
        ...goalFields,
      };
    });
  });
}

function localDateStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The CSV file name. De-identified exports never contain a student name. */
export function sessionsCsvFileName(studentName: string, options: SessionCsvOptions = {}, date = new Date()): string {
  if (options.deidentified) return `sessions_deidentified_${localDateStamp(date)}.csv`;
  // Identified name kept as-is (UTC date stamp); only the de-identified name is new.
  return `sessions_${studentName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_${date.toISOString().split('T')[0]}.csv`;
}

/** The CSV text and file name for a session export, without touching the DOM (so it is unit-testable). */
export function buildSessionsCsv(
  sessions: SessionData[],
  studentName: string,
  options: SessionCsvOptions = {},
  date = new Date(),
): { csv: string; fileName: string } {
  const rows = options.deidentified ? deidentifiedSessionRows(sessions) : sessionRows(sessions);
  // Every column any row has (goal types have different data fields), not just the first row's.
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
  return { csv: Papa.unparse(rows, { columns, escapeFormulae: CSV_FORMULA_ESCAPE }), fileName: sessionsCsvFileName(studentName, options, date) };
}

/** Saves the sessions as a CSV file (browser download on desktop, share sheet on touch/Android). */
export function downloadSessionsCsv(sessions: SessionData[], studentName: string, options: SessionCsvOptions = {}): Promise<boolean> {
  const { csv, fileName } = buildSessionsCsv(sessions, studentName, options);
  return saveTextFile(fileName, csv, 'text/csv;charset=utf-8;');
}
