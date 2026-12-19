'use client';

import React from 'react';
import Link from 'next/link';
import type { Student } from '@/lib/types';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDate } from '@/lib/helpers';
import { studentProfileLink } from '@/lib/student-nav';

interface StudentSelectionListProps {
  students: Student[];
}

/** The students as a compact list: one row each, the name opening the student's profile. */
const StudentSelectionList: React.FC<StudentSelectionListProps> = ({ students }) => {
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Student</TableHead>
            <TableHead className="text-right">Goals</TableHead>
            <TableHead className="hidden sm:table-cell">Joined</TableHead>
            <TableHead className="hidden md:table-cell">Last updated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {students.map(student => {
            const activeGoals = (student.goals ?? []).filter(g => !g.isArchived).length;
            return (
              <TableRow key={student.id} className="hover:bg-muted/50">
                <TableCell>
                  <Link
                    {...studentProfileLink(student.id)}
                    className="flex items-center gap-3 rounded-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Avatar className="h-9 w-9">
                      <AvatarFallback className="bg-primary/15 text-primary text-sm font-semibold">
                        {student.name.substring(0, 2).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <span>{student.name}</span>
                    {student.isArchived && <Badge variant="secondary">Archived</Badge>}
                  </Link>
                </TableCell>
                <TableCell className="text-right tabular-nums">{activeGoals}</TableCell>
                <TableCell className="hidden sm:table-cell text-muted-foreground">{formatDate(student.createdAt)}</TableCell>
                <TableCell className="hidden md:table-cell text-muted-foreground">{student.updatedAt ? formatDate(student.updatedAt) : '—'}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
};

export default StudentSelectionList;
