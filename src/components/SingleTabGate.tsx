'use client';

import React from 'react';
import Link from 'next/link';
import { Layers } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useSingleTab } from '@/hooks/use-single-tab';
import type { SingleTabScope } from '@/lib/single-tab';

interface SingleTabGateProps {
  scope: SingleTabScope;
  /** Short screen name shown in the blocked notice (e.g. "Data Entry" or "Passcode Protection"). */
  title: string;
  /** Plain explanation of why only one tab can edit this screen at a time. */
  description: string;
  /** Show a "Go to Dashboard" link (useful for full-page screens like Data Entry). */
  showDashboardLink?: boolean;
  children: React.ReactNode;
}

/**
 * Guards a screen so it is open in only one browser tab at a time when "One Tab at a Time" is enabled
 * in Settings. When the setting is off (the default), renders `children` directly.
 */
export default function SingleTabGate({
  scope,
  title,
  description,
  showDashboardLink = false,
  children,
}: SingleTabGateProps) {
  const { status, takeOver } = useSingleTab(scope);

  if (status === 'active') return <>{children}</>;
  if (status === 'checking') return null;

  return (
    <Card className="border-amber-500/40 bg-amber-500/5" role="status" aria-live="polite">
      <CardHeader>
        <div className="flex items-center gap-3">
          <Layers className="h-6 w-6 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden />
          <div>
            <CardTitle>{title} is open in another tab</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button type="button" onClick={takeOver}>
          Use this tab instead
        </Button>
        {showDashboardLink && (
          <Button type="button" variant="outline" asChild>
            <Link href="/dashboard">Go to Dashboard</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
