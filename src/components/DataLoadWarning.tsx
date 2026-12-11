import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A load problem (a list that couldn't be read, or couldn't be opened just now) shown above a page that still
 * shows everything that could be read. The toast at load says what to do about it.
 */
export function DataLoadWarning({ error, compact = false, className }: { error: Error | null; compact?: boolean; className?: string }) {
  if (!error) return null;
  return (
    <p role="status" className={cn('flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 text-destructive', compact ? 'p-2 text-xs' : 'p-3 text-sm', className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
      <span>{compact ? 'Some saved data could not be read.' : `${error.message} Everything that could be read is shown.`}</span>
    </p>
  );
}
