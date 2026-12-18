'use client';

import React, { useMemo, useState } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDate, formatDateOnly, parseDateOnly } from '@/lib/helpers';
import { MISSED_REASON_SHORT } from '@/lib/attendance';
import { daysUntil, formatMinutes, readableIepDates, sessionServiceMinutes, studentOverview, type ServiceLineSummary } from '@/lib/student-overview';
import { schoolYearLabel } from '@/lib/school-year';
import type { ServicePer, ServiceType, SessionData, Student } from '@/lib/types';
import { cn } from '@/lib/utils';
import { DueBadge, IepDetailsDialog } from './IepDetails';

// The student profile's at-a-glance tiles: service minutes delivered against what the IEP requires, the next IEP
// deadline, where the student is in the IEP year, and attendance for the school year. IEP dates and required
// minutes are set with Edit IEP Details and saved with the student.

const periodWordOf = (per: ServicePer) => (per === 'year' ? 'school year' : per === 'month' ? 'month' : 'week');

function Tile({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn('rounded-xl border bg-card p-4 shadow-sm', className)}>
      <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Big({ value, unit }: { value: React.ReactNode; unit?: React.ReactNode }) {
  return (
    <p className="text-3xl font-extrabold leading-tight tracking-tight text-foreground tabular-nums">
      {value}{unit && <span className="ml-1 text-base font-medium tracking-normal text-muted-foreground">{unit}</span>}
    </p>
  );
}

function Bar({ parts, label }: { parts: { value: number; className: string }[]; label: string }) {
  return (
    <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={label}>
      {parts.map((p, i) => <span key={i} className={cn('h-full', p.className)} style={{ width: `${Math.max(0, Math.min(100, p.value))}%` }} />)}
    </div>
  );
}

const Sub = ({ children }: { children: React.ReactNode }) => <p className="mt-1 text-xs text-muted-foreground">{children}</p>;

export function LineRow({ line }: { line: ServiceLineSummary }) {
  const required = line.required ?? 0;
  const word = periodWordOf(line.per);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
        <span className="font-semibold">{line.label}</span>
        <span className="tabular-nums">{line.thisPeriod} of {required} min <span className="text-muted-foreground">this {word}</span></span>
      </div>
      <Bar label={`${line.label}: ${line.thisPeriod} of ${required} minutes this ${word}`}
        parts={[{ value: required > 0 ? (line.thisPeriod / required) * 100 : 0, className: line.thisPeriod >= required ? 'bg-green-600' : 'bg-primary' }]} />
      {required > 0 && (
        <Sub>
          {line.thisPeriod >= required ? 'Requirement met' : `${required - line.thisPeriod} min to go`}
          {line.per !== 'year' && <> · Last {word}: {line.lastPeriod} min{line.lastPeriod < required && <span className="text-amber-700 dark:text-amber-300"> ({required - line.lastPeriod} min short)</span>}</>}
        </Sub>
      )}
    </div>
  );
}

/** The service tile's title: "Service minutes this week", or plain "Service minutes" when the lines mix periods. */
export function serviceTileTitle(per: ServicePer, linePers: ServicePer[]): string {
  const pers = new Set(linePers.length ? linePers : [per]);
  return pers.size > 1 ? 'Service minutes' : `Service minutes this ${periodWordOf([...pers][0])}`;
}

/** The big number for a deadline: days to go, days overdue, or Today. */
export function deadlineFigure(days: number): { value: React.ReactNode; unit?: string } {
  if (days === 0) return { value: 'Today' };
  return days < 0
    ? { value: -days, unit: `day${days === -1 ? '' : 's'} overdue` }
    : { value: days, unit: `day${days === 1 ? '' : 's'}` };
}

