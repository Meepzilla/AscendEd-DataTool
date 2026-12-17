'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Play, Square, Undo2, Plus, X, Check, Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NotesTextarea } from '@/components/ui/notes-textarea';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import TallyButton from '../TallyButton';
import {
  ABC_REPLACEMENT_BEHAVIOR, INTERVAL_METHODS, INTERVAL_LENGTHS_SECONDS, MAX_INTERVALS,
  summarizeFrequency, summarizeDuration, summarizeAbc, summarizeIntervals, summarizeLatency,
  formatSeconds, formatLatency, alignTimes, joinAbcChoices, joinWithAnd, topTied, type AbcIncident, type BehaviorFunction, type IntervalSetup,
} from '@/lib/goal-constants';
import { clockInputValue, formatClockTime, withClockTime } from '@/lib/behavior-timing';
import { useSessionDate } from '../session-date-context';
import { useAbcLists } from '@/hooks/use-abc-lists';
import { readStudentLinkedPref, writeStudentLinkedPref } from '@/lib/student-linked-prefs';
import { KEY_PREFIX } from '@/lib/storage-names';

// Data entry for the behavior goal types. `update` merges fields into the goal's session data;
// `interact` runs a change unless the goal is archived or the student access lock is on.
interface BehaviorInputProps {
  data: Record<string, any>;
  update: (fields: Record<string, any> | ((current: Record<string, any>) => Record<string, any>)) => void;
  interact: (e: React.SyntheticEvent<HTMLButtonElement>, change: () => void) => void;
  disabled?: boolean;
  isLocked?: boolean;
  goalId?: string;
  /** A communication goal recorded with this tool: the words say "times" and "response", not "behavior". */
  communication?: boolean;
  /** False when the card shows its own notes box (a custom goal type). */
  showNotes?: boolean;
}

/** Re-renders every `ms` while `active`, for timers that compute elapsed time from a start timestamp. */
function useTicker(active: boolean, ms = 1000) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setTick(t => t + 1), ms);
    return () => window.clearInterval(id);
  }, [active, ms]);
}

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="space-y-0.5">
    <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
    {children}
  </div>
);

const Summary: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="mt-1.5">
    <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
    <p className="text-sm font-semibold text-primary">{children}</p>
  </div>
);

const ObservationMinutes: React.FC<BehaviorInputProps & { hint: string }> = ({ data, update, disabled, isLocked, hint }) => (
  <Field label={`Observation Time (minutes, optional) ${hint}`}>
    <Input
      type="number"
      min="0"
      inputMode="decimal"
      value={data.observationMinutes ?? ''}
      onChange={(e) => update({ observationMinutes: e.target.value })}
      placeholder="e.g., 30"
      className="h-8 text-sm w-28"
      disabled={disabled || isLocked}
    />
  </Field>
);

const Notes: React.FC<BehaviorInputProps & { placeholder: string }> = ({ data, update, disabled, isLocked, placeholder, showNotes = true }) => showNotes === false ? null : (
  <Field label="Notes">
    <NotesTextarea
      value={data.notes || ''}
      onValueChange={notes => update({ notes })}
      placeholder={placeholder}
      rows={1}
      className="text-sm"
      disabled={disabled || isLocked}
    />
  </Field>
);

/**
 * "Edit times": a time box for each recorded entry, to correct when it happened (or add a time for one entered by
 * hand). A changed time is put on the session's day, so time-of-day reports count it. Without `clearable`, emptying a
 * box keeps the time it had.
 */
