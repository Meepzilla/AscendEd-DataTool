'use client';

import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { neighbourStudents } from '@/lib/profile-students';
import { openStudentProfile } from '@/lib/student-nav';
import type { Student } from '@/lib/types';

// Moves the profile to another student without going back to the Students page: previous and next (by name,
// wrapping round) and a list of every active student. The profile changes in place (openStudentProfile).

export default function StudentSwitcher({ students, currentId }: { students: Student[]; currentId: string }) {
  if (students.length < 2) return null;
  const { previous, next } = neighbourStudents(students, currentId);
  return (
    <nav aria-label="Other students" className="ml-auto flex items-center gap-1.5">
      <Button variant="outline" size="icon" className="h-10 w-10 shrink-0" disabled={!previous}
        onClick={() => previous && openStudentProfile(previous.id)} aria-label={previous ? `Previous student: ${previous.name}` : 'Previous student'}>
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Button>
      <Select value={currentId} onValueChange={id => openStudentProfile(id)}>
        <SelectTrigger className="h-10 w-48 max-w-[50vw]" aria-label="Choose a student">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {students.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button variant="outline" size="icon" className="h-10 w-10 shrink-0" disabled={!next}
        onClick={() => next && openStudentProfile(next.id)} aria-label={next ? `Next student: ${next.name}` : 'Next student'}>
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Button>
    </nav>
  );
}
