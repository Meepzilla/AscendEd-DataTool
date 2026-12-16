import type { CustomGoalType, Goal, GoalType, SessionData, SessionGoalData, Student } from './types';
import { CustomGoalTypeSchema } from './schemas';
import { generateUUID, isReservedKey, parseDateOnly } from './helpers';
import { byDateDesc, byName } from './data-store';
import { GOAL_TYPE_FIELDS } from './goal-constants';
import { knownGoalType } from './legacy-goal-types';
import { parseDate } from './student-import';
import { missedReasonFromCsv } from './attendance';
import { parseAccessBarriers, parseServiceMinutesByType } from './session-csv';
import { withoutInvalidGasLevel } from './gas';

// Adding sessions imported from a CSV file (Reports → Import) to the ones on this device.

/** A goal row read from a CSV file, optionally carrying its separate Data Capture Type. */
export type ImportedSessionGoal = SessionGoalData & { dataCaptureType?: GoalType; customType?: CustomGoalType };

/** A session read from a CSV file: the Session ID it had in the file, without a new one yet. */
export type ImportedSession = Omit<SessionData, 'sessionId' | 'goals'> & {
  goals: ImportedSessionGoal[];
  sourceSessionId?: string;
};

/**
 * A CSV cell as the value it was exported from: lists and objects were written as JSON, numbers and true/false as
 * text. Fields that are text in the goal type's starting values (a target sound, notes) stay text, so "5" or
 * "[1,2]" typed into them comes back unchanged.
 */
function cellValue(raw: string, goalType: string, key: string): unknown {
  const defaults = GOAL_TYPE_FIELDS[goalType as GoalType] as Record<string, unknown> | undefined;
  if (defaults && typeof defaults[key] === 'string') return raw;
  const text = raw.trim();
  if (text.startsWith('[') || text.startsWith('{')) {
    try { return JSON.parse(text); } catch { return raw; }
  }
  if (text === 'true' || text === 'false') return text === 'true';
  if (text === 'null') return null;
  return text !== '' && !Number.isNaN(Number(text)) ? Number(text) : raw;
}

/**
 * Groups parsed CSV rows (from Papa Parse with `header: true`) into ImportedSession records.
 * Supports both identified exports and de-identified exports (where Student Name and Goal Name are omitted),
 * and reads the optional "Data Capture Type" column so goals with a custom capture tool round-trip cleanly.
 */
/**
 * The most rows a sessions file may have. A school year of sessions for a full caseload is a few thousand rows;
 * the cap keeps a crafted file (10 MB holds about 200,000 short rows) from tying up the page.
 */
export const MAX_SESSION_IMPORT_ROWS = 50_000;

