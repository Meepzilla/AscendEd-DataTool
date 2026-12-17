'use client';

import React, { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { LineChart, Line, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { cn } from '@/lib/utils';
import type { Goal } from '@/lib/types';
import { useStudentData } from '@/hooks/use-student-data';
import { formatDate } from '@/lib/helpers';
import { goalMeasureInfo } from '@/lib/goal-measures';
import { RANKED_SUPPORT, SUPPORT_CODES, barrierLabel, outcomeGroup, studentModes, type AccessBarrier } from '@/lib/communication-trials';
import {
  CONTEXT_FIELDS, barrierSummary, durationRows, fadingDirection, frequencyRows, generalization, isCountCriterion, promptFading, trialTable,
} from '@/lib/comm-views';
import type { RecordedGoalSession } from '@/lib/report-chart-views';

// Reports views for a Communication Trials goal (Trial-by-trial, Frequency, Prompt fading, Generalization) and the
// Duration view for a Communication Duration goal. Worked out in comm-views.ts; nothing here scores a declined or
// inaccessible opportunity. Access barriers are shown beside each session as context and never enter a measure.

const VIEWS = [
  { id: 'trials', label: 'Trial-by-trial' },
  { id: 'frequency', label: 'Frequency' },
  { id: 'fading', label: 'Prompt fading' },
  { id: 'generalization', label: 'Generalization' },
] as const;
type ViewId = typeof VIEWS[number]['id'];

const dateText = (iso: string) => formatDate(new Date(iso));
const TABLE_SESSIONS = 12;

function Region({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="relative overflow-x-auto rounded-md border" tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  );
}

const th = 'px-2 py-1 text-left font-medium text-muted-foreground';
const td = 'px-2 py-1 align-top';

/** A session's access barriers in a table cell; a dash when none were noted. */
function BarriersCell({ barriers }: { barriers: AccessBarrier[] }) {
  return (
    <td className={cn(td, 'text-muted-foreground')}>
      {barriers.length ? <span className="text-amber-700 dark:text-amber-400">{barriers.map(barrierLabel).join(', ')}</span> : '—'}
    </td>
  );
}

/** How often access barriers were noted over the sessions shown, as context for the data. Nothing when none were. */
export function AccessBarrierSummary({ recorded }: { recorded: RecordedGoalSession[] }) {
  const s = barrierSummary(recorded);
  if (!s.withBarriers) return null;
  return (
    <p className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" data-testid="access-barrier-summary">
      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
      <span>
        Access barriers noted in {s.withBarriers} of {s.sessions} {s.sessions === 1 ? 'session' : 'sessions'}:{' '}
        {s.byBarrier.map(b => `${barrierLabel(b.id)} (${b.count})`).join(', ')}. Shown as context; they never change a score.
      </span>
    </p>
  );
}

export function CommTrialsViews({ goal, recorded }: { goal: Goal; recorded: RecordedGoalSession[] }) {
  const [view, setView] = useState<ViewId>('trials');
  const { students } = useStudentData();
  const studentId = recorded[0]?.session.studentId;
  const modes = useMemo(() => studentModes(students.find(s => s.id === studentId)), [students, studentId]);
  const recent = recorded.slice(-TABLE_SESSIONS);
  const older = recorded.length - recent.length;

  return (
    <div className="space-y-2 md:col-span-3" data-testid="comm-trials-views">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Communication Trials views">
        {VIEWS.map(v => (
          <button key={v.id} type="button" role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)}
            className={cn('min-h-9 rounded-md border px-3 text-sm', view === v.id ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
            {v.label}
          </button>
        ))}
      </div>
      <AccessBarrierSummary recorded={recorded} />
      {older > 0 && view !== 'fading' && view !== 'generalization' && (
        <p className="text-xs text-muted-foreground">The last {TABLE_SESSIONS} sessions. Narrow the date range to see earlier ones.</p>
      )}
      <div role="tabpanel">
        {view === 'trials' && <TrialByTrial recorded={recent} modes={modes} />}
        {view === 'frequency' && <Frequency goal={goal} recorded={recent} />}
        {view === 'fading' && <PromptFading goal={goal} recorded={recorded} />}
        {view === 'generalization' && <Generalization goal={goal} recorded={recorded} />}
      </div>
    </div>
  );
}

function TrialByTrial({ recorded, modes }: { recorded: RecordedGoalSession[]; modes: ReturnType<typeof studentModes> }) {
  const sessions = trialTable(recorded, modes);
  if (!sessions.length) return <p className="text-xs text-muted-foreground">No opportunities recorded.</p>;
  return (
    <Region label="Trial-by-trial">
      <table className="w-full text-xs">
        <caption className="sr-only">One row per opportunity, with the mode, the least support and the outcome</caption>
        <thead><tr className="border-b"><th className={th}>Date</th><th className={th}>#</th><th className={th}>Mode</th><th className={th}>Support</th><th className={th}>Outcome</th><th className={th}>Access barriers</th></tr></thead>
        <tbody>
          {sessions.map(s => s.rows.map(r => (
            <tr key={`${s.sessionId}-${r.n}`} className={cn('border-b last:border-0', r.n === 1 && 'border-t-2')}>
              <td className={td}>{r.n === 1 ? dateText(s.date) : ''}</td>
              <td className={cn(td, 'tabular-nums text-muted-foreground')}>{r.n}</td>
              <td className={td}>{r.mode}</td>
              <td className={td} title={r.supportLabel}><span className="font-bold">{r.support}</span> <span className="text-muted-foreground">{SUPPORT_CODES.find(c => c.code === r.support)?.chip}</span></td>
              <td className={cn(td, outcomeGroup(r.outcomeId) === 'success' ? 'text-green-700 dark:text-green-400' : outcomeGroup(r.outcomeId) === 'not-yet' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>{r.outcome}</td>
              {r.n === 1 ? <BarriersCell barriers={s.barriers} /> : <td className={td} />}
            </tr>
          )))}
        </tbody>
      </table>
    </Region>
  );
}

function Frequency({ goal, recorded }: { goal: Goal; recorded: RecordedGoalSession[] }) {
  const rows = frequencyRows(goal, recorded);
  if (!rows.length) return <p className="text-xs text-muted-foreground">No opportunities recorded.</p>;
  return (
    <Region label="Frequency">
      <table className="w-full text-xs">
        <caption className="sr-only">Successful opportunities per session, with the routine, session length and opportunity count</caption>
        <thead><tr className="border-b">
          <th className={th}>Date</th><th className={th}>Routine</th><th className={th}>Length</th>
          <th className={th}>Opportunities</th><th className={th}>Successful</th><th className={th}>Per minute</th><th className={th}>Not scored</th><th className={th}>Access barriers</th>
        </tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.sessionId} className="border-b last:border-0 tabular-nums">
              <td className={td}>{dateText(r.date)}</td>
              <td className={td}>{r.routine || <span className="text-muted-foreground">Not set</span>}</td>
              <td className={td}>{r.minutes === null ? <span className="text-muted-foreground">No end time</span> : `${r.minutes} min`}</td>
              <td className={td}>{r.opportunities}</td>
              <td className={cn(td, 'font-semibold')}>{r.successes}</td>
              <td className={td}>{r.perMinute ?? '—'}</td>
              <td className={cn(td, 'text-muted-foreground')}>{[r.declined && `${r.declined} declined`, r.inaccessible && `${r.inaccessible} inaccessible`].filter(Boolean).join(', ') || '—'}</td>
              <BarriersCell barriers={r.barriers} />
            </tr>
          ))}
        </tbody>
      </table>
    </Region>
  );
}

