'use client';

import React, { useMemo, useState } from 'react';
import { Calendar, Check, ChevronDown, Copy, History, RotateCcw, ScrollText, Search, Sparkles, Tag, TrendingUp, Wrench, X } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { APP_NAME } from '@/lib/appConstants';
import { CHANGELOG } from '@/data/changelog';
import {
  CATEGORY_LABELS, changelogCategoryCounts, filterChangelog, formatReleaseDate,
  type ChangelogCategory, type ChangelogRelease,
} from '@/lib/changelog';
import { cn } from '@/lib/utils';

// What's New: the app's release history, newest first (src/data/changelog.ts). The banner names the version this
// device runs; the filters narrow the list to Added, Improved or Fixed changes, and the search box to any word,
// version or date. Each change is one line; its details show for the newest releases and for any search, and
// can be opened on older ones, so the list stays easy to scan.

type Filter = 'all' | ChangelogCategory;

/** Releases shown before "Show older releases" (all of them while filtering). */
const INITIAL_RELEASES = 8;
/** The newest release opens with its details showing; older ones list their changes one line each. */
const OPEN_RELEASES = 1;

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || CHANGELOG[0]?.version || '';
const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID;

const CATEGORY_STYLE: Record<ChangelogCategory, { badge: string; icon: React.ElementType }> = {
  added: { badge: 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', icon: Sparkles },
  improved: { badge: 'border-sky-600/40 bg-sky-500/10 text-sky-700 dark:text-sky-300', icon: TrendingUp },
  fixed: { badge: 'border-amber-600/40 bg-amber-500/10 text-amber-700 dark:text-amber-300', icon: Wrench },
};

function CategoryBadge({ category }: { category: ChangelogCategory }) {
  return (
    <span className={cn('mt-px inline-flex h-fit w-[4.75rem] shrink-0 self-start justify-center rounded-full border px-2 py-0.5 text-xs font-semibold', CATEGORY_STYLE[category].badge)}>
      {CATEGORY_LABELS[category]}
    </span>
  );
}

function ReleaseCard({ release, isCurrent, detailsShown, onToggleDetails }: {
  release: ChangelogRelease;
  isCurrent: boolean;
  detailsShown: boolean;
  onToggleDetails: () => void;
}) {
  const headingId = `release-${release.version.replace(/\./g, '-')}`;
  const hasDetails = release.changes.some(c => c.detail);
  return (
    <article aria-labelledby={headingId} className={cn('rounded-lg border bg-card p-4 sm:p-5', isCurrent && 'border-primary/60')}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('rounded-md border px-2 py-0.5 font-mono text-sm font-semibold', isCurrent ? 'border-primary bg-primary text-primary-foreground' : 'text-foreground')}>
            v{release.version}
          </span>
          {isCurrent && <span className="text-xs font-semibold uppercase tracking-wide text-primary">Current version</span>}
          <h2 id={headingId} className="text-lg font-semibold leading-snug">{release.title}</h2>
        </div>
        <time dateTime={release.date} className="text-sm text-muted-foreground">{formatReleaseDate(release.date)}</time>
      </div>
      <p className="mt-1.5 text-sm text-muted-foreground">{release.summary}</p>
      <ul className="mt-3 space-y-3">
        {release.changes.map((item, i) => (
          <li key={i} className="flex gap-3">
            <CategoryBadge category={item.category} />
            <div className="min-w-0">
              <p className="text-sm font-medium leading-snug">{item.summary}</p>
              {detailsShown && item.detail && <p className="mt-0.5 text-sm text-muted-foreground">{item.detail}</p>}
            </div>
          </li>
        ))}
      </ul>
      {hasDetails && (
        <Button type="button" variant="link" size="sm" className="mt-1 h-auto px-0 py-1" onClick={onToggleDetails} aria-expanded={detailsShown}>
          <ChevronDown className={cn('mr-1 h-4 w-4 transition-transform', detailsShown && 'rotate-180')} aria-hidden />
          {detailsShown ? 'Hide details' : 'Show details'}
        </Button>
      )}
    </article>
  );
}