export function parseSessionCsvRows(rows: Record<string, any>[]): ImportedSession[] {
  if (rows.length === 0) {
    throw new Error('CSV file is empty or contains no data rows.');
  }

  if (rows.length > MAX_SESSION_IMPORT_ROWS) {
    throw new Error(`This file has more than ${MAX_SESSION_IMPORT_ROWS.toLocaleString('en-US')} rows, so it can't be imported. Split it into smaller files.`);
  }
  const sessionsMap = new Map<string, ImportedSession>();
  // Each session's goals already read (by Goal ID, else by name and type): checked in one step, not by searching
  // the session's goal list for every row (a file of many goal rows took seconds).
  const seenGoals = new Map<ImportedSession, Set<string>>();
  const reservedSessionIds = new Map<string, string>();

  for (const sourceRow of rows) {
    // An id that is a name every object already has (`__proto__`, `constructor`...) is read as no id: the
    // session gets a new id, and the student and goal are matched by name (see isReservedKey).
    const row: typeof sourceRow = { ...sourceRow };
    for (const column of ['Session ID', 'Student ID', 'Goal ID']) {
      if (typeof row[column] !== 'string' || !isReservedKey(row[column])) continue;
      if (column !== 'Session ID') { row[column] = ''; continue; }
      // One new id per reserved value, so the rows of that session stay one session.
      let replacement = reservedSessionIds.get(row[column]);
      if (!replacement) { replacement = `imported-${generateUUID()}`; reservedSessionIds.set(row[column], replacement); }
      row[column] = replacement;
    }
    const sessionId = row['Session ID'];
    if (!sessionId) {
      // No row content here: a row is one student's session data, including their name.
      console.warn('Skipping row with missing Session ID.');
      continue;
    }

    let sessionEntry = sessionsMap.get(sessionId);

    // If it's the first time seeing this session ID, create the base session object.
    if (!sessionEntry) {
      if (!row['Date'] || (!row['Student ID'] && !row['Student Name'])) {
        // No session ID in the message: it is shown in the toast below.
        throw new Error('A row is missing required fields (Date, and Student ID or Student Name).');
      }
      // The date is read as the written day (YYYY-MM-DD, M/D/YYYY, "Aug 1, 2026"...) and stored as YYYY-MM-DD; a
      // day that doesn't exist (11/31/2026) or text that isn't a date fails the import, not a broken session.
      const date = parseDate(row['Date']);
      if (!date) throw new Error(`A row has a date that isn't a real date ("${String(row['Date']).slice(0, 30)}"), so the file can't be imported.`);
      sessionEntry = {
        studentId: row['Student ID'] || '',
        studentName: row['Student Name'] || '',
        date,
        time: row['Start Time'] || '',
        endTime: row['End Time'] && row['End Time'] !== 'N/A' ? row['End Time'] : undefined,
        activity: row['Activity'] || '',
        notes: row['Session Notes'] || '',
        goals: [],
        originalGoalHeaders: [], // Not in the file; Edit Session uses the student's goals instead.
        sourceSessionId: sessionId,
      };
      // A missed session comes back missed, with its reason (the export's Attendance column).
      const missedReason = missedReasonFromCsv(row['Attendance']);
      if (missedReason) sessionEntry.missed = { reason: missedReason };
      // The export's by-type minutes come back as the session's split. The column repeats on
      // every goal row of the session; this first row's value is the one used.
      const serviceMinutes = parseServiceMinutesByType(row['Service Minutes by Type']);
      if (serviceMinutes) sessionEntry.serviceMinutes = serviceMinutes;
      // The session's access barriers (the export's Access Barriers column), like the minutes from the first row.
      const accessBarriers = parseAccessBarriers(row['Access Barriers']);
      if (accessBarriers) sessionEntry.accessBarriers = accessBarriers;
      sessionsMap.set(sessionId, sessionEntry);
    }

    // Process goal rows for both identified exports (Goal ID + Goal Name) and de-identified exports (Goal ID only).
    const hasGoalRow = Boolean(row['Goal ID'] || (row['Goal Name'] && row['Goal Type']));
    if (hasGoalRow) {
      // A goal type this app doesn't know would make a goal that can't be measured or charted.
      const goalType = knownGoalType(row['Goal Type']);
      if (!goalType) throw new Error(`A row has a goal type this app doesn't know ("${String(row['Goal Type']).slice(0, 40)}"), so the file can't be imported.`);

      const rawCaptureType = row['Data Capture Type'];
      let dataCaptureType: GoalType | undefined;
      if (rawCaptureType) {
        const parsedCaptureType = knownGoalType(rawCaptureType);
        if (!parsedCaptureType) {
          throw new Error(`A row has a data capture type this app doesn't know ("${String(rawCaptureType).slice(0, 40)}"), so the file can't be imported.`);
        }
        if (parsedCaptureType !== goalType) dataCaptureType = parsedCaptureType;
      }
      const effectiveCaptureType = dataCaptureType ?? goalType;

      const goalData: SessionGoalData['data'] = {};
      for (const key in row) {
        if (key.startsWith('Goal Data: ')) {
          const dataKeyRaw = key.replace('Goal Data: ', '');
          // Export spaced the key out before each capital ("Partial Physical", "total Syllables"), keeping
          // the first letter's case, so joining the words back gives the original key.
          const camelCaseKey = dataKeyRaw.replace(/\s+(.)/g, (_match: string, letter: string) => letter.toUpperCase()).trim();
          if (!camelCaseKey || camelCaseKey === '__proto__' || camelCaseKey === 'prototype' || camelCaseKey === 'constructor') continue;

          const rawValue = row[key];
          // Columns from other goal types are empty for this goal.
          if (rawValue === undefined || rawValue === null || rawValue === '') continue;
          goalData[camelCaseKey] = cellValue(String(rawValue), effectiveCaptureType, camelCaseKey);
        }
      }

      // A custom-type goal's definition (see customTypeColumn in session-csv), checked with the schema a backup
      // checks it with, so a definition imported here never makes a later backup fail to restore.
      let customType: CustomGoalType | undefined;
      if (goalType === 'CUSTOM' && row['Custom Goal Type']) {
        try {
          const parsed = CustomGoalTypeSchema.safeParse(JSON.parse(String(row['Custom Goal Type'])));
          if (parsed.success) customType = parsed.data;
        } catch { /* left out: the goal reads as a generic custom goal, as before */ }
      }
      const sessionGoal: ImportedSessionGoal = {
        goalId: row['Goal ID'] || '',
        goalName: row['Goal Name'] || '',
        goalType,
        ...(dataCaptureType ? { dataCaptureType } : {}),
        ...(customType ? { customType } : {}),
        // A GAS level outside -2 to +2 is left out: Data Entry only records the five levels.
        data: withoutInvalidGasLevel(goalData).data,
      };

      // Avoid duplicating goals if they appear in multiple rows for the same session.
      let seen = seenGoals.get(sessionEntry);
      if (!seen) { seen = new Set(); seenGoals.set(sessionEntry, seen); }
      const goalKey = sessionGoal.goalId ? `id\u0000${sessionGoal.goalId}` : `name\u0000${sessionGoal.goalName}\u0000${sessionGoal.goalType}`;
      if (!seen.has(goalKey)) {
        seen.add(goalKey);
        sessionEntry.goals.push(sessionGoal);
      }
    }
  }

  return Array.from(sessionsMap.values());
}

