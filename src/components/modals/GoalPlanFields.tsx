'use client';

import React, { useId } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  COLLECTOR_SUGGESTIONS, CRITERION_KINDS, PARTNER_SUGGESTIONS, PLAN_FREQUENCIES, PLAN_TEXT_MAX, ROUTINE_SUGGESTIONS,
  type GoalPlan,
} from '@/lib/goal-plan';
import { RANKED_SUPPORT, SUPPORT_CODES, type CommMode } from '@/lib/communication-trials';

// The goal plan editor (Edit Assigned Goal). Short fields with suggestions and chips, so most of a plan is tapped,
// not typed. Every field is optional; an empty plan is not stored. The criterion is offered for Communication
// Trials goals, whose measure follows it; the observation window works with the mastery number on every goal.

interface Props {
  plan: GoalPlan | undefined;
  onChange: (next: GoalPlan) => void;
  /** The student's modes (core modes with their labels, then added modes). */
  modes: CommMode[];
  /** Whether the goal is measured by Communication Trials (shows the criterion). */
  isCommTrials: boolean;
  /** The goal's mastery number (X), for the window's wording. */
  mastery: number;
}

const chip = (on: boolean) => cn(
  'min-h-9 rounded-md border px-2.5 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:bg-muted',
);

export default function GoalPlanFields({ plan, onChange, modes, isCommTrials, mastery }: Props) {
  const id = useId();
  const p = plan ?? {};
  const set = <K extends keyof GoalPlan>(key: K, value: GoalPlan[K] | undefined) => onChange({ ...p, [key]: value });
  const toggleMode = (key: 'modes' | 'baselineModes', modeId: string) => {
    const current = p[key] ?? [];
    set(key, current.includes(modeId) ? current.filter(m => m !== modeId) : [...current, modeId]);
  };

  const text = (key: keyof GoalPlan, label: string, opts: { placeholder?: string; list?: string; hint?: string } = {}) => (
    <div className="space-y-1">
      <label htmlFor={`${id}-${key}`} className="text-sm font-medium">{label}</label>
      <Input id={`${id}-${key}`} value={(p[key] as string | undefined) ?? ''} maxLength={PLAN_TEXT_MAX}
        placeholder={opts.placeholder} list={opts.list}
        onChange={e => set(key, e.target.value as never)} />
      {opts.hint && <p className="text-xs text-muted-foreground">{opts.hint}</p>}
    </div>
  );

  const modeChips = (key: 'modes' | 'baselineModes', label: string, emptyText: string) => (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {modes.map(m => {
          const on = (p[key] ?? []).includes(m.id);
          return <button key={m.id} type="button" className={chip(on)} aria-pressed={on} onClick={() => toggleMode(key, m.id)}>{m.label}</button>;
        })}
      </div>
      {!(p[key]?.length) && <p className="text-xs text-muted-foreground">{emptyText}</p>}
    </fieldset>
  );

  const criterion = p.criterion ?? 'percent';

  return (
    <fieldset className="space-y-4 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">Goal Plan (Optional)</legend>
      <datalist id={`${id}-routines`}>{ROUTINE_SUGGESTIONS.map(r => <option key={r} value={r} />)}</datalist>
      <datalist id={`${id}-partners`}>{PARTNER_SUGGESTIONS.map(r => <option key={r} value={r} />)}</datalist>
      <datalist id={`${id}-collectors`}>{COLLECTOR_SUGGESTIONS.map(r => <option key={r} value={r} />)}</datalist>

      {text('opportunity', 'Opportunity definition', {
        placeholder: 'e.g. A peer offers a choice of two centers',
        hint: 'One sentence: what counts as an opportunity. Shown on this goal in Data Entry.',
      })}

      <div className="space-y-3">
        <h4 className="text-sm font-semibold">Goal builder</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          {text('routine', 'Routine', { list: `${id}-routines`, placeholder: 'e.g. Centers' })}
          {text('partner', 'Partner', { list: `${id}-partners`, placeholder: 'e.g. Peer' })}
          {text('access', 'Access/support given', { placeholder: 'e.g. Device within reach, core board' })}
          {text('response', 'Functional response', { placeholder: 'e.g. Requests help' })}
        </div>
        {modeChips('modes', 'Modes that count', 'None picked: every mode counts.')}
        {isCommTrials && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor={`${id}-criterion`} className="text-sm font-medium">Criterion</label>
              <select id={`${id}-criterion`} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={criterion} onChange={e => set('criterion', e.target.value as GoalPlan['criterion'])}>
                {CRITERION_KINDS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">
                {criterion === 'percent' && 'Session target: the % of scored opportunities that are successful.'}
                {criterion === 'frequency' && 'Session target: a number of successful opportunities.'}
                {criterion === 'support' && 'Session target: the % of scored opportunities successful at the support level below or less.'}
                {criterion === 'repair' && 'Session target: the % of breakdowns the student repairs (repaired ÷ repaired + incorrect).'}
                {criterion === 'consistency' && 'Session target: a number of successful opportunities, met in the set number of the last observations (window below).'}
              </p>
            </div>
            {criterion === 'support' && (
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">At this support or less</legend>
                <div className="flex flex-wrap gap-1.5">
                  {RANKED_SUPPORT.map(code => {
                    const on = (p.criterionSupport ?? 'V') === code;
                    return (
                      <button key={code} type="button" className={chip(on)} aria-pressed={on} onClick={() => set('criterionSupport', code as GoalPlan['criterionSupport'])}
                        title={SUPPORT_CODES.find(s => s.code === code)?.label}>
                        <span className="font-bold">{code}</span> {SUPPORT_CODES.find(s => s.code === code)?.chip}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={`${id}-window`} className="text-sm font-medium">Observation window</label>
            <Input id={`${id}-window`} type="number" min={1} max={30} inputMode="numeric" placeholder="e.g. 5"
              value={p.window ?? ''}
              onChange={e => set('window', e.target.value === '' ? undefined : Math.round(Number(e.target.value)))} />
            <p className="text-xs text-muted-foreground">
              {p.window && p.window > mastery
                ? `Mastery: the target met in ${mastery} of the last ${p.window} observations.`
                : `Blank: mastery is the target met in ${mastery} sessions in a row. Set a number larger than ${mastery} for "${mastery} of the last N".`}
            </p>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${id}-review`} className="text-sm font-medium">Review date</label>
            <Input id={`${id}-review`} type="date" value={p.reviewDate ?? ''} onChange={e => set('reviewDate', e.target.value || undefined)} />
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold">Baseline in context</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          {text('baselineNow', 'What the student does now', { placeholder: 'e.g. Leads adult to the item' })}
          {text('baselineRoutine', 'In which routine', { list: `${id}-routines`, placeholder: 'e.g. Snack' })}
        </div>
        {modeChips('baselineModes', 'With which modes', 'None picked.')}
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">With which support</legend>
          <div className="flex flex-wrap gap-1.5">
            {SUPPORT_CODES.map(s => {
              const on = p.baselineSupport === s.code;
              return (
                <button key={s.code} type="button" className={chip(on)} aria-pressed={on} title={s.label}
                  onClick={() => set('baselineSupport', on ? undefined : s.code)}>
                  <span className="font-bold">{s.code}</span> {s.chip}
                </button>
              );
            })}
          </div>
        </fieldset>
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold">Data plan</h4>
        <div className="grid gap-3 sm:grid-cols-3">
          {text('collector', 'Who collects', { list: `${id}-collectors`, placeholder: 'e.g. Paraeducator' })}
          {text('collectRoutine', 'In which routine', { list: `${id}-routines`, placeholder: 'e.g. Centers' })}
          <div className="space-y-1">
            <label htmlFor={`${id}-frequency`} className="text-sm font-medium">How often</label>
            <select id={`${id}-frequency`} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={p.frequency ?? ''} onChange={e => set('frequency', (e.target.value || undefined) as GoalPlan['frequency'])}>
              <option value="">Not set</option>
              {PLAN_FREQUENCIES.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </div>
        </div>
        {(p.modes?.length ?? 0) > 0 && (
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">When the student uses another mode</legend>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip((p.otherMode ?? 'counts') === 'counts')} aria-pressed={(p.otherMode ?? 'counts') === 'counts'}
                onClick={() => set('otherMode', 'counts')}>Scored like any mode</button>
              <button type="button" className={chip(p.otherMode === 'attempt')} aria-pressed={p.otherMode === 'attempt'}
                onClick={() => set('otherMode', 'attempt')}>Recorded as an attempt, not scored</button>
            </div>
          </fieldset>
        )}
        <p className="text-xs text-muted-foreground">
          When the student declines: always recorded as an attempt and never scored as a failure. Every attempt counts,
          in any mode.
        </p>
      </div>
    </fieldset>
  );
}
