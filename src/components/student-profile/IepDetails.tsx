'use client';

import React, { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useStudentData } from '@/hooks/use-student-data';
import { daysUntil, serviceLines } from '@/lib/student-overview';
import type { ServicePer, ServiceRequirement, ServiceType, Student, StudentIep } from '@/lib/types';
import { SERVICE_TYPE_LABELS, SERVICE_TYPES } from '@/lib/types';
import { cn } from '@/lib/utils';

// A student's IEP details: the badge saying how soon an IEP date is due, and the Edit IEP Details dialog where the
// IEP dates and required service minutes are set (saved with the student). The profile shows them in ProfileGlance.

export function DueBadge({ date }: { date: string }) {
  const days = daysUntil(date);
  // A date that can't be read gets no badge rather than "In NaN days".
  if (!Number.isFinite(days)) return null;
  const text = days < 0 ? `Overdue by ${-days} day${days === -1 ? '' : 's'}` : days === 0 ? 'Due today' : `In ${days} day${days === 1 ? '' : 's'}`;
  const tone = days < 0 ? 'border-red-500/50 bg-red-500/15 text-red-700 dark:text-red-300' : days <= 30 ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'border-border bg-muted/50 text-muted-foreground';
  return <span className={cn('inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold', tone)}>{text}</span>;
}

/** Edit IEP Details: the student's IEP dates and the service minutes the IEP requires. */
export function IepDetailsDialog({ student, onClose }: { student: Student; onClose: () => void }) {
  const { updateStudent } = useStudentData();
  const [form, setForm] = useState<StudentIep>({ servicePer: 'week', ...student.iep });
  const [rows, setRows] = useState<ServiceRequirement[]>(() => {
    const initial = serviceLines(student.iep);
    return initial.length > 0 ? initial : [{ type: 'related', minutes: 0, per: 'week' }];
  });
  const [saving, setSaving] = useState(false);
  const set = (change: Partial<StudentIep>) => setForm(prev => ({ ...prev, ...change }));
  const setRow = (index: number, change: Partial<ServiceRequirement>) =>
    setRows(prev => prev.map((row, i) => (i === index ? { ...row, ...change } : row)));
  const unusedTypes = SERVICE_TYPES.filter(t => !rows.some(r => r.type === t));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const services = rows
      .filter(row => row.minutes > 0)
      .map(row => ({ type: row.type, minutes: Math.round(row.minutes), per: row.per }));
    const first = services[0];
    const iep: StudentIep = {
      ...(form.iepDate ? { iepDate: form.iepDate } : {}),
      ...(form.annualReviewDate ? { annualReviewDate: form.annualReviewDate } : {}),
      ...(form.reevaluationDate ? { reevaluationDate: form.reevaluationDate } : {}),
      // The per-type lines are the record; the legacy fields mirror the first line so an older build
      // reading the same data still shows the primary requirement.
      ...(first ? { serviceMinutes: first.minutes, servicePer: first.per } : {}),
      ...(services.length > 0 ? { services } : {}),
    };
    let saved = false;
    try {
      saved = await updateStudent(student.id, { iep });
    } finally {
      setSaving(false);
    }
    // Not saved (the storage error was shown): stays open with the dates and service lines entered.
    if (saved) onClose();
  };

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      {/* Wide enough for three date fields side by side on iPad. Safari draws date fields at their own width
          unless they are blocks without the native look, so they're kept to their column that way. */}
      <DialogContent className="sm:max-w-3xl">
        <form onSubmit={save} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5 text-primary" aria-hidden />IEP Details: {student.name}</DialogTitle>
            <DialogDescription>Dates from the student&apos;s IEP and the service minutes it requires. Leave any blank.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-3 [&_input]:block [&_input]:w-full [&_input]:min-w-0 [&_input]:appearance-none [&_input::-webkit-date-and-time-value]:text-left">
            <div className="space-y-1">
              <Label htmlFor="iep-date" className="whitespace-nowrap">IEP date</Label>
              <Input id="iep-date" type="date" value={form.iepDate ?? ''} onChange={e => set({ iepDate: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="iep-annual" className="whitespace-nowrap">Annual review due</Label>
              <Input id="iep-annual" type="date" value={form.annualReviewDate ?? ''} onChange={e => set({ annualReviewDate: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="iep-reeval" className="whitespace-nowrap">Re-evaluation due</Label>
              <Input id="iep-reeval" type="date" value={form.reevaluationDate ?? ''} onChange={e => set({ reevaluationDate: e.target.value })} />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Service minutes required</Label>
            {rows.map((row, index) => (
              <div key={row.type} className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor={`iep-type-${index}`} className="sr-only">Service type</Label>
                  <Select value={row.type} onValueChange={v => setRow(index, { type: v as ServiceType })}>
                    <SelectTrigger id={`iep-type-${index}`} className="w-44"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {SERVICE_TYPES
                        .filter(t => t === row.type || !rows.some(r => r.type === t))
                        .map(t => <SelectItem key={t} value={t}>{SERVICE_TYPE_LABELS[t]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`iep-minutes-${index}`} className="sr-only">Minutes</Label>
                  <Input id={`iep-minutes-${index}`} type="number" min="0" step="5" className="w-32" placeholder="e.g., 60"
                    value={row.minutes || ''} onChange={e => setRow(index, { minutes: e.target.value === '' ? 0 : Number(e.target.value) })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`iep-per-${index}`} className="sr-only">Per</Label>
                  <Select value={row.per} onValueChange={v => setRow(index, { per: v as ServicePer })}>
                    <SelectTrigger id={`iep-per-${index}`} className="w-40"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="week">Week</SelectItem>
                      <SelectItem value="month">Month</SelectItem>
                      <SelectItem value="year">School year</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => setRows(prev => prev.filter((_, i) => i !== index))}>
                  Remove
                </Button>
              </div>
            ))}
            {unusedTypes.length > 0 && (
              <Button type="button" variant="outline" size="sm"
                onClick={() => setRows(prev => [...prev, { type: unusedTypes[0], minutes: 0, per: prev[0]?.per ?? 'week' }])}>
                Add service type
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Minutes delivered come from each session&apos;s start and end times in Data Entry. Missed sessions don&apos;t count.
          </p>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
