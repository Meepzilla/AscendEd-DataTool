'use client';

import React, { useState } from 'react';
import { Undo2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Goal, GoalDataUpdater } from '@/lib/types';
import { PARTNER_SUGGESTIONS, ROUTINE_SUGGESTIONS, criterionMeasure, criterionMeasureInfo, criterionOf, trialRulesOf } from '@/lib/goal-plan';
import { CONTEXT_FIELDS, CONTEXT_TEXT_MAX, effectiveContext, type ContextKey } from '@/lib/comm-views';
import { NEXT_STEP_MAX, commSessionNote } from '@/lib/session-note';
import {
  SUPPORT_CODES, TRIAL_OUTCOMES, addCommTrial, commTrials, commTrialsResultText, modeLabel, outcomeGroup, removeCommTrial,
  type CommMode, type SupportCode, type TrialOutcome,
} from '@/lib/communication-trials';

// Data Entry for a Communication Trials goal: choose the mode the student used and the least support that made the
// response accessible, then tap the outcome to record the opportunity. Mode and support stay chosen for the next
// opportunity, so a run of similar opportunities is one tap each. Every row is a communicative attempt; declined and
// inaccessible are recorded like any other outcome and never scored as failures. All modes are always offered.

interface Props {
  modes: CommMode[];
  data: Record<string, any>;
  update: (data: GoalDataUpdater) => void;
  interact: (e: React.SyntheticEvent<HTMLButtonElement>, callback: () => void) => void;
  disabled?: boolean;
  /** Student access is locked: taps still go through interact (which blocks them); typed fields are disabled. */
  isLocked?: boolean;
  goalId: string;
  /** The goal, for its plan: the modes that count and the criterion (goal-plan.ts). */
  goal?: Pick<Goal, 'plan'> & Partial<Pick<Goal, 'name'>>;
}

const OUTCOME_STYLE: Record<string, string> = {
  success: 'border-green-500 text-green-800 hover:bg-green-500/15 dark:text-green-300',
  'not-yet': 'border-amber-500 text-amber-800 hover:bg-amber-500/15 dark:text-amber-300',
  excluded: 'border-slate-400 text-slate-700 hover:bg-slate-400/15 dark:text-slate-300',
};

const chip = (selected: boolean) => cn(
  'min-h-11 rounded-md border px-3 text-sm font-medium touch-manipulation disabled:opacity-50',
  selected ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background hover:bg-accent',
);

