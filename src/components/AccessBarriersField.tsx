'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import { ACCESS_BARRIERS, cleanBarriers, type AccessBarrier } from '@/lib/communication-trials';

// Access barriers seen in a session, as toggles. Saved on the session, apart from every goal's data, so a barrier
// is shown beside the results and never changes a score.

interface Props {
  value: AccessBarrier[] | undefined;
  onChange: (next: AccessBarrier[] | undefined) => void;
  disabled?: boolean;
  idSuffix: string;
}

export default function AccessBarriersField({ value, onChange, disabled, idSuffix }: Props) {
  const selected = new Set(cleanBarriers(value));
  const toggle = (id: AccessBarrier) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    const list = cleanBarriers([...next]);
    onChange(list.length ? list : undefined);
  };
  return (
    <div role="group" aria-labelledby={`barriers-label-${idSuffix}`} className="space-y-1">
      <p id={`barriers-label-${idSuffix}`} className="text-sm font-medium">Access barriers</p>
      <p className="text-xs text-muted-foreground">Kept with the session and shown beside results. Never part of a score.</p>
      <div className="flex flex-wrap gap-1.5">
        {ACCESS_BARRIERS.map(b => {
          const on = selected.has(b.id);
          return (
            <button key={b.id} type="button" aria-pressed={on} disabled={disabled} onClick={() => toggle(b.id)}
              className={cn('min-h-10 rounded-md border px-3 text-sm touch-manipulation disabled:opacity-50',
                on ? 'border-primary bg-primary/15 font-semibold text-foreground' : 'border-input bg-background text-muted-foreground hover:text-foreground')}>
              {b.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
