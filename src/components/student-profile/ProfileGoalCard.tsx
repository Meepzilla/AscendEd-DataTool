'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Archive, ArchiveRestore, BarChart2, CheckSquare, ChevronDown, Copy, Edit, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { fillNameBlanks } from '@/lib/goal-blanks';
import { formatGasLevel, isGasGoal } from '@/lib/gas';
import { getGoalTypeDef } from '@/lib/goal-types';
import { formatDate, formatGoalTarget, goalStatement, goalTypeLabel } from '@/lib/helpers';
import { dataEntryLink, studentReportLink } from '@/lib/student-nav';
import type { ProfileGoalSummary } from '@/lib/profile-goal-summary';
import type { Goal, Student } from '@/lib/types';
import { cn } from '@/lib/utils';

// One goal on the student profile: its name, type and target, the goal text (two lines until opened), the latest
// value with the recent trend against the target, and how close it is to mastery. Enter Data and View in Reports are
// buttons; editing, duplicating, archiving and removing are in More.

/** A measure as Reports writes it ("80%", "3 out of 5", "+1" for an attainment level). */
export function profileValueText(goal: Goal, value: number): string {
  return isGasGoal(goal) ? formatGasLevel(value) : getGoalTypeDef(goal).formatValue(goal, value);
}

