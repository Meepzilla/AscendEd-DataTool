'use client';

import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useStudentData } from '@/hooks/use-student-data';
import { generateUUID } from '@/lib/helpers';
import { CORE_COMM_MODES, MAX_EXTRA_MODES, MAX_MODE_LABEL, cleanModeLegend } from '@/lib/communication-trials';
import type { Student } from '@/lib/types';

// A student's communication mode legend: their own label for each of the eight core modes (blank keeps the core
// label), and modes added for them. The core modes can be relabeled but never removed or hidden, so every mode stays
// available in Data Entry.

export default function ModeLegendEditor({ student }: { student: Student }) {
  const { updateStudent } = useStudentData();
  const [labels, setLabels] = useState<Partial<Record<string, string>>>(() => ({ ...(student.commModes?.labels ?? {}) }));
  const [extra, setExtra] = useState(() => [...(student.commModes?.extra ?? [])]);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await updateStudent(student.id, { commModes: cleanModeLegend(labels, extra) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-lg font-medium border-b pb-2 mb-1">Communication Modes</h3>
        <p className="text-xs text-muted-foreground">
          Used by Communication Trials goals. Give a mode this student&apos;s own name (for example, AAC → the device and
          page set) or add a mode. Every mode always stays available.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {CORE_COMM_MODES.map(m => (
          <div key={m.id} className="space-y-0.5">
            <label htmlFor={`mode-${student.id}-${m.id}`} className="text-xs font-medium">{m.label}</label>
            <Input id={`mode-${student.id}-${m.id}`} value={labels[m.id] ?? ''} placeholder={m.label} maxLength={MAX_MODE_LABEL}
              onChange={e => setLabels(prev => ({ ...prev, [m.id]: e.target.value }))} />
          </div>
        ))}
      </div>
      <div className="space-y-1">
        <p className="text-xs font-medium">Added modes</p>
        {extra.map((m, i) => (
          <div key={m.id} className="flex items-center gap-2">
            <Input aria-label={`Added mode ${i + 1}`} value={m.label} maxLength={MAX_MODE_LABEL}
              onChange={e => setExtra(prev => prev.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label={`Remove added mode ${i + 1}`}
              onClick={() => setExtra(prev => prev.filter((_, j) => j !== i))}>
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        ))}
        {extra.length < MAX_EXTRA_MODES && (
          <Button type="button" variant="outline" size="sm" onClick={() => setExtra(prev => [...prev, { id: `mode-${generateUUID()}`, label: '' }])}>
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add a mode
          </Button>
        )}
      </div>
      <Button type="button" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save Modes'}</Button>
    </div>
  );
}
