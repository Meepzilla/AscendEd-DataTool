'use client';

import React from 'react';
import { Input } from '@/components/ui/input';
import { NotesTextarea } from '@/components/ui/notes-textarea';
import { useLongPress, longPressStyle } from '@/hooks/use-long-press';
import { cn } from '@/lib/utils';
import {
  INTELLIGIBILITY_LISTENERS, INTELLIGIBILITY_TASKS, INTELLIGIBILITY_UNITS, intelligibilityCount, sessionIntelligibilitySettings, unitWord,
} from '@/lib/intelligibility';
import { FormItem, FormLabel, type GoalInputContext } from './shared';

// Data Entry for intelligibility goals (intelligibility.ts): what is judged, by whom and in which speech task, then a
// tap for each word or utterance as understood, partly understood or not understood. The choices start from the goal
// statement and are stored on the session once changed.

function Choice<T extends string>({ legend, options, value, onPick, disabled }: {
  legend: string;
  options: { value: T; label: string }[];
  value: T;
  onPick: (e: React.MouseEvent<HTMLButtonElement>, value: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="space-y-0.5">
      <legend className="text-xs font-medium text-muted-foreground">{legend}</legend>
      <div className="flex flex-wrap gap-1">
        {options.map(o => {
          const on = o.value === value;
          return (
            <button key={o.value} type="button" aria-pressed={on} disabled={disabled}
              onClick={e => onPick(e, o.value)}
              className={cn('min-h-11 rounded-md border px-3 text-sm touch-manipulation disabled:opacity-50',
                on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background hover:bg-accent')}>
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

const COUNTS = [
  { field: 'understood', label: 'Understood', tone: 'border-green-600/60 bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-100' },
  { field: 'partlyUnderstood', label: 'Partly', tone: 'border-amber-500/60 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100' },
  { field: 'notUnderstood', label: 'Not understood', tone: 'border-red-600/60 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100' },
] as const;

/** One count: tap adds one; press and hold (touch) or right-click (mouse) takes one away, like the other tallies. */
function CountButton({ label, tone, value, unit, disabled, onAdd, onRemove }: {
  label: string; tone: string; value: number; unit: string; disabled?: boolean;
  onAdd: (e: React.SyntheticEvent<HTMLButtonElement>) => void;
  onRemove: (e: React.SyntheticEvent<HTMLButtonElement>) => void;
}) {
  const longPress = useLongPress<HTMLButtonElement>(onRemove);
  return (
    <button type="button" disabled={disabled} onClick={onAdd} {...longPress} style={longPressStyle}
      title={`${label}: tap or click to add one ${unit}; press and hold, or right-click, to remove one.`}
      aria-label={`${label}: ${value}. Tap to add one ${unit}; press and hold, or right-click, to remove one.`}
      className={cn('flex h-16 w-full flex-col items-center justify-center rounded-md border px-1 text-xs font-medium leading-tight touch-manipulation transition-transform active:scale-95 disabled:opacity-50', tone)}>
      <span>{label}</span>
      <span className="text-lg font-bold tabular-nums">{value}</span>
    </button>
  );
}

export function IntelligibilityInputs({ ctx }: { ctx: GoalInputContext }) {
  const { goal, data, isArchived, isLocked, handleChange, adjustCount, handleInteraction, calculateAccuracy } = ctx;
  const settings = sessionIntelligibilitySettings(data, goal);
  const disabled = isArchived || isLocked;
  const pick = (field: 'unit' | 'listener' | 'task') => (e: React.MouseEvent<HTMLButtonElement>, value: string) =>
    handleInteraction(e, () => handleChange(field, value));
  const one = unitWord(settings.unit, 1);

  return (
    <>
      <div className="space-y-1.5">
        <Choice legend="Judging" options={INTELLIGIBILITY_UNITS} value={settings.unit} onPick={pick('unit')} disabled={disabled} />
        <Choice legend="Listener" options={INTELLIGIBILITY_LISTENERS} value={settings.listener} onPick={pick('listener')} disabled={disabled} />
        <Choice legend="Speech task" options={INTELLIGIBILITY_TASKS} value={settings.task} onPick={pick('task')} disabled={disabled} />
      </div>
      <div className="grid grid-cols-3 gap-1">
        {COUNTS.map(c => {
          const value = intelligibilityCount(data[c.field]);
          return (
            <FormItem key={c.field}>
              <CountButton label={c.label} tone={c.tone} value={value} unit={one} disabled={isArchived}
                onAdd={e => handleInteraction(e, () => adjustCount(c.field, 1))}
                onRemove={e => handleInteraction(e, () => adjustCount(c.field, -1))} />
              <Input aria-label={`${c.label} (type a number)`} type="number" min="0" inputMode="numeric" value={value}
                onChange={e => handleChange(c.field, Math.max(0, parseInt(e.target.value, 10) || 0))}
                className="h-11 w-full text-center text-sm" disabled={disabled} />
            </FormItem>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">Tap for each {one}; press and hold, or right-click, to take one back.</p>
      <div>
        <FormLabel>Intelligibility</FormLabel>
        <p className="text-sm font-semibold text-primary min-h-8 flex items-center">{calculateAccuracy()}</p>
      </div>
      <FormItem>
        <FormLabel>Notes</FormLabel>
        <NotesTextarea
          value={data.notes || ''}
          onValueChange={v => handleChange('notes', v)}
          placeholder="e.g., Topic known to the listener, sound errors that affected understanding"
          rows={1}
          className="text-sm"
          disabled={disabled}
        />
      </FormItem>
    </>
  );
}