export default function CommunicationTrialsInput({ modes, data, update, interact, disabled, isLocked, goalId, goal }: Props) {
  const trials = commTrials(data);
  const last = trials[trials.length - 1];
  // Kept from the last row, so a run of opportunities in the same mode and support takes one tap each.
  const [mode, setMode] = useState<string | undefined>(last?.mode);
  const [support, setSupport] = useState<SupportCode>(last?.support ?? 'I');

  const record = (outcome: TrialOutcome, e: React.MouseEvent<HTMLButtonElement>) => {
    if (!mode) return;
    interact(e, () => update(current => addCommTrial(current, { mode, support, outcome, at: new Date().toISOString() })));
  };
  const removeAt = (index: number, e: React.MouseEvent<HTMLButtonElement>) => {
    interact(e, () => update(current => removeCommTrial(current, index)));
  };

  return (
    <div className="space-y-3">
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium text-muted-foreground">Mode</legend>
        <div className="flex flex-wrap gap-1.5">
          {modes.map(m => (
            <button key={m.id} type="button" aria-pressed={mode === m.id} disabled={disabled}
              onClick={() => setMode(m.id)} className={chip(mode === m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-xs font-medium text-muted-foreground">Least support that made it accessible</legend>
        <div className="flex flex-wrap gap-1.5">
          {SUPPORT_CODES.map(s => (
            <button key={s.code} type="button" aria-pressed={support === s.code} disabled={disabled}
              onClick={() => setSupport(s.code)} title={s.label} aria-label={`${s.code}: ${s.label}`}
              className={chip(support === s.code)}>
              <span className="font-bold">{s.code}</span>
              <span className="ml-1 font-normal">{s.chip}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-xs font-medium text-muted-foreground">
          {mode ? 'Outcome (records the opportunity)' : 'Choose the mode first, then the outcome'}
        </legend>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {TRIAL_OUTCOMES.map(o => (
            <button key={o.id} type="button" disabled={disabled || !mode} onClick={e => record(o.id, e)}
              className={cn('min-h-11 rounded-md border-2 bg-background px-2 text-sm font-semibold touch-manipulation disabled:opacity-40', OUTCOME_STYLE[o.group])}>
              {o.label}
            </button>
          ))}
        </div>
      </fieldset>

      <p className="text-sm font-semibold text-primary" aria-live="polite">{commTrialsResultText(data, trialRulesOf(goal))}</p>
      {goal && criterionOf(goal) !== 'percent' && (() => {
        const value = criterionMeasure(goal, data);
        const info = criterionMeasureInfo(goal);
        return (
          <p className="text-xs text-muted-foreground" data-testid="criterion-measure">
            {info.label}: <span className="font-semibold text-foreground">{value === null ? '—' : `${Math.round(value * 10) / 10}${info.unit}`}</span>
          </p>
        );
      })()}

      {trials.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Opportunities</span>
            <button type="button" disabled={disabled} onClick={e => removeAt(trials.length - 1, e)}
              className="flex min-h-9 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50">
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />Undo last
            </button>
          </div>
          <ol className="max-h-48 space-y-0.5 overflow-y-auto text-sm" aria-label="Recorded opportunities">
            {trials.map((t, i) => (
              <li key={`${goalId}-${i}`} className="flex items-center gap-2 rounded border px-2 py-0.5">
                <span className="w-6 shrink-0 text-right text-xs text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{modeLabel(modes, t.mode)}</span>
                <span className="w-6 shrink-0 text-center font-bold" title={SUPPORT_CODES.find(s => s.code === t.support)?.label}>{t.support}</span>
                <span className={cn('w-24 shrink-0 text-right text-xs font-medium',
                  outcomeGroup(t.outcome) === 'success' ? 'text-green-700 dark:text-green-400'
                    : outcomeGroup(t.outcome) === 'not-yet' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                  {TRIAL_OUTCOMES.find(o => o.id === t.outcome)?.label}
                </span>
                <button type="button" disabled={disabled} onClick={e => removeAt(i, e)} aria-label={`Remove opportunity ${i + 1}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground disabled:opacity-50">
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}

      <ObservationContextFields data={data} update={update} disabled={disabled || isLocked} goalId={goalId} goal={goal} />
      <SessionNote data={data} update={update} disabled={disabled || isLocked} goalId={goalId} goal={goal} modes={modes} />
    </div>
  );
}

/**
 * The session note, written from the data in order (context, communication action, mode, support, result) with
 * an optional typed next step, the only free text. Shown once an opportunity is recorded.
 */
function SessionNote({ data, update, disabled, goalId, goal, modes }: Pick<Props, 'data' | 'update' | 'disabled' | 'goalId' | 'goal' | 'modes'>) {
  const lines = commSessionNote({ name: goal?.name ?? '', plan: goal?.plan }, data, modes);
  if (!lines) return null;
  const setNext = (value: string) => update(current => {
    const { nextStep: _old, ...rest } = current ?? {};
    return value.trim() ? { ...rest, nextStep: value.slice(0, NEXT_STEP_MAX) } : rest;
  });
  return (
    <details className="rounded-md border px-2 py-1" data-testid="session-note">
      <summary className="min-h-9 cursor-pointer py-1.5 text-xs text-muted-foreground">Session note</summary>
      <dl className="space-y-0.5 pb-1.5 text-xs">
        {lines.filter(l => l.part !== 'next').map(l => (
          <div key={l.part} className="flex gap-1.5">
            <dt className="w-24 shrink-0 font-medium">{l.label}</dt>
            <dd className="min-w-0 flex-1">{l.text}</dd>
          </div>
        ))}
      </dl>
      <label className="block space-y-0.5 pb-1.5 text-xs">
        <span className="font-medium">Next step (optional)</span>
        <input className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm" disabled={disabled}
          id={`${goalId}-next-step`} maxLength={NEXT_STEP_MAX} placeholder="e.g. Move the device to the left side of the tray"
          value={typeof data?.nextStep === 'string' ? data.nextStep : ''} onChange={e => setNext(e.target.value)} />
      </label>
    </details>
  );
}

/**
 * Where this observation took place (optional): partner, setting and material, for the Generalization view in
 * Reports. Blank parts read as the goal plan's partner and routine, shown as placeholders, so an observation in
 * the planned context needs nothing typed.
 */
function ObservationContextFields({ data, update, disabled, goalId, goal }: Pick<Props, 'data' | 'update' | 'disabled' | 'goalId' | 'goal'>) {
  const shown = effectiveContext(goal ?? {}, data);
  const raw = (data?.context && typeof data.context === 'object' ? data.context : {}) as Record<string, string>;
  const set = (key: ContextKey, value: string) => update(current => {
    const next = { ...(current?.context && typeof current.context === 'object' ? current.context : {}), [key]: value.slice(0, CONTEXT_TEXT_MAX) };
    const { context: _drop, ...rest } = current ?? {};
    return Object.values(next).some(v => typeof v === 'string' && v.trim()) ? { ...rest, context: next } : rest;
  });
  const placeholders: Record<ContextKey, string> = { partner: goal?.plan?.partner || 'e.g. Peer', setting: goal?.plan?.routine || 'e.g. Centers', material: 'e.g. Snack items' };
  const summary = [shown.setting, shown.partner && `with ${shown.partner}`, shown.material].filter(Boolean).join(' · ');
  return (
    <details className="rounded-md border px-2 py-1">
      <summary className="min-h-9 cursor-pointer py-1.5 text-xs text-muted-foreground">
        Context{summary ? `: ${summary}` : ' (optional, for generalization)'}
      </summary>
      <datalist id={`${goalId}-ctx-partner`}>{PARTNER_SUGGESTIONS.map(s => <option key={s} value={s} />)}</datalist>
      <datalist id={`${goalId}-ctx-setting`}>{ROUTINE_SUGGESTIONS.map(s => <option key={s} value={s} />)}</datalist>
      <div className="grid grid-cols-1 gap-1.5 pb-1.5 sm:grid-cols-3">
        {CONTEXT_FIELDS.map(f => (
          <label key={f.key} className="space-y-0.5 text-xs">
            <span className="font-medium">{f.label}</span>
            <input className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm" disabled={disabled}
              value={raw[f.key] ?? ''} placeholder={placeholders[f.key]} maxLength={CONTEXT_TEXT_MAX}
              list={f.key === 'material' ? undefined : `${goalId}-ctx-${f.key}`}
              onChange={e => set(f.key, e.target.value)} />
          </label>
        ))}
      </div>
    </details>
  );
}
