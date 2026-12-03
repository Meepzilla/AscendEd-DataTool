'use client';

import React, { useMemo, useState } from 'react';
import { Copy, Search, StickyNote } from 'lucide-react';
import type { Goal, SessionData } from '@/lib/types';
import { formatDateOnly } from '@/lib/helpers';
import { fillNameBlanks } from '@/lib/goal-blanks';
import { collectSessionNotes, formatSessionTime, goalsWithNotes, notesAsText, type NotesFilter } from '@/lib/report-notes';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';

// The Reports Notes tab: every note in the date range (General Notes, each goal's notes, notes on missed sessions),
// newest first, with a choice of which notes to show, a search, and Copy notes.

const NOTES_FILTER_ALL = 'ALL';
const NOTES_FILTER_GENERAL = 'GENERAL';

/** The Select's value for a filter, and back. */
const notesFilterValue = (filter: NotesFilter) =>
  filter === 'all' ? NOTES_FILTER_ALL : filter === 'general' ? NOTES_FILTER_GENERAL : filter.goalId;
const filterFromValue = (value: string): NotesFilter =>
  value === NOTES_FILTER_ALL ? 'all' : value === NOTES_FILTER_GENERAL ? 'general' : { goalId: value };

interface SessionNotesCardProps {
  /** Every session in the date range, missed sessions included. */
  sessions: SessionData[];
  /** The student's goals, archived ones too (a note on an archived goal still shows). */
  goals: Goal[];
  studentName?: string;
  filter: NotesFilter;
  onFilterChange: (filter: NotesFilter) => void;
}

export default function SessionNotesCard({ sessions, goals, studentName, filter, onFilterChange }: SessionNotesCardProps) {
  const { toast } = useToast();
  const [query, setQuery] = useState('');

  const notedGoals = useMemo(() => goalsWithNotes(sessions, goals), [sessions, goals]);
  // A goal chosen elsewhere (View notes, the page's goal filter) that has no notes in this range still shows
  // in the list, so the choice reads correctly.
  const chosenGoal = typeof filter === 'object' ? goals.find(g => g.id === filter.goalId) : undefined;
  const goalChoices = chosenGoal && !notedGoals.includes(chosenGoal) ? [...notedGoals, chosenGoal] : notedGoals;

  const entries = useMemo(() => collectSessionNotes(sessions, goals, filter, query), [sessions, goals, filter, query]);
  const noteCount = entries.reduce((n, e) => n + (e.general ? 1 : 0) + e.goals.length, 0);

  const copy = async () => {
    if (!entries.length) return;
    const ok = window.confirm(
      `These notes are about ${studentName || 'this student'} and are plain text once they leave the app. ` +
        'Paste them only somewhere your district approves for student records. Continue?',
    );
    if (!ok) return;
    try {
      await navigator.clipboard.writeText(notesAsText(entries));
      toast({ title: 'Notes copied', description: 'Paste them into a progress report or IEP draft.' });
    } catch {
      toast({ title: "Couldn't copy", description: 'Select the text and copy it instead.', variant: 'destructive' });
    }
  };

  const showing = filter === 'all' ? 'notes' : filter === 'general' ? 'General Notes' : `notes for ${chosenGoal ? fillNameBlanks(chosenGoal) : 'this goal'}`;

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div>
          <CardTitle className="flex items-center gap-2"><StickyNote className="h-5 w-5" aria-hidden />Session Notes</CardTitle>
          <CardDescription className="mt-1">
            General Notes and each goal&apos;s notes from every session in the date range, newest first. Sessions without notes aren&apos;t listed.
          </CardDescription>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Select value={notesFilterValue(filter)} onValueChange={v => onFilterChange(filterFromValue(v))}>
            <SelectTrigger className="w-full sm:w-[260px]" aria-label="Show notes">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOTES_FILTER_ALL}>All notes</SelectItem>
              <SelectItem value={NOTES_FILTER_GENERAL}>General Notes only</SelectItem>
              {goalChoices.map(g => (
                <SelectItem key={g.id} value={g.id}>{fillNameBlanks(g)}{g.isArchived ? ' (archived)' : ''}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search notes"
              aria-label="Search notes"
              className="pl-8"
            />
          </div>
          <Button type="button" variant="outline" size="sm" className="min-h-10 sm:ml-auto" onClick={copy} disabled={!entries.length}>
            <Copy className="mr-1.5 h-4 w-4" aria-hidden />
            Copy notes
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {query.trim()
              ? `No ${showing} contain “${query.trim()}” in this date range.`
              : `No ${showing} were written in this date range.`}
          </p>
        ) : (
          <>
            <p className="mb-3 text-xs text-muted-foreground" aria-live="polite">
              {noteCount} {noteCount === 1 ? 'note' : 'notes'} in {entries.length} {entries.length === 1 ? 'session' : 'sessions'}
            </p>
            <ol className="space-y-3">
              {entries.map(e => (
                <li key={e.sessionId} className="rounded-md border p-3">
                  <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
                    <span>{formatDateOnly(e.date)}</span>
                    {e.time && <span className="font-normal text-muted-foreground">{formatSessionTime(e.time)}</span>}
                    {e.missedReason && (
                      <span className="rounded-full border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                        Missed · {e.missedReason}
                      </span>
                    )}
                  </div>
                  <dl className="space-y-1.5 text-sm">
                    {e.general && (
                      <div>
                        <dt className="text-xs font-medium text-muted-foreground">{e.missedReason ? 'Note' : 'General Notes'}</dt>
                        <dd className="whitespace-pre-wrap break-words">{e.general}</dd>
                      </div>
                    )}
                    {e.goals.map(g => (
                      <div key={g.goalId}>
                        <dt className="text-xs font-medium text-muted-foreground">{g.goalName}</dt>
                        <dd className="whitespace-pre-wrap break-words">{g.text}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ol>
          </>
        )}
      </CardContent>
    </Card>
  );
}