export default function ProfileGlance({ student, sessions }: { student: Student; sessions: SessionData[] }) {
  const [editing, setEditing] = useState(false);
  const overview = useMemo(() => studentOverview(sessions, student.iep), [sessions, student.iep]);
  // IEP dates that can't be read (a bad import) are treated as not set, so no tile shows "NaN days" or "Invalid Date".
  const iep = readableIepDates(student.iep);
  const { service, attendance } = overview;
  const word = periodWordOf(service.per);
  // Per-type lines once the IEP splits minutes across types, or minutes of a second type were delivered.
  const lineTypes = new Set(overview.lines.map(l => l.type));
  const otherTypeDelivered = overview.lines.length === 1 && sessions.some(s =>
    Object.entries(sessionServiceMinutes(s)).some(([t, v]) => (v ?? 0) > 0 && !lineTypes.has(t as ServiceType)));
  const multiType = overview.lines.length > 1 || otherTypeDelivered;
  const untimed = service.untimed > 0 && (
    <Sub>{service.untimed} session{service.untimed === 1 ? '' : 's'} without start and end times or a service split {service.untimed === 1 ? 'isn\'t' : 'aren\'t'} counted.</Sub>
  );

  // The deadline that matters most: an overdue one first, else the soonest.
  const deadlines = [{ label: 'Annual review', date: iep.annualReviewDate }, { label: 'Re-evaluation', date: iep.reevaluationDate }]
    .flatMap(d => (d.date ? [{ label: d.label, date: d.date, days: daysUntil(d.date) }] : []))
    // A date that can't be read isn't a deadline (no "NaN days").
    .filter(d => Number.isFinite(d.days))
    .sort((a, b) => a.days - b.days);
  const next = deadlines[0];

  // How far through the IEP year (IEP date to annual review) today is.
  const yearProgress = (() => {
    if (!iep.iepDate || !iep.annualReviewDate) return null;
    const start = parseDateOnly(iep.iepDate).getTime();
    const end = parseDateOnly(iep.annualReviewDate).getTime();
    if (!(end > start)) return null;
    return Math.max(0, Math.min(1, (Date.now() - start) / (end - start)));
  })();

  const counted = attendance.held + attendance.missed;

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile title={multiType ? serviceTileTitle(service.per, overview.lines.map(l => l.per)) : `Service minutes this ${word}`}>
          {multiType ? (
            <div className="space-y-3">
              {overview.lines.map(line => <LineRow key={line.type} line={line} />)}
              <Sub>School year total: {formatMinutes(service.schoolYear)}</Sub>
            </div>
          ) : service.required ? (
            <>
              <Big value={service.thisPeriod} unit={`of ${service.required} min`} />
              <Bar label={`${service.thisPeriod} of ${service.required} minutes this ${word}`}
                parts={[{ value: (service.thisPeriod / service.required) * 100, className: service.thisPeriod >= service.required ? 'bg-green-600' : 'bg-primary' }]} />
              <Sub>
                {service.thisPeriod >= service.required ? 'Requirement met' : `${service.required - service.thisPeriod} min to go`}
                {service.per !== 'year' && <> · Last {word}: {service.lastPeriod} min{service.lastPeriod < service.required && <span className="text-amber-700 dark:text-amber-300"> ({service.required - service.lastPeriod} min short)</span>}</>}
              </Sub>
              {service.per !== 'year' && <Sub>School year: {formatMinutes(service.schoolYear)}</Sub>}
            </>
          ) : (
            <>
              <Big value={service.thisPeriod} unit="min" />
              <Sub>Add the required minutes with Edit IEP Details to track them.</Sub>
              {service.per !== 'year' && <Sub>School year: {formatMinutes(service.schoolYear)}</Sub>}
            </>
          )}
          {untimed}
        </Tile>

        <Tile title="Next IEP deadline">
          {next ? (
            <>
              <Big {...deadlineFigure(next.days)} />
              <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">{next.label} · {formatDateOnly(next.date)} <DueBadge date={next.date} /></p>
              {deadlines.slice(1).map(d => (
                <p key={d.label} className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {d.label}: {formatDateOnly(d.date)}{d.days <= 30 && <DueBadge date={d.date} />}
                </p>
              ))}
            </>
          ) : (
            <Sub>No annual review or re-evaluation date yet. Add them with Edit IEP Details.</Sub>
          )}
        </Tile>

        <Tile title="IEP year">
          {yearProgress !== null ? (
            <>
              <div className="relative mt-3 h-6" role="img" aria-label={`${Math.round(yearProgress * 100)}% of the way from the IEP date to the annual review`}>
                <span className="absolute inset-x-0 top-2.5 h-1 rounded-full bg-muted" />
                <span className="absolute left-0 top-2.5 h-1 rounded-full bg-primary" style={{ width: `${yearProgress * 100}%` }} />
                <span className="absolute left-0 top-1 h-3.5 w-3.5 -translate-x-1/2 rounded-full border-[3px] border-primary bg-card" />
                <span className="absolute left-full top-1 h-3.5 w-3.5 -translate-x-1/2 rounded-full border-[3px] border-primary bg-card" />
                <span className="absolute top-0 h-6 w-0.5 -translate-x-1/2 bg-foreground" style={{ left: `${yearProgress * 100}%` }} />
              </div>
              <div className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground">
                <span><span className="block font-semibold text-foreground">{formatDateOnly(iep.iepDate!)}</span>IEP date</span>
                <span className="text-right"><span className="block font-semibold text-foreground">{formatDateOnly(iep.annualReviewDate!)}</span>Annual review</span>
              </div>
            </>
          ) : (
            <>
              {iep.iepDate && <p className="text-sm">IEP date: <span className="font-semibold">{formatDateOnly(iep.iepDate)}</span></p>}
              <Sub>Add the IEP date and annual review date with Edit IEP Details to see the IEP year.</Sub>
            </>
          )}
        </Tile>

        <Tile title="Attendance this school year">
          {counted === 0 ? (
            <Sub>No sessions this school year yet.</Sub>
          ) : (
            <>
              {/* Provider absences and no-school days aren't the student's: left out, as on Reports' Student attendance. */}
              <Big value={overview.attendanceRate === null ? '—' : overview.attendanceRate} unit={overview.attendanceRate === null ? undefined : '%'} />
              <Bar label={`${attendance.held} sessions held, ${attendance.missed} missed`}
                parts={[{ value: (attendance.held / counted) * 100, className: 'bg-green-600' }, { value: (attendance.missed / counted) * 100, className: 'bg-amber-500' }]} />
              <Sub>
                {attendance.held} held · {attendance.missed} missed
                {attendance.byReason.length > 0 && ` (${attendance.byReason.map(r => `${MISSED_REASON_SHORT[r.reason] ?? MISSED_REASON_SHORT.other} ${r.count}`).join(', ')})`}
              </Sub>
            </>
          )}
          <Sub>Last session: {overview.lastSessionDate ? formatDate(overview.lastSessionDate) : '—'}</Sub>
        </Tile>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">School year: {schoolYearLabel()} (set in Settings).</p>
        <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
          <Pencil className="mr-2 h-4 w-4" aria-hidden />Edit IEP Details
        </Button>
      </div>
      {editing && <IepDetailsDialog key={student.id} student={student} onClose={() => setEditing(false)} />}
    </div>
  );
}
