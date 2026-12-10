import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers';

// Links to one student's pages carry no student id in the address: the student is handed over on the device.

let storage: ReturnType<typeof memoryStorage>;
let nav: typeof import('../student-nav');
let filters: typeof import('../report-filters');

beforeEach(async () => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', globalThis);
  vi.resetModules();
  nav = await import('../student-nav');
  filters = await import('../report-filters');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('student links', () => {
  it('have plain addresses with no student or goal id', () => {
    const links = [
      nav.studentProfileLink('student-1'),
      nav.studentReportLink('student-1'),
      nav.studentReportLink('student-1', '/progress-report'),
      nav.dataEntryLink('student-1', 'goal-9'),
    ];
    for (const link of links) {
      expect(link.href).toMatch(/^\/[a-z-/]+$/);
      expect(link.href).not.toContain('student-1');
      expect(link.href).not.toContain('goal-9');
    }
  });

  it('a profile link opens that student, and a profile on screen hears about it', () => {
    const heard = vi.fn();
    const stop = nav.onOpenStudent(heard);
    expect(nav.openedStudentId()).toBeUndefined();
    nav.studentProfileLink('student-1').onClick();
    expect(nav.openedStudentId()).toBe('student-1');
    nav.studentProfileLink('student-2').onClick();
    expect(nav.openedStudentId()).toBe('student-2');
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    nav.openStudentProfile('student-3');
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('a report link makes that student the report student', () => {
    const heard = vi.fn();
    nav.onOpenStudentReport(heard);
    nav.studentReportLink('student-2').onClick();
    expect(filters.defaultReportStudent(['student-1', 'student-2'])).toBe('student-2');
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('a Data Entry request is taken once', () => {
    expect(nav.takeDataEntryRequest()).toBeNull();
    nav.dataEntryLink('student-1', 'goal-9').onClick();
    expect(nav.takeDataEntryRequest()).toEqual({ studentId: 'student-1', goalId: 'goal-9' });
    expect(nav.takeDataEntryRequest()).toBeNull();
  });

  it('the open student stays out of plain storage while passcode protection is on', async () => {
    const store = await import('../secure-store');
    await store.enablePasscode('passcode1');
    nav.openStudentProfile('student-1');
    expect(nav.openedStudentId()).toBe('student-1');
    expect(storage.getItem('ascended_open_student')).toBeNull();
  });
});