const fadingConfig: ChartConfig = { rank: { label: 'Least support', color: 'hsl(var(--primary))' } };

function PromptFading({ goal, recorded }: { goal: Goal; recorded: RecordedGoalSession[] }) {
  const points = promptFading(goal, recorded);
  const ranked = points.filter(p => p.rank !== null);
  if (!ranked.length) return <p className="text-xs text-muted-foreground">No successful opportunity with a support level yet (R, repair, is not a level).</p>;
  const direction = fadingDirection(points);
  const data = points.map(p => ({ label: dateText(p.date), rank: p.rank, code: p.code }));
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        The least support that led to a success in each session (higher on the chart is less support). Order: {RANKED_SUPPORT.join(' → ')}.
        {direction === 'fading' && ' Support has faded since the first session shown.'}
        {direction === 'increasing' && ' More support was needed in the latest session than in the first shown.'}
        {direction === 'steady' && ' The least support is the same as in the first session shown.'}
      </p>
      <ChartContainer config={fadingConfig} className="h-56 w-full">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} />
          <YAxis reversed domain={[0, 4]} ticks={[0, 1, 2, 3, 4]} width={40} tickLine={false} axisLine={false}
            tickFormatter={(v: number) => RANKED_SUPPORT[v] ?? ''} />
          <ChartTooltip content={<ChartTooltipContent formatter={(_v, _n, item) => {
            const code = (item?.payload as { code?: string } | undefined)?.code;
            return `${code ?? '—'} ${SUPPORT_CODES.find(s => s.code === code)?.label ?? ''}`;
          }} />} />
          <Line type="stepAfter" dataKey="rank" stroke="var(--color-rank)" strokeWidth={2} dot connectNulls={false} isAnimationActive={false} />
        </LineChart>
      </ChartContainer>
      <Region label="Successes at each support level">
        <table className="w-full text-xs">
          <caption className="sr-only">Successful opportunities at each support level, per session</caption>
          <thead><tr className="border-b"><th className={th}>Date</th>{RANKED_SUPPORT.map(c => <th key={c} className={th} title={SUPPORT_CODES.find(s => s.code === c)?.label}>{c}</th>)}<th className={th}>Least</th><th className={th}>Access barriers</th></tr></thead>
          <tbody>
            {points.slice(-TABLE_SESSIONS).map(p => (
              <tr key={p.sessionId} className="border-b last:border-0 tabular-nums">
                <td className={td}>{dateText(p.date)}</td>
                {RANKED_SUPPORT.map(c => <td key={c} className={td}>{p.successesBySupport[c] || <span className="text-muted-foreground">·</span>}</td>)}
                <td className={cn(td, 'font-bold')}>{p.code ?? '—'}</td>
                <BarriersCell barriers={p.barriers} />
              </tr>
            ))}
          </tbody>
        </table>
      </Region>
    </div>
  );
}