const TimesEditor: React.FC<{
  times: (string | null)[];
  rowLabel: (index: number) => string;
  onChange: (times: (string | null)[]) => void;
  disabled?: boolean;
  clearable?: boolean;
}> = ({ times, rowLabel, onChange, disabled, clearable = true }) => {
  const [open, setOpen] = useState(false);
  const sessionDay = useSessionDate();
  if (times.length === 0) return null;
  const change = (index: number, hhmm: string) => {
    if (!clearable && hhmm === '') return;
    onChange(times.map((t, i) => (i === index ? withClockTime(t, hhmm, sessionDay) : t)));
  };
  return (
    <div className="space-y-1">
      <Button type="button" variant="link" size="sm" className="h-auto min-h-11 p-0 text-xs" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        {open ? 'Done editing times' : 'Edit times'}
      </Button>
      {open && (
        <ol className="space-y-1">
          {times.map((t, i) => (
            <li key={i} className="flex items-center gap-2 text-xs">
              <label htmlFor={`time-${i}-${rowLabel(i)}`} className="min-w-0 flex-1 truncate">{rowLabel(i)}</label>
              <Input
                id={`time-${i}-${rowLabel(i)}`}
                type="time"
                value={clockInputValue(t)}
                onChange={(e) => change(i, e.target.value)}
                className="h-8 w-28 text-sm"
                aria-label={`Time of ${rowLabel(i)}`}
                disabled={disabled}
              />
              {!t && <span className="text-muted-foreground">not recorded</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

export const FrequencyInput: React.FC<BehaviorInputProps> = (props) => {
  const { data, update, interact, disabled, communication } = props;
  const { count, ratePerHour } = summarizeFrequency(data);
  const times = alignTimes(data.occurrenceTimes, count);
  const knownTimes = times.filter((t): t is string => !!t);
  return (
    <>
      <Field label={communication ? 'Times' : 'Occurrences'}>
        <TallyButton
          label="Count"
          count={count}
          title={communication ? 'Times the skill was used' : 'Behavior occurrences'}
          className="h-12 min-w-[8rem] text-base"
          disabled={disabled}
          onIncrement={(e) => interact(e, () => update(current => {
            const cur = summarizeFrequency(current).count;
            const curTimes = alignTimes(current.occurrenceTimes, cur);
            return { count: cur + 1, occurrenceTimes: [...curTimes, new Date().toISOString()] };
          }))}
          onDecrement={(e) => interact(e, () => update(current => {
            const cur = summarizeFrequency(current).count;
            if (cur <= 0) return current;
            const curTimes = alignTimes(current.occurrenceTimes, cur);
            return { count: cur - 1, occurrenceTimes: curTimes.slice(0, -1) };
          }))}
        />
        <p className="text-[11px] text-muted-foreground">Tap each time {communication ? 'the student does it' : 'the behavior occurs'}; the time is recorded for time-of-day reports. Press and hold (or right-click) to remove the last one.</p>
        {knownTimes.length > 0 && (
          <p className="text-[11px] text-muted-foreground">At {knownTimes.slice(-8).map(t => formatClockTime(new Date(t))).join(', ')}{knownTimes.length > 8 ? ' (latest 8)' : ''}</p>
        )}
        <TimesEditor times={times} rowLabel={i => `${communication ? 'Time' : 'Occurrence'} ${i + 1}`} onChange={next => update({ occurrenceTimes: next })} disabled={disabled || props.isLocked} />
      </Field>
      <ObservationMinutes {...props} hint="for a rate per hour" />
      <Summary label={communication ? 'Count' : 'Frequency'}>
        {count} {communication ? (count === 1 ? 'time' : 'times') : (count === 1 ? 'occurrence' : 'occurrences')}
        {ratePerHour !== null && ` · ${ratePerHour.toFixed(1)} per hour`}
      </Summary>
      <Notes {...props} placeholder={communication ? 'e.g., activity, partner, supports given' : 'e.g., setting, intensity, what helped'} />
    </>
  );
};

export const DurationInput: React.FC<BehaviorInputProps> = (props) => {
  const { data, update, interact, disabled, isLocked, communication } = props;
  const [manualMinutes, setManualMinutes] = useState('');
  const summary = summarizeDuration(data);

  // The elapsed time comes from runningSince, so it stays correct while the device is locked or the app
  // is in the background.
  useTicker(summary.running);

  const episodes: number[] = summary.episodes;
  const starts = alignTimes(data.episodeStarts, episodes.length);
  const start = () => update({ runningSince: Date.now() });
  const stop = () => update(current => {
    const curSummary = summarizeDuration(current);
    if (!curSummary.running) return current;
    const curStarts = alignTimes(current.episodeStarts, curSummary.episodes.length);
    return {
      episodeSeconds: [...curSummary.episodes, curSummary.runningSeconds],
      episodeStarts: [...curStarts, new Date(Number(current.runningSince)).toISOString()],
      runningSince: null,
    };
  });
  const addManual = () => {
    const minutes = Number(manualMinutes);
    if (minutes > 0) {
      const seconds = Math.round(minutes * 60);
      // Added by hand afterwards, so when it happened isn't known.
      update(current => {
        const curEpisodes = summarizeDuration(current).episodes;
        const curStarts = alignTimes(current.episodeStarts, curEpisodes.length);
        return { episodeSeconds: [...curEpisodes, seconds], episodeStarts: [...curStarts, null] };
      });
      setManualMinutes('');
    }
  };

  return (
    <>
      <Field label={communication ? 'Timer' : 'Episode Timer'}>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            className={cn('h-12 min-w-[8rem] text-base touch-manipulation', summary.running && 'bg-destructive text-destructive-foreground hover:bg-destructive/90')}
            onClick={(e) => interact(e, summary.running ? stop : start)}
            disabled={disabled}
          >
            {summary.running ? <><Square className="mr-2 h-4 w-4" /> Stop {formatSeconds(summary.runningSeconds)}</> : <><Play className="mr-2 h-4 w-4" /> Start</>}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-9 w-9 min-h-11 min-w-11"
            title={communication ? 'Remove the last time' : 'Remove the last episode'}
            aria-label={communication ? 'Remove the last time' : 'Remove the last episode'}
            onClick={(e) => interact(e, () => update(current => {
              const curEpisodes = summarizeDuration(current).episodes;
              if (curEpisodes.length === 0) return current;
              const curStarts = alignTimes(current.episodeStarts, curEpisodes.length);
              return { episodeSeconds: curEpisodes.slice(0, -1), episodeStarts: curStarts.slice(0, -1) };
            }))}
            disabled={disabled || episodes.length === 0}
          >
            <Undo2 className="h-4 w-4" />
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">Start when {communication ? 'the student begins' : 'the behavior begins'} and stop when it ends. Saving the session stops a running timer.</p>
      </Field>
      {episodes.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {episodes.map((seconds, i) => (
            <span key={i} className="rounded border px-1.5 py-0.5 text-xs">
              #{i + 1} {starts[i] && <span className="text-muted-foreground">{formatClockTime(new Date(starts[i]!))} </span>}{formatSeconds(seconds)}
            </span>
          ))}
        </div>
      )}
      <TimesEditor times={starts} rowLabel={i => `${communication ? 'Time' : 'Episode'} ${i + 1} (${formatSeconds(episodes[i])}) started`} onChange={next => update({ episodeStarts: next })} disabled={disabled || isLocked} />
      <Field label={communication ? 'Add a Time by Hand (minutes)' : 'Add an Episode by Hand (minutes)'}>
        <div className="flex items-center gap-1">
          <Input
            type="number"
            min="0"
            inputMode="decimal"
            value={manualMinutes}
            onChange={(e) => setManualMinutes(e.target.value)}
            placeholder="e.g., 2.5"
            className="h-8 text-sm w-24"
            disabled={disabled || isLocked}
          />
          <Button type="button" variant="outline" size="sm" className="h-8 min-h-11" onClick={(e) => interact(e, addManual)} disabled={disabled || !(Number(manualMinutes) > 0)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Add
          </Button>
        </div>
      </Field>
      <ObservationMinutes {...props} hint="for % of time" />
      <Summary label="Duration">
        {formatSeconds(summary.totalSeconds)} total ({summary.totalMinutes.toFixed(1)} min) · {summary.episodeCount} {communication ? (summary.episodeCount === 1 ? 'time' : 'times') : (summary.episodeCount === 1 ? 'episode' : 'episodes')}
        {summary.episodeCount > 0 && ` · longest ${formatSeconds(summary.longestSeconds)}`}
        {summary.percentOfObservation !== null && ` · ${summary.percentOfObservation.toFixed(0)}% of observation`}
      </Summary>
      <Notes {...props} placeholder={communication ? 'e.g., activity, partner, what ended it' : 'e.g., what ended the episode'} />
    </>
  );
};

/**
 * Choices that can be turned on and off, more than one at a time. `exclusive` is a choice that can't be combined
 * with the others: selecting it clears them, and selecting another clears it.
 */
const ChipGroup: React.FC<{ label: string; options: readonly string[]; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; exclusive?: string }> =
  ({ label, options, value, onChange, disabled, exclusive }) => {
    const toggle = (option: string) => {
      if (value.includes(option)) onChange(value.filter(v => v !== option));
      else if (option === exclusive) onChange([option]);
      // In the order the options are shown, whatever order they were tapped in.
      else onChange(options.filter(o => o !== exclusive && (o === option || value.includes(o))));
    };
    return (
      <Field label={label}>
        <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
          {options.map(option => {
            const on = value.includes(option);
            return (
              <Button
                key={option}
                type="button"
                size="sm"
                aria-pressed={on}
                variant={on ? 'default' : 'outline'}
                className={cn('h-7 min-h-11 px-2 text-xs touch-manipulation', option === exclusive && !on && 'border-green-600 text-green-700 dark:text-green-400')}
                onClick={() => toggle(option)}
                disabled={disabled}
              >
                {option}
              </Button>
            );
          })}
        </div>
      </Field>
    );
  };

export const AbcInput: React.FC<BehaviorInputProps> = (props) => {
  const { data, update, interact, disabled, isLocked } = props;
  const lists = useAbcLists();
  const [antecedents, setAntecedents] = useState<string[]>([]);
  const [behaviors, setBehaviors] = useState<string[]>([]);
  const [consequences, setConsequences] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const summary = summarizeAbc(data);
  const incidents: AbcIncident[] = summary.incidents;

  const addIncident = () => {
    const fns = [...new Set(consequences.map(c => lists.consequences.find(l => l.label === c)?.fn).filter((f): f is BehaviorFunction => !!f))];
    const incident: AbcIncident = {
      time: new Date().toISOString(),
      antecedent: joinAbcChoices(antecedents), behavior: joinAbcChoices(behaviors), consequence: joinAbcChoices(consequences),
      antecedents, behaviors, consequences,
      // `fn` (one function) is for older versions of the app.
      fn: fns[0] ?? null, fns,
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    update(current => {
      const curIncidents = summarizeAbc(current).incidents;
      return { incidents: [...curIncidents, incident], incidentCount: curIncidents.length + 1 };
    });
    setAntecedents([]); setBehaviors([]); setConsequences([]); setNote('');
  };
  const removeIncident = (index: number) => {
    update(current => {
      const curIncidents = summarizeAbc(current).incidents;
      const next = curIncidents.filter((_, i) => i !== index);
      return { incidents: next, incidentCount: next.length };
    });
  };

  return (
    <>
      <p className="text-xs text-muted-foreground">Select one or more of each, then Add Incident.</p>
      <ChipGroup label="A: Antecedent (what happened before)" options={lists.antecedents} value={antecedents} onChange={setAntecedents} disabled={disabled || isLocked} />
      <ChipGroup label="B: Behavior" options={[ABC_REPLACEMENT_BEHAVIOR, ...lists.behaviors]} value={behaviors} onChange={setBehaviors} disabled={disabled || isLocked} exclusive={ABC_REPLACEMENT_BEHAVIOR} />
      <ChipGroup label="C: Consequence (what happened after)" options={lists.consequences.map(c => c.label)} value={consequences} onChange={setConsequences} disabled={disabled || isLocked} />
      <div className="flex items-center gap-1">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="h-8 text-sm" disabled={disabled || isLocked} />
        <Button type="button" size="sm" className="h-8 min-h-11 shrink-0" onClick={(e) => interact(e, addIncident)} disabled={disabled || behaviors.length === 0}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Add Incident
        </Button>
      </div>
      {incidents.length > 0 && (
        <ol className="space-y-1 text-xs">
          {incidents.map((incident, i) => (
            <li key={i} className="flex items-start gap-1 rounded border p-1">
              <span className="text-muted-foreground shrink-0">{clockInputValue(incident.time) ? formatClockTime(new Date(incident.time)) : '—'}</span>
              <span className="flex-grow">
                {[incident.antecedent || '?', incident.behavior, incident.consequence || '?'].join(' → ')}
                {incident.note && <span className="text-muted-foreground"> · {incident.note}</span>}
              </span>
              <Button type="button" variant="ghost" size="icon" className="h-5 w-5 min-h-11 min-w-11 shrink-0" title="Remove incident" aria-label="Remove incident"
                onClick={(e) => interact(e, () => removeIncident(i))} disabled={disabled}>
                <X className="h-3 w-3" />
              </Button>
            </li>
          ))}
        </ol>
      )}
      <TimesEditor
        times={incidents.map(incident => incident.time || null)}
        rowLabel={i => `Incident ${i + 1}: ${incidents[i].behavior}`}
        onChange={next => update({ incidents: incidents.map((incident, i) => (next[i] ? { ...incident, time: next[i]! } : incident)) })}
        disabled={disabled || isLocked}
        clearable={false}
      />
      <Summary label="ABC Summary">
        {summary.incidentCount} {summary.incidentCount === 1 ? 'incident' : 'incidents'} ({summary.problemCount} problem behavior, {summary.replacementCount} replacement skill)
        {summary.replacementPercent !== null && ` · replacement ${summary.replacementPercent.toFixed(0)}%`}
      </Summary>
      {(summary.antecedents.length > 0 || summary.functions.length > 0) && (
        <p className="text-xs text-muted-foreground">
          {summary.antecedents.length > 0 && (() => {
            const top = topTied(summary.antecedents);
            return <>Most common {top.length === 1 ? 'antecedent' : 'antecedents'}: {joinWithAnd(top.map(([a]) => a))} ({top[0][1]}{top.length > 1 ? ' each' : ''}). </>;
          })()}
          {summary.functions.length > 0 && <>Possible function: {summary.functions.map(([fn, n]) => `${fn} ${n}`).join(', ')}.</>}
        </p>
      )}
      <Notes {...props} placeholder="e.g., setting, staff present" />
    </>
  );
};

// The interval setup last used for each goal on this device, so it doesn't have to be chosen every session.
// Keyed by goal id, so it is a student-linked preference (memory only while a passcode is on).
const INTERVAL_SETUPS_KEY = `${KEY_PREFIX}interval_setups`;
const INTERVAL_CUE_KEY = `${KEY_PREFIX}interval_cue`;

function readStored<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}
function readIntervalSetups(): Record<string, IntervalSetup> {
  try {
    const value = readStudentLinkedPref(INTERVAL_SETUPS_KEY);
    const parsed: unknown = value ? JSON.parse(value) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, IntervalSetup> : {};
  } catch {
    return {};
  }
}
function writeStored(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or unavailable: the setting just isn't remembered.
  }
}

/** A short beep and a vibration (where supported) at the end of each interval. */
function useIntervalCue() {
  const audioRef = useRef<AudioContext | null>(null);
  useEffect(() => {
    return () => {
      void audioRef.current?.close();
      audioRef.current = null;
    };
  }, []);
  // The audio context has to be created by a tap (iPad), so this is called when the timer is started.
  const prepare = () => {
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!audioRef.current && Ctx) audioRef.current = new Ctx();
      void audioRef.current?.resume();
    } catch {
      audioRef.current = null;
    }
  };
  const cue = () => {
    navigator.vibrate?.(200);
    const ctx = audioRef.current;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  };
  return { prepare, cue };
}

export const IntervalInput: React.FC<BehaviorInputProps & { defaultSetup?: Partial<IntervalSetup> }> = (props) => {
  const { data, update, interact, disabled, isLocked, goalId, defaultSetup } = props;
  // The setup last used for this goal on this device, else the goal type's own (a custom interval type), else the default.
  const [rememberedOnDevice, setRemembered] = useState<Partial<IntervalSetup>>({});
  const remembered = { ...defaultSetup, ...rememberedOnDevice };
  const [cueOn, setCueOn] = useState(false);
  const { prepare, cue } = useIntervalCue();

  useEffect(() => {
    if (goalId) setRemembered(readIntervalSetups()[goalId] ?? {});
    setCueOn(readStored(INTERVAL_CUE_KEY, false));
  }, [goalId]);

  const summary = summarizeIntervals(data, Date.now(), remembered);
  const { method, intervalSeconds, intervalCount } = summary;
  useTicker(summary.running, 250);

  // Cue when the timer moves into the next interval, and when the last one ends (not when it's stopped).
  const lastIntervalRef = useRef<number | null>(summary.currentInterval);
  useEffect(() => {
    const previous = lastIntervalRef.current;
    lastIntervalRef.current = summary.currentInterval;
    if (cueOn && summary.timerStarted && previous !== null && previous !== summary.currentInterval) cue();
  });

  // The count being typed: it is applied when entered (Enter, or leaving the field), not on each keystroke. Typing "12"
  // over 10 used to pass through "1" and drop the scored intervals 2-10 for good (the trial grid had the same bug).
  const [typedCount, setTypedCount] = useState<string | null>(null);
  const setupFields = { method, intervalSeconds, intervalCount };
  const changeSetup = (fields: Partial<IntervalSetup>) => {
    const next = { ...setupFields, ...fields };
    if (goalId) writeStudentLinkedPref(INTERVAL_SETUPS_KEY, JSON.stringify({ ...readIntervalSetups(), [goalId]: next }));
    setRemembered(next);
    update(current => {
      const curIntervals = summarizeIntervals(current, Date.now(), next).intervals;
      return { ...next, intervals: curIntervals.slice(0, next.intervalCount) };
    });
  };
  const applyTypedCount = () => {
    if (typedCount === null) return;
    const count = Math.round(Number(typedCount));
    setTypedCount(null);
    // A cleared or out-of-range entry leaves the count as it was.
    if (typedCount.trim() !== '' && count >= 1 && count <= MAX_INTERVALS && count !== intervalCount) changeSetup({ intervalCount: count });
  };
  // Every change also stores the setup in use, so the saved session records it.
  const cycle = (value: boolean | null) => (value === null ? true : value === true ? false : null);
  const cycleInterval = (index: number) => {
    update(current => {
      const curIntervals = summarizeIntervals(current, Date.now(), remembered).intervals;
      const intervals = Array.from({ length: Math.max(curIntervals.length, index + 1) }, (_, i) => curIntervals[i] ?? null);
      intervals[index] = cycle(intervals[index]);
      return { ...setupFields, intervals };
    });
  };

  const setupLocked = disabled || isLocked || summary.running;
  const methodInfo = INTERVAL_METHODS.find(m => m.value === method)!;

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Method">
          <Select value={method} onValueChange={(v) => changeSetup({ method: v as IntervalSetup['method'] })} disabled={setupLocked}>
            <SelectTrigger className="h-8 text-sm w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              {INTERVAL_METHODS.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Interval">
          <Select value={String(intervalSeconds)} onValueChange={(v) => changeSetup({ intervalSeconds: Number(v) })} disabled={setupLocked}>
            <SelectTrigger className="h-8 text-sm w-24"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Array.from(new Set([...INTERVAL_LENGTHS_SECONDS, intervalSeconds])).sort((a, b) => a - b).map(seconds => (
                <SelectItem key={seconds} value={String(seconds)}>{seconds < 60 ? `${seconds} s` : `${seconds / 60} min`}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Intervals">
          <Input
            type="number"
            min="1"
            max={MAX_INTERVALS}
            inputMode="numeric"
            value={typedCount ?? intervalCount}
            onChange={(e) => setTypedCount(e.target.value)}
            onBlur={applyTypedCount}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyTypedCount(); } }}
            className="h-8 text-sm w-20"
            disabled={setupLocked}
          />
        </Field>
      </div>
      <p className="text-[11px] text-muted-foreground">{methodInfo.hint} Observation: {formatSeconds(intervalSeconds * intervalCount)}.</p>

      <Field label="Interval Timer">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            className={cn('h-10 min-w-[8rem] touch-manipulation', summary.running && 'bg-destructive text-destructive-foreground hover:bg-destructive/90')}
            onClick={(e) => interact(e, () => {
              if (summary.running) return update({ ...setupFields, timerStartedAt: null });
              prepare();
              const now = Date.now();
              update({ ...setupFields, timerStartedAt: now, startedAt: new Date(now).toISOString() });
            })}
            disabled={disabled}
          >
            {summary.running ? <><Square className="mr-2 h-4 w-4" /> Stop</> : <><Play className="mr-2 h-4 w-4" /> {summary.timerStarted ? 'Restart' : 'Start'} Timer</>}
          </Button>
          <span className="text-sm font-medium" aria-live="polite">
            {summary.running
              ? `Interval ${summary.currentInterval! + 1} of ${intervalCount} · ${formatSeconds(summary.secondsLeftInInterval!)} left`
              : summary.timerStarted ? 'Observation complete' : ''}
          </span>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground ml-auto">
            <Switch
              checked={cueOn}
              disabled={disabled || isLocked}
              onCheckedChange={(on) => { setCueOn(on); writeStored(INTERVAL_CUE_KEY, on); if (on) prepare(); }}
              aria-label="Beep at each interval"
            />
            Beep at each interval
          </label>
        </div>
      </Field>

      <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Intervals">
        {Array.from({ length: intervalCount }, (_, i) => {
          const value = summary.intervals[i] ?? null;
          return (
            <Button
              key={i}
              type="button"
              variant="outline"
              className={cn(
                'h-11 p-0 flex flex-col gap-0 touch-manipulation',
                value === true && 'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground',
                value === false && 'bg-muted text-muted-foreground',
                summary.currentInterval === i && 'ring-2 ring-amber-500 ring-offset-1',
              )}
              title={`Interval ${i + 1}: tap to mark + (behavior), again for − (not seen), again to clear`}
              aria-label={`Interval ${i + 1}: ${value === true ? 'behavior seen' : value === false ? 'not seen' : 'not scored'}`}
              onClick={(e) => interact(e, () => cycleInterval(i))}
              disabled={disabled}
            >
              <span className="text-[10px] leading-none opacity-70">{i + 1}</span>
              <span className="text-lg leading-none font-bold">{value === true ? '+' : value === false ? '−' : ''}</span>
            </Button>
          );
        })}
      </div>
      <p className="text-[11px] text-muted-foreground">Tap an interval for + (behavior seen), again for − (not seen), again to clear.</p>
      <Summary label="Interval Summary">
        {summary.scored === 0
          ? 'No intervals scored yet'
          : `+ in ${summary.occurred} of ${summary.scored} scored intervals (${summary.percent!.toFixed(0)}%)`}
      </Summary>
      <Notes {...props} placeholder="e.g., activity, setting, behavior definition" />
    </>
  );
};

export const LatencyInput: React.FC<BehaviorInputProps> = (props) => {
  const { data, update, interact, disabled, isLocked, communication } = props;
  const [manualSeconds, setManualSeconds] = useState('');
  const summary = summarizeLatency(data);
  useTicker(summary.timing, 100);

  const trialTimes = alignTimes(data.trialTimes, summary.latencies.length);
  // A timed trial is dated by its cue; one added by hand has no known time.
  const recordTimed = (responded: boolean) =>
    update(current => {
      const curSummary = summarizeLatency(current);
      if (!curSummary.timing) return current;
      const curTimes = alignTimes(current.trialTimes, curSummary.latencies.length);
      const cueAt = current.cueGivenAt ? Number(current.cueGivenAt) : null;
      return {
        latencies: [...curSummary.latencies, responded ? Math.round(curSummary.timingSeconds * 10) / 10 : null],
        trialTimes: [...curTimes, cueAt ? new Date(cueAt).toISOString() : null],
        cueGivenAt: null,
      };
    });
  const addManual = () => {
    const seconds = Number(manualSeconds);
    if (seconds >= 0 && manualSeconds !== '') {
      const rounded = Math.round(seconds * 10) / 10;
      update(current => {
        const curSummary = summarizeLatency(current);
        const curTimes = alignTimes(current.trialTimes, curSummary.latencies.length);
        return {
          latencies: [...curSummary.latencies, rounded],
          trialTimes: [...curTimes, null],
        };
      });
      setManualSeconds('');
    }
  };

  return (
    <>
      <Field label={communication ? 'Response Timer' : 'Latency Timer'}>
        {summary.timing ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              className="h-12 min-w-[9rem] text-base touch-manipulation bg-green-600 text-white hover:bg-green-700"
              onClick={(e) => interact(e, () => recordTimed(true))}
              disabled={disabled}
            >
              <Check className="mr-2 h-4 w-4" /> Responded {formatLatency(summary.timingSeconds)}
            </Button>
            <Button type="button" variant="outline" className="h-12 touch-manipulation" onClick={(e) => interact(e, () => recordTimed(false))} disabled={disabled}>
              <Ban className="mr-2 h-4 w-4" /> No Response
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-8 min-h-11" title="Cancel this trial without recording it"
              onClick={(e) => interact(e, () => update({ cueGivenAt: null }))} disabled={disabled}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              className="h-12 min-w-[9rem] text-base touch-manipulation"
              onClick={(e) => interact(e, () => update({ cueGivenAt: Date.now() }))}
              disabled={disabled}
            >
              <Play className="mr-2 h-4 w-4" /> Cue Given
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-9 w-9 min-h-11 min-w-11"
              title="Remove the last trial"
              aria-label="Remove the last trial"
              onClick={(e) => interact(e, () => update(current => {
                const curSummary = summarizeLatency(current);
                if (curSummary.latencies.length === 0) return current;
                const curTimes = alignTimes(current.trialTimes, curSummary.latencies.length);
                return { latencies: curSummary.latencies.slice(0, -1), trialTimes: curTimes.slice(0, -1) };
              }))}
              disabled={disabled || summary.latencies.length === 0}
            >
              <Undo2 className="h-4 w-4" />
            </Button>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">Tap Cue Given when you {communication ? 'ask the question or give the prompt' : 'give the direction'}, then Responded when the student starts to respond.</p>
      </Field>
      {summary.latencies.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {summary.latencies.map((seconds, i) => (
            <span key={i} className={cn('rounded border px-1.5 py-0.5 text-xs', seconds === null && 'text-muted-foreground')}>
              #{i + 1} {seconds === null ? 'no response' : formatLatency(seconds)}
            </span>
          ))}
        </div>
      )}
      <TimesEditor times={trialTimes} rowLabel={i => `Trial ${i + 1} cue`} onChange={next => update({ trialTimes: next })} disabled={disabled || isLocked} />
      <Field label="Add a Trial by Hand (seconds)">
        <div className="flex items-center gap-1">
          <Input
            type="number"
            min="0"
            inputMode="decimal"
            value={manualSeconds}
            onChange={(e) => setManualSeconds(e.target.value)}
            placeholder="e.g., 12"
            className="h-8 text-sm w-24"
            disabled={disabled || isLocked}
          />
          <Button type="button" variant="outline" size="sm" className="h-8 min-h-11" onClick={(e) => interact(e, addManual)} disabled={disabled || manualSeconds === '' || !(Number(manualSeconds) >= 0)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Add
          </Button>
        </div>
      </Field>
      <Summary label={communication ? 'Response Time' : 'Latency'}>
        {summary.averageSeconds === null
          ? `${summary.trialCount} ${summary.trialCount === 1 ? 'trial' : 'trials'}${summary.noResponseCount ? `, ${summary.noResponseCount} with no response` : ''}`
          : <>
              Average {formatLatency(summary.averageSeconds)} · median {formatLatency(summary.medianSeconds!)} · range {formatLatency(summary.shortestSeconds!)}–{formatLatency(summary.longestSeconds!)}
              {` · ${summary.trialCount} ${summary.trialCount === 1 ? 'trial' : 'trials'}`}
              {summary.noResponseCount > 0 && `, ${summary.noResponseCount} with no response`}
            </>}
      </Summary>
      <Notes {...props} placeholder={communication ? 'e.g., type of question, wait time, supports given' : 'e.g., type of direction, supports given'} />
    </>
  );
};
