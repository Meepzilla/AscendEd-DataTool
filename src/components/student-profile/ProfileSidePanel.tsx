'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { compareSessionsOldestFirst, parseDateOnly } from '@/lib/helpers';
import { sessionServiceTotal } from '@/lib/student-overview';
import { goalMeasure, withoutRunningTimers } from '@/lib/goal-measures';
import { MISSED_REASON_SHORT } from '@/lib/attendance';
import { CORE_COMM_MODES, barrierLabel, cleanBarriers, studentModes } from '@/lib/communication-trials';
import type { Goal, SessionData, Student } from '@/lib/types';
import { cn } from '@/lib/utils';

// Beside the goals on the student profile: the latest sessions (held or missed, minutes, goals recorded and any
// access barriers), and the student's communication modes with their own names.

export const RECENT_SESSION_COUNT = 5;

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-xl border bg-card p-4 shadow-sm">
      <h2 className="mb-3 text-base font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

/**
 * The goals a session has data for. Data Entry saves every active goal, blank ones too, so a goal counts only when it
 * has a measure (read with the goal as it was recorded) or was marked recorded.
 */
export function goalsRecorded(session: SessionData): number {
  return (session.goals ?? []).filter(g => {
    if (!g.data) return false;
    const header = session.originalGoalHeaders?.find(h => h.id === g.goalId);
    const recordedAs = (header ?? { type: g.goalType }) as Goal;
    return goalMeasure(recordedAs, withoutRunningTimers(g.data)) !== null || g.data.recorded === true;
  }).length;
}

/** The latest sessions, newest first. Sessions on the same day and time keep their saved order (the last saved first). */
export function recentSessions(sessions: SessionData[], count = RECENT_SESSION_COUNT): SessionData[] {
  return [...sessions].reverse().sort(compareSessionsOldestFirst).reverse().slice(0, count);
}

export function RecentSessions({ sessions }: { sessions: SessionData[] }) {
  const recent = useMemo(() => recentSessions(sessions), [sessions]);
  return (
    <Panel title="Recent sessions">
      {recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sessions yet. Record one in Data Entry.</p>
      ) : (
        <ul className="divide-y">
          {recent.map(s => {
            const date = parseDateOnly(s.date);
            const validDate = !Number.isNaN(date.getTime());
            // The minutes counted toward service (an explicit split by service type, else the session's times).
            const minutes = sessionServiceTotal(s);
            const goals = goalsRecorded(s);
            const barriers = cleanBarriers(s.accessBarriers);
            return (
              <li key={s.sessionId} className="flex gap-3 py-2.5 first:pt-0 last:pb-0">
                <span className={cn('flex w-12 shrink-0 flex-col items-center justify-center rounded-lg py-1 leading-tight', s.missed ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'bg-accent text-primary')}>
                  <span className="text-lg font-bold tabular-nums">{validDate ? date.getDate() : '—'}</span>
                  <span className="text-[11px] font-semibold">{validDate ? date.toLocaleDateString(undefined, { month: 'short' }) : 'No date'}</span>
                </span>
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-foreground">
                    {s.missed ? `Missed · ${MISSED_REASON_SHORT[s.missed.reason] ?? MISSED_REASON_SHORT.other}` : `Held${minutes ? ` · ${minutes} min` : ''}`}
                  </p>
                  {!s.missed && <p className="text-muted-foreground">{goals === 0 ? 'No goals recorded' : `${goals} goal${goals === 1 ? '' : 's'} recorded`}</p>}
                  {barriers.length > 0 && <p className="text-muted-foreground">Access barriers: {barriers.map(barrierLabel).join(', ')}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {sessions.length > 0 && (
        <Link href="/manage-sessions" className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">All sessions</Link>
      )}
    </Panel>
  );
}

export function CommunicationModes({ student, onEdit }: { student: Student; onEdit: () => void }) {
  const modes = studentModes(student);
  const coreLabels = new Map<string, string>(CORE_COMM_MODES.map(m => [m.id, m.label]));
  const own = (m: { id: string; label: string; core: boolean }) => !m.core || coreLabels.get(m.id) !== m.label;
  return (
    <Panel title="Communication modes">
      <ul className="flex flex-wrap gap-1.5">
        {modes.map(m => (
          <li key={m.id} className={cn('rounded-md border px-2 py-0.5 text-sm', own(m) && 'border-primary font-semibold text-primary')}
            title={own(m) && m.core ? `${coreLabels.get(m.id)}` : undefined}>
            {m.label}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">Highlighted modes use this student&apos;s own names.</p>
      <button type="button" onClick={onEdit} className="mt-2 text-sm font-semibold text-primary hover:underline">Edit modes</button>
    </Panel>
  );
}