function Generalization({ goal, recorded }: { goal: Goal; recorded: RecordedGoalSession[] }) {
  const conditions = generalization(goal, recorded);
  const info = goalMeasureInfo(goal);
  // A count criterion is compared as the average per session, so more sessions in a context don't inflate it.
  const measureLabel = isCountCriterion(goal) ? `${info.label} (average per session)` : info.label;
  if (!conditions.length) return <p className="text-xs text-muted-foreground">No opportunities recorded.</p>;
  if (conditions.length === 1) {
    return (
      <p className="text-xs text-muted-foreground">
        Every session so far was in one context. Record the partner, setting or material on the Data Entry card
        (Context) when one of them changes, to compare here.
      </p>
    );
  }
  const fmt = (v: number | null) => (v === null ? 'Not scored' : `${Math.round(v * 10) / 10}${info.unit}`);
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        The same goal across contexts, {isCountCriterion(goal) ? 'averaged per session' : 'pooled'} per context, against the reference (the plan&apos;s context, or the first
        one recorded). Change one variable at a time so a difference can be put down to it.
      </p>
      <Region label="Generalization">
        <table className="w-full text-xs">
          <caption className="sr-only">{measureLabel} in each context, with what differs from the reference context</caption>
          <thead><tr className="border-b">
            {CONTEXT_FIELDS.map(f => <th key={f.key} className={th}>{f.label}</th>)}
            <th className={th}>Sessions</th><th className={th}>Attempts</th><th className={th}>{measureLabel}</th><th className={th}>Changed</th>
          </tr></thead>
          <tbody>
            {conditions.map(c => (
              <tr key={c.key} className="border-b last:border-0 tabular-nums">
                {CONTEXT_FIELDS.map(f => (
                  <td key={f.key} className={cn(td, c.changed.includes(f.key) && 'font-semibold text-primary')}>
                    {c.context[f.key] || <span className="text-muted-foreground">Not set</span>}
                  </td>
                ))}
                <td className={td}>{c.sessions}</td>
                <td className={td}>{c.attempts}</td>
                <td className={cn(td, 'font-semibold')}>{fmt(c.measure)}</td>
                <td className={td}>
                  {c.isReference ? <span className="text-muted-foreground">Reference</span>
                    : c.changed.length > 1 ? (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        {c.changed.length} variables changed
                      </span>
                    ) : CONTEXT_FIELDS.find(f => f.key === c.changed[0])?.label}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Region>
    </div>
  );
}

/** Communication Duration goals: minutes engaged per session, with the supports present. */
export function DurationSupports({ recorded }: { recorded: RecordedGoalSession[] }) {
  const rows = durationRows(recorded.slice(-TABLE_SESSIONS));
  if (!rows.some(r => r.supports.length)) return null;
  return (
    <div className="md:col-span-3">
      <p className="mb-1 text-sm font-medium">Duration with supports present</p>
      <Region label="Duration with supports present">
        <table className="w-full text-xs">
          <caption className="sr-only">Minutes engaged per session and the supports present</caption>
          <thead><tr className="border-b"><th className={th}>Date</th><th className={th}>Time engaged</th><th className={th}>Supports present</th><th className={th}>Access barriers</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.sessionId} className="border-b last:border-0 tabular-nums">
                <td className={td}>{dateText(r.date)}</td>
                <td className={td}>{Math.round(r.minutes * 10) / 10} min</td>
                <td className={td}>{r.supports.length ? r.supports.map(c => `${c} ${SUPPORT_CODES.find(s => s.code === c)?.chip}`).join(', ') : <span className="text-muted-foreground">None noted</span>}</td>
                <BarriersCell barriers={r.barriers} />
              </tr>
            ))}
          </tbody>
        </table>
      </Region>
    </div>
  );
}
