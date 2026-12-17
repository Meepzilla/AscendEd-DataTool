import type { Student } from './types';
import { byName } from './data-store';

// The students the profile's switcher moves between: the active students by name, as on the Students page sorted
// by name. An archived student is in the list only while their own profile is open, so it can be left the same way.

export function profileSwitchList(students: Student[], currentId: string | undefined): Student[] {
  return students.filter(s => !s.isArchived || s.id === currentId).sort(byName);
}

/** The students before and after `currentId` in `list`, wrapping round; null when there is no other student. */
export function neighbourStudents(list: Student[], currentId: string): { previous: Student | null; next: Student | null } {
  const i = list.findIndex(s => s.id === currentId);
  if (i === -1 || list.length < 2) return { previous: null, next: null };
  return { previous: list[(i - 1 + list.length) % list.length], next: list[(i + 1) % list.length] };
}