/** The latest sessions' values as a small line, with the target as a dashed line. Values go oldest first. */
export function Sparkline({ values, target, met, label }: { values: number[]; target?: number; met: boolean; label: string }) {
  const w = 160, h = 48, pad = 5;
  if (values.length === 0) return null;
  const all = target === undefined ? values : [...values, target];
  const hi = Math.max(...all), lo = Math.min(0, ...all);
  const span = hi - lo || 1;
  const x = (i: number) => pad + (values.length === 1 ? (w - 2 * pad) / 2 : (i * (w - 2 * pad)) / (values.length - 1));
  const y = (v: number) => h - pad - ((v - lo) / span) * (h - 2 * pad);
  const tone = met ? 'text-green-600 dark:text-green-500' : 'text-primary';
  // The line stretches to the card's width; the endpoint dot is drawn over it as a separate element so it stays round.
  return (
    <div className={cn('relative h-12 w-full', tone)} role="img" aria-label={label}>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-full w-full" aria-hidden>
        {target !== undefined && (
          <line x1={0} x2={w} y1={y(target)} y2={y(target)} className="stroke-muted-foreground" strokeDasharray="3 3" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        )}
        {values.length > 1 && (
          <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      <span className="absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-current"
        style={{ left: `${(x(values.length - 1) / w) * 100}%`, top: `${(y(values[values.length - 1]) / h) * 100}%` }} />
    </div>
  );
}

interface Props {
  goal: Goal;
  student: Student;
  summary: ProfileGoalSummary;
  onEdit: () => void;
  onDuplicate: () => void;
  onToggleArchive: () => void;
  onRemove: () => void;
}

export default function ProfileGoalCard({ goal, student, summary, onEdit, onDuplicate, onToggleArchive, onRemove }: Props) {
  const [open, setOpen] = useState(false);
  const textId = useId();
  const name = fillNameBlanks(goal);
  const statement = goalStatement(goal, student.name, student.iep);
  // The toggle only shows when the clamped text is actually cut off (rechecked as the card resizes).
  const textRef = useRef<HTMLParagraphElement>(null);
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const el = textRef.current;
    if (!el || open) return;
    const check = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, statement]);
  const show = (v: number) => profileValueText(goal, v);
  const latestText = summary.latest === null ? (summary.latestUnscored ? 'No response' : '—') : show(summary.latest);
  return (
    <li className={cn('rounded-xl border bg-card p-4 shadow-sm transition-shadow hover:shadow-md', goal.isArchived && 'bg-muted/50 opacity-70')}>
      <div className="grid gap-x-5 gap-y-3 sm:grid-cols-[minmax(0,1fr)_13rem]">
        <div className="min-w-0">
          <h3 className="flex items-start gap-2 text-lg font-semibold leading-snug text-foreground">
            {goal.type === 'CUSTOM' && goal.customType?.color && (
              <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: goal.customType.color }} aria-hidden />
            )}
            <span className="min-w-0">{name}</span>
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">{goalTypeLabel(goal)}</Badge>
            {goal.sessionTargetValue !== undefined && (
              <Badge variant="outline">Target: {formatGoalTarget(goal, goal.sessionTargetValue, goal.targetDirection, goal.sessionTargetUses)}</Badge>
            )}
            {goal.isArchived ? (
              <Badge variant="outline" className="border-orange-500 text-orange-700 dark:text-orange-500">Archived</Badge>
            ) : summary.mastered ? (
              <Badge className="border-transparent bg-green-600/15 text-green-800 hover:bg-green-600/15 dark:text-green-400">Mastered</Badge>
            ) : summary.latestMet ? (
              <Badge className="border-transparent bg-green-600/15 text-green-800 hover:bg-green-600/15 dark:text-green-400">At target</Badge>
            ) : null}
          </div>
          {statement && (
            <>
              <p ref={textRef} id={textId} className={cn('mt-2 text-sm leading-relaxed text-muted-foreground', !open && 'line-clamp-2')}>{statement}</p>
              {(clipped || open) && (
              <button type="button" className="mt-1 text-sm font-semibold text-primary hover:underline" aria-expanded={open} aria-controls={textId}
                onClick={() => setOpen(o => !o)}>
                {open ? 'Show less' : 'Show full goal'}
              </button>
              )}
            </>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-3 sm:flex-col sm:items-stretch sm:gap-1">
          <p className="shrink-0">
            <span className="text-2xl font-extrabold tracking-tight text-foreground tabular-nums">{latestText}</span>
            <span className="ml-1.5 text-xs text-muted-foreground">latest</span>
          </p>
          <div className="min-w-0 flex-1 sm:flex-none">
            <Sparkline values={summary.trend} target={summary.target} met={!!summary.latestMet}
              label={summary.trend.length ? `Last ${summary.trend.length} session${summary.trend.length === 1 ? '' : 's'}: ${summary.trend.map(show).join(', ')}` : 'No data yet'} />
          </div>
          <p className="hidden text-xs text-muted-foreground sm:block">{summary.masteryText}</p>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground sm:hidden">{summary.masteryText}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
        {/* Data Entry and Reports leave out archived students and goals: a link there would open someone or something else. */}
        {!goal.isArchived && !student.isArchived && (
          <Button asChild size="sm">
            <Link {...dataEntryLink(student.id, goal.id)} aria-label={`Enter data for ${name}`}>
              <CheckSquare className="mr-2 h-4 w-4" aria-hidden />Enter Data
            </Link>
          </Button>
        )}
        {summary.sessions > 0 && !goal.isArchived && !student.isArchived && (
          <Button asChild size="sm" variant="outline">
            <Link {...studentReportLink(student.id, { goalId: goal.id })} aria-label={`View ${name} in Reports`}>
              <BarChart2 className="mr-2 h-4 w-4" aria-hidden />View in Reports
            </Link>
          </Button>
        )}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" aria-label={`More actions for goal ${name}`}>
              More <ChevronDown className="ml-1 h-4 w-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuItem onSelect={onEdit}><Edit className="mr-2 h-4 w-4" aria-hidden />Edit Goal</DropdownMenuItem>
            <DropdownMenuItem onSelect={onDuplicate}><Copy className="mr-2 h-4 w-4" aria-hidden />Duplicate</DropdownMenuItem>
            <DropdownMenuItem onSelect={onToggleArchive}>
              {goal.isArchived
                ? <><ArchiveRestore className="mr-2 h-4 w-4" aria-hidden />Unarchive</>
                : <><Archive className="mr-2 h-4 w-4" aria-hidden />Archive</>}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onRemove} className="text-destructive focus:text-destructive">
              <Trash2 className="mr-2 h-4 w-4" aria-hidden />Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="w-full text-xs text-muted-foreground sm:ml-auto sm:w-auto">
          {summary.sessions === 0 ? 'No sessions recorded' : `${summary.sessions} session${summary.sessions === 1 ? '' : 's'} recorded · last ${formatDate(summary.latestDate!)}`}
        </span>
      </div>
    </li>
  );
}