export default function ChangelogPage() {
  const { toast } = useToast();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  // Releases whose details were opened or closed by hand (otherwise the default above applies).
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);

  const current = CHANGELOG.find(r => r.version === APP_VERSION) ?? CHANGELOG[0];
  const counts = useMemo(() => changelogCategoryCounts(CHANGELOG), []);
  const filtered = useMemo(() => filterChangelog(CHANGELOG, query, filter), [query, filter]);
  const filtering = filter !== 'all' || query.trim() !== '';
  const shown = filtering || showAll ? filtered : filtered.slice(0, INITIAL_RELEASES);
  const hidden = filtered.length - shown.length;

  const detailsShown = (release: ChangelogRelease, index: number) =>
    toggled[release.version] ?? (query.trim() !== '' || index < OPEN_RELEASES);

  const copyVersion = async () => {
    const standalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;
    const text = `${APP_NAME} v${APP_VERSION}${BUILD_ID ? ` (build ${BUILD_ID})` : ''}${current ? `, released ${formatReleaseDate(current.date)}` : ''} · ${standalone ? 'Installed app' : 'Browser'}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast({ title: 'Version copied', description: text });
    } catch {
      toast({ title: 'Version', description: text });
    }
  };

  const filters: { value: Filter; label: string; count: number; icon: React.ElementType }[] = [
    { value: 'all', label: 'All', count: counts.total, icon: Tag },
    { value: 'added', label: CATEGORY_LABELS.added, count: counts.added, icon: CATEGORY_STYLE.added.icon },
    { value: 'improved', label: CATEGORY_LABELS.improved, count: counts.improved, icon: CATEGORY_STYLE.improved.icon },
    { value: 'fixed', label: CATEGORY_LABELS.fixed, count: counts.fixed, icon: CATEGORY_STYLE.fixed.icon },
  ];

  return (
    <div className="space-y-6">
      <Card className="shadow-lg">
        <CardHeader>
          <div className="flex items-center gap-3">
            <ScrollText className="h-10 w-10 shrink-0 text-primary" aria-hidden />
            <div>
              <CardTitle role="heading" aria-level={1} className="text-3xl font-bold">What&apos;s New</CardTitle>
              <CardDescription>Every release of {APP_NAME}: what was added, improved and fixed.</CardDescription>
            </div>
          </div>
        </CardHeader>
        {current && (
          <CardContent className="space-y-3" aria-label="Current version">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="font-semibold">{APP_NAME}</span>
              <span className="rounded-md bg-primary px-2 py-0.5 font-mono text-sm font-semibold text-primary-foreground">v{APP_VERSION}</span>
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Current version</span>
              <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                <Calendar className="h-3.5 w-3.5" aria-hidden />Released {formatReleaseDate(current.date)}
              </span>
              <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                <History className="h-3.5 w-3.5" aria-hidden />{CHANGELOG.length} releases · {counts.total} changes
              </span>
            </div>
            <p className="text-sm"><strong>{current.title}:</strong> {current.summary}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyVersion()}>
              {copied ? <Check className="mr-2 h-4 w-4" aria-hidden /> : <Copy className="mr-2 h-4 w-4" aria-hidden />}
              {copied ? 'Copied' : 'Copy Version Info'}
            </Button>
          </CardContent>
        )}
      </Card>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between" role="search" aria-label="Filter What's New">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show changes of one kind">
          {filters.map(f => (
            <Button key={f.value} type="button" size="sm" variant={filter === f.value ? 'default' : 'outline'} aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)} className="min-h-9">
              <f.icon className="mr-1.5 h-4 w-4" aria-hidden />
              {f.label}
              <span className={cn('ml-1.5 rounded-full px-1.5 text-xs', filter === f.value ? 'bg-primary-foreground/20' : 'bg-muted')}>{f.count}</span>
            </Button>
          ))}
        </div>
        <div className="relative sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input type="text" inputMode="search" enterKeyHint="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search updates, versions, dates…"
            aria-label="Search What's New" className="pl-9 pr-9" />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <History className="h-6 w-6 text-muted-foreground" aria-hidden />
            <p className="font-semibold">No updates match</p>
            <p className="text-sm text-muted-foreground">Try another word, or show all kinds of changes.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => { setFilter('all'); setQuery(''); }}>
              <RotateCcw className="mr-2 h-4 w-4" aria-hidden />Clear Filters
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filtering && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {filtered.reduce((n, r) => n + r.changes.length, 0)} changes in {filtered.length} {filtered.length === 1 ? 'release' : 'releases'}
            </p>
          )}
          {shown.map((release, i) => (
            <ReleaseCard key={release.version} release={release} isCurrent={release.version === APP_VERSION}
              detailsShown={detailsShown(release, i)}
              onToggleDetails={() => setToggled(prev => ({ ...prev, [release.version]: !detailsShown(release, i) }))} />
          ))}
          {hidden > 0 && (
            <div className="flex justify-center">
              <Button type="button" variant="outline" onClick={() => setShowAll(true)}>
                <ChevronDown className="mr-2 h-4 w-4" aria-hidden />Show {hidden} older {hidden === 1 ? 'release' : 'releases'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