export interface ImportPlan {
  /** The students with any goals the import added (sorted); save them when addedGoalCount > 0. */
  students: Student[];
  /** All sessions with the new ones added (newest first); save them when newCount > 0. */
  sessions: SessionData[];
  newCount: number;
  duplicateCount: number;
  unmatchedCount: number;
  addedGoalCount: number;
}

/**
 * Ids differ between devices, so each session's student is found by id, then by name, and its goals by id, then
 * by name and type; a goal the student doesn't have is added to them (otherwise its data would be stored but
 * never shown). Sessions for students not on this device are skipped (unmatchedCount). A session keeps the
 * Session ID it had in the file, so a later backup merge recognizes it. It is skipped as already here
 * (duplicateCount) when that id is on this device, or when a session of the same student, day, start and end
 * time, activity and missed status with the same data is (sessions imported before ids were kept). Importing
 * a file twice adds nothing.
 */
export function planSessionImport(currentStudents: Student[], currentSessions: SessionData[], toImport: ImportedSession[], userId: string): ImportPlan {
  const contentKey = (s: { studentId?: string; date?: string; time?: string; endTime?: string; activity?: string; missed?: { reason: string } | null; notes?: string; goals?: SessionGoalData[] }) => {
    const day = parseDateOnly(s.date ?? ''); // a date-only CSV date is that local day, like the stored session's
    const goals = (s.goals || []).map(g => [g.goalId, g.data]).sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    // End time, activity and missed status are part of what makes a session distinct: two sessions on a day
    // with the same start, notes and goals but different ends, activities, or one held and one missed are not
    // the same session.
    return JSON.stringify([s.studentId, Number.isNaN(day.getTime()) ? s.date : day.toDateString(), s.time ?? '', s.endTime ?? '', s.activity ?? '', s.missed ? s.missed.reason : '', s.notes ?? '', goals]);
  };
  const nameKey = (name?: string) => (name || '').trim().toLowerCase();
  const students = currentStudents.map(st => ({ ...st, goals: [...(st.goals || [])] }));
  const findStudent = (s: ImportedSession) => {
    const key = nameKey(s.studentName);
    return students.find(st => st.id === s.studentId) ?? (key ? students.find(st => nameKey(st.name) === key) : undefined);
  };
  const ids = new Set(currentSessions.map(s => s.sessionId));
  const contents = new Set(currentSessions.map(contentKey));
  const newSessions: SessionData[] = [];
  let duplicateCount = 0;
  let unmatchedCount = 0;
  let addedGoalCount = 0;
  // Goals a session needs that its student doesn't have. They are added only with a session that is imported, so
  // a skipped duplicate never brings back a goal (e.g. one deleted after the first import).
  const pendingGoals = new Map<string, Goal>();
  // A goal the file gives an id to is told apart by that id: two goals of one student with the same name and type
  // are different goals even when each shows up in a different session, so pending goals are keyed by it.
  const pendingKey = (studentId: string, g: ImportedSessionGoal) => g.goalId
    ? `${studentId}\u0000id\u0000${g.goalId}`
    : `${studentId}\u0000${nameKey(g.goalName)}\u0000${g.goalType}\u0000${g.dataCaptureType ?? g.goalType}`;
  // Each student's Goal IDs in the file. Matching by name must not pick a goal that is another of these (one on
  // the device with that id, or one this import added for it): that goal belongs to the other file goal.
  const fileGoalIds = new Map<Student, Set<string>>();
  for (const s of toImport) {
    const student = findStudent(s);
    if (!student) continue;
    const set = fileGoalIds.get(student) ?? new Set<string>();
    for (const g of s.goals || []) if (g.goalId) set.add(g.goalId);
    fileGoalIds.set(student, set);
  }
  // The file Goal ID a goal (existing on this device or added by this import) has been claimed for, plus each
  // student's fileGoalId -> resolved goal across the whole import (including skipped duplicate sessions), so two
  // different file Goal IDs with the same name never claim the same device goal in different sessions.
  const claimedBy = new Map<Goal, string>();
  const resolvedByFileId = new Map<Student, Map<string, Goal>>();
  // Lookups into each student's goals (and the goals this import adds for them), kept up to date as goals are
  // added, so a file with many goals isn't slowed by searching the whole list for each one.
  interface GoalIndex { all: Set<Goal>; ids: Set<string>; byId: Map<string, Goal[]>; byName: Map<string, Goal[]> }
  const indexes = new Map<Student, GoalIndex>();
  const nameTypeKey = (name: string, type: string) => `${nameKey(name)}\u0000${type}`;
  const indexOf = (student: Student): GoalIndex => {
    let index = indexes.get(student);
    if (!index) {
      index = { all: new Set(), ids: new Set(), byId: new Map(), byName: new Map() };
      for (const g of student.goals) addToIndex(index, g);
      indexes.set(student, index);
    }
    return index;
  };
  const push = (map: Map<string, Goal[]>, key: string, goal: Goal) => {
    const list = map.get(key);
    if (list) list.push(goal); else map.set(key, [goal]);
  };
  function addToIndex(index: GoalIndex, goal: Goal) {
    index.all.add(goal);
    index.ids.add(goal.id);
    push(index.byId, goal.id, goal);
    push(index.byName, nameTypeKey(goal.name, goal.type), goal);
  }
  for (const { sourceSessionId, ...s } of toImport) {
    const student = findStudent(s as ImportedSession);
    if (!student) { unmatchedCount++; continue; }
    const needed: Goal[] = [];
    // The goal as the session recorded it, with the row's Data Capture Type: a session saved in Data Entry keeps
    // these (originalGoalHeaders), and the CSV export reads each goal's capture type from them. Without them an
    // imported session exported again lost a capture type that differs from the goal type.
    const headers: Goal[] = [];
    // Each goal on the device (or waiting to be added) is matched at most once per session: two goals with the
    // same name in one session are different goals, and filing both under the first would mix their data.
    // Matches by id (or previously resolved file Goal ID) are made first, so a goal isn't taken by an earlier goal's name.
    const sessionGoals = s.goals || [];
    const used = new Set<Goal>();
    let resolved = resolvedByFileId.get(student);
    if (!resolved) { resolved = new Map<string, Goal>(); resolvedByFileId.set(student, resolved); }
    const goalIndex = indexOf(student);
    const byId = sessionGoals.map(g => {
      if (!g.goalId) return undefined;
      const prev = resolved.get(g.goalId);
      const match = (prev && !used.has(prev) ? prev : undefined)
        ?? (goalIndex.byId.get(g.goalId) ?? []).find(sg => goalIndex.all.has(sg) && !used.has(sg));
      if (match) used.add(match);
      return match;
    });
    const fileIds = fileGoalIds.get(student) ?? new Set<string>();
    const isOtherFileGoal = (sg: Goal, goalId: string) => {
      const claimed = claimedBy.get(sg);
      if (goalId && claimed && claimed !== goalId) return true;
      const fileId = claimed ?? sg.id;
      return !!goalId && fileId !== goalId && fileIds.has(fileId);
    };
    const goals: SessionGoalData[] = sessionGoals.map((g, index) => {
      const { dataCaptureType, customType, ...goalFields } = g;
      const gNameKey = nameKey(goalFields.goalName);
      let goal = byId[index]
        ?? (gNameKey ? (goalIndex.byName.get(nameTypeKey(goalFields.goalName, goalFields.goalType)) ?? []).find(sg => goalIndex.all.has(sg) && !used.has(sg)
          && !isOtherFileGoal(sg, goalFields.goalId)) : undefined);
      if (!goal) {
        const baseKey = pendingKey(student.id, g);
        // A pending goal this session already uses: the file's goal id tells this one apart.
        const pending = pendingGoals.get(baseKey);
        const key = pending && used.has(pending) ? `${baseKey}\u0000${goalFields.goalId}` : baseKey;
        goal = pendingGoals.get(key);
        if (!goal || used.has(goal)) {
          const fallbackName = (goalFields.goalName || '').trim() || goalFields.goalType;
          // Ids of the student's goals and of the goals this import is adding for them.
          const idTaken = (id: string) => goalIndex.ids.has(id);
          goal = {
            id: goalFields.goalId && !idTaken(goalFields.goalId) ? goalFields.goalId : generateUUID(),
            name: fallbackName,
            type: goalFields.goalType,
            ...(dataCaptureType && dataCaptureType !== goalFields.goalType ? { dataCaptureType } : {}),
            ...(customType ? { customType } : {}),
            smartGoal: '',
          };
          pendingGoals.set(key, goal);
          goalIndex.ids.add(goal.id);
        }
      }
      if (!goalIndex.all.has(goal)) needed.push(goal);
      if (goalFields.goalId) {
        if (!resolved.has(goalFields.goalId)) resolved.set(goalFields.goalId, goal);
        if (!claimedBy.has(goal)) claimedBy.set(goal, goalFields.goalId);
      }
      used.add(goal);
      headers.push(dataCaptureType && dataCaptureType !== goal.dataCaptureType ? { ...goal, dataCaptureType } : { ...goal });
      return { ...goalFields, goalId: goal.id, goalName: goal.name };
    });
    const session = { ...s, studentId: student.id, studentName: student.name, goals, ...(headers.length ? { originalGoalHeaders: headers } : {}) };
    if ((sourceSessionId && ids.has(sourceSessionId)) || contents.has(contentKey(session))) { duplicateCount++; continue; }
    for (const goal of needed) {
      if (goalIndex.all.has(goal)) continue;
      student.goals.push(goal);
      addToIndex(goalIndex, goal);
      addedGoalCount++;
    }
    const sessionId = sourceSessionId && !ids.has(sourceSessionId) ? sourceSessionId : generateUUID();
    ids.add(sessionId);
    contents.add(contentKey(session));
    newSessions.push({ ...session, sessionId, userId });
  }
  return {
    students: students.sort(byName),
    sessions: [...currentSessions, ...newSessions].sort(byDateDesc),
    newCount: newSessions.length, duplicateCount, unmatchedCount, addedGoalCount,
  };
}
