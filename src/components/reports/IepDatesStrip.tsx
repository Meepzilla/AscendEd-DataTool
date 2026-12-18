'use client';

import React from 'react';
import Link from 'next/link';
import { CalendarClock } from 'lucide-react';
import type { Student } from '@/lib/types';
import { formatDateOnly } from '@/lib/helpers';
import { studentProfileLink } from '@/lib/student-nav';
import { readableIepDates } from '@/lib/student-overview';
import { DueBadge } from '@/components/student-profile/IepDetails';

// The report student's IEP dates (student profile → Overview → Edit IEP Details), so an approaching annual
// review or re-evaluation is in view while reading their progress. Due dates get the same badge as the
// dashboard's Due Soon: red when overdue, amber within 30 days.

export default function IepDatesStrip({ student }: { student: Pick<Student, 'id' | 'iep'> }) {
  const iep = readableIepDates(student.iep);
  const hasDates = !!(iep?.iepDate || iep?.annualReviewDate || iep?.reevaluationDate);

  return (
    <section aria-label="IEP dates" className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border px-3 py-2 text-sm">
      <span className="flex items-center gap-2 font-medium">
        <CalendarClock className="h-4 w-4 text-primary" aria-hidden />IEP dates
      </span>
      {!hasDates ? (
        <span className="text-muted-foreground">
          None yet.{' '}
          <Link {...studentProfileLink(student.id)} className="underline underline-offset-2 hover:text-foreground">Add them on the student&apos;s profile</Link>.
        </span>
      ) : (
        <>
          {iep?.iepDate && (
            <span><span className="text-muted-foreground">IEP meeting:</span> {formatDateOnly(iep.iepDate)}</span>
          )}
          {iep?.annualReviewDate && (
            <span className="flex items-center gap-2">
              <span><span className="text-muted-foreground">Annual review:</span> {formatDateOnly(iep.annualReviewDate)}</span>
              <DueBadge date={iep.annualReviewDate} />
            </span>
          )}
          {iep?.reevaluationDate && (
            <span className="flex items-center gap-2">
              <span><span className="text-muted-foreground">Re-evaluation:</span> {formatDateOnly(iep.reevaluationDate)}</span>
              <DueBadge date={iep.reevaluationDate} />
            </span>
          )}
        </>
      )}
    </section>
  );
}
