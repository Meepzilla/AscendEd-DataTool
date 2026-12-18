// Opening a student's page without putting their id in the address.
//
// Addresses end up in browser history, bookmarks, sync and server logs. Student ids are random and name no one,
// but they still tie a visit to one student record, so pages that show one student are opened at a plain address
// and the student is handed over on the device instead:
// - the student profile reads the student from a student-linked preference (src/lib/student-linked-prefs.ts),
//   so a reload keeps the same student (while passcode protection is on, until the app locks);
// - Reports and the Progress Report use the report student they already remember;
// - Data Entry takes a one-off request kept in memory for the next visit to the page.
// Old links with an id in the address (bookmarks, history) still work: the pages read the id, then take it out.

import { readStudentLinkedPref, writeStudentLinkedPref } from './student-linked-prefs';
import { rememberGoalChoice, rememberReportStudent } from './report-filters';
import { KEY_PREFIX } from './storage-names';

export const STUDENT_PROFILE_PATH = '/student-profile/view';
const OPEN_STUDENT_KEY = `${KEY_PREFIX}open_student`;

const openStudentListeners = new Set<() => void>();

/** Remembers which student the profile page shows. */
export function openStudentProfile(studentId: string): void {
  writeStudentLinkedPref(OPEN_STUDENT_KEY, studentId);
  // A profile already on screen (a link to another student from the sidebar) changes student.
  openStudentListeners.forEach(listener => listener());
}

/** Calls `listener` whenever a student's profile is opened; returns the unsubscribe function. */
export function onOpenStudent(listener: () => void): () => void {
  openStudentListeners.add(listener);
  return () => { openStudentListeners.delete(listener); };
}

/** The student the profile page shows, if one was opened. */
export function openedStudentId(): string | undefined {
  return readStudentLinkedPref(OPEN_STUDENT_KEY) ?? undefined;
}

/** Props for a link to a student's profile: `<Link {...studentProfileLink(id)}>`. */
export function studentProfileLink(studentId: string): { href: string; onClick: () => void } {
  return { href: STUDENT_PROFILE_PATH, onClick: () => openStudentProfile(studentId) };
}

const reportStudentListeners = new Set<() => void>();

/** Makes `studentId` the report student, for Reports and the Progress Report. */
export function openStudentReport(studentId: string): void {
  rememberReportStudent(studentId);
  reportStudentListeners.forEach(listener => listener());
}

/** Calls `listener` whenever a student's report is opened (a report already on screen changes student). */
export function onOpenStudentReport(listener: () => void): () => void {
  reportStudentListeners.add(listener);
  return () => { reportStudentListeners.delete(listener); };
}

type ReportPath = '/analysis-report' | '/progress-report';

/**
 * Props for a link to Reports (or the Progress Report) for one student. With a goal, that goal is picked in Reports
 * (instead of whichever goal was picked there last).
 */
export function studentReportLink(
  studentId: string,
  pathOrOptions: ReportPath | { path?: ReportPath; goalId?: string } = '/analysis-report',
): { href: string; onClick: () => void } {
  const { path = '/analysis-report', goalId } = typeof pathOrOptions === 'string' ? { path: pathOrOptions } : pathOrOptions;
  return {
    href: path,
    onClick: () => {
      if (goalId) rememberGoalChoice(studentId, goalId);
      openStudentReport(studentId);
    },
  };
}

export interface DataEntryRequest { studentId: string; goalId?: string }
let dataEntryRequest: DataEntryRequest | null = null;

/** Props for a link that opens Data Entry with this student (and goal) in front. */
export function dataEntryLink(studentId: string, goalId?: string): { href: string; onClick: () => void } {
  return { href: '/data-entry', onClick: () => { dataEntryRequest = { studentId, goalId }; } };
}

/** The pending Data Entry request, which is then forgotten. */
export function takeDataEntryRequest(): DataEntryRequest | null {
  const request = dataEntryRequest;
  dataEntryRequest = null;
  return request;
}
