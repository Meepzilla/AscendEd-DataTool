'use client';

import React, { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import type { Goal, SessionData } from '@/lib/types';
import { formatDateOnly } from '@/lib/helpers';
import { vocabularyPeriodHistory } from '@/lib/report-chart-views';
import {
  VOCAB_CATEGORY_META,
  VOCAB_GENERALIZED_SESSIONS,
  goalWordCategory,
  vocabUnitWord,
} from '@/lib/vocabulary-growth';

// Report charts tailored to VOCABULARY_GROWTH goals, rendered under the primary cumulative growth chart:
// 1. New vs. repeated words per session (stacked bar chart, showing how many brand-new words each session added)
// 2. Unique words by word type (horizontal stacked bars: unprompted vs. prompted only across verbs, nouns, descriptive, etc.)
// 3. Cumulative Word Bank table (every unique word, its word type, first date logged, sessions used, and status)
// All three count from the goal's first session (with `history`) up to the end of the period, like the main line:
// a word used before the period isn't new again in it.

interface Recorded {
  session: SessionData;
  data: Record<string, any>;
  label: string;
}

const SESSION_WORDS_CONFIG: ChartConfig = {
  newCount: { label: 'New words added', color: 'hsl(var(--chart-2))' },
  repeatCount: { label: 'Repeated (already learned)', color: 'hsl(var(--chart-1))' },
  promptedCount: { label: 'Prompted', color: 'hsl(var(--chart-4))' },
};

const CATEGORY_CONFIG: ChartConfig = {
  unprompted: { label: 'Unprompted', color: 'hsl(var(--chart-2))' },
  promptedOnly: { label: 'Prompted only', color: 'hsl(var(--chart-4))' },
};

export function VocabularyGrowthCharts({ goal, recorded, studentHistory }: { goal: Goal; recorded: Recorded[]; studentHistory?: SessionData[] }) {
  const history = useMemo(() => vocabularyPeriodHistory(goal, recorded, studentHistory), [goal, recorded, studentHistory]);

  if (history.wordBank.length === 0) return null;

  const targetCat = goalWordCategory(goal);
  const unitPlural = VOCAB_CATEGORY_META[targetCat].plural;
  const hasPrompted = history.perSession.some(s => s.promptedCount > 0);
  const showCategoryChart = history.byCategory.length > 1 || targetCat === 'all';
  const generalizedCount = history.wordBank.filter(w => w.generalizedForGoal).length;

  const sessionRows = history.perSession.map(s => ({
    label: s.label,
    newCount: s.newCount,
    repeatCount: s.repeatCount,
    promptedCount: s.promptedCount,
    newWordsText: s.newWords.join(', '),
  }));

  const categoryRows = history.byCategory.map(c => ({
    name: c.shortLabel,
    fullName: c.label,
    unprompted: c.unprompted,
    promptedOnly: c.promptedOnly,
  }));

  return (
    <div className="space-y-4 md:col-span-3">
      <div className={`grid grid-cols-1 gap-4 ${showCategoryChart ? 'md:grid-cols-2' : ''}`}>
        <div>
          <p className="mb-1 text-sm font-medium">New vs. repeated {unitPlural} by session</p>
          <p className="mb-1 text-xs text-muted-foreground">
            {history.totalUnique} unique unprompted {vocabUnitWord(targetCat, history.totalUnique)}
            {generalizedCount > 0 ? ` · ${generalizedCount} used across ${VOCAB_GENERALIZED_SESSIONS}+ sessions` : ''}
            {history.totalPromptedOnly > 0 ? ` · ${history.totalPromptedOnly} prompted only` : ''}.
          </p>
          <div className="h-[220px] w-full">
            <ChartContainer config={SESSION_WORDS_CONFIG} className="h-full w-full">
              <BarChart data={sessionRows} margin={{ top: 10, right: 10, left: -20, bottom: 5 }} accessibilityLayer>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(label: unknown, payload: any[]) => {
                        const row = payload?.[0]?.payload as { newWordsText?: string } | undefined;
                        return row?.newWordsText ? `${String(label)} — New: ${row.newWordsText}` : String(label);
                      }}
                    />
                  }
                />
                <ChartLegend content={<ChartLegendContent />} />
                <Bar dataKey="newCount" stackId="a" fill="var(--color-newCount)" radius={[0, 0, 0, 0]} />
                <Bar dataKey="repeatCount" stackId="a" fill="var(--color-repeatCount)" radius={[hasPrompted ? 0 : 3, hasPrompted ? 0 : 3, 0, 0]} />
                {hasPrompted && <Bar dataKey="promptedCount" stackId="a" fill="var(--color-promptedCount)" radius={[3, 3, 0, 0]} />}
              </BarChart>
            </ChartContainer>
          </div>
        </div>

        {showCategoryChart && (
          <div>
            <p className="mb-1 text-sm font-medium">Unique words by word type</p>
            <p className="mb-1 text-xs text-muted-foreground">
              Unique words in each word type, up to the end of the selected dates.
            </p>
            <div className="w-full" style={{ height: Math.max(160, 36 * categoryRows.length + 50) }}>
              <ChartContainer config={CATEGORY_CONFIG} className="h-full w-full">
                <BarChart data={categoryRows} layout="vertical" margin={{ top: 5, right: 16, left: 0, bottom: 5 }} accessibilityLayer>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="name" width={92} tickLine={false} axisLine={false} interval={0} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="unprompted" stackId="a" fill="var(--color-unprompted)" />
                  <Bar dataKey="promptedOnly" stackId="a" fill="var(--color-promptedOnly)" radius={[0, 3, 3, 0]} />
                </BarChart>
              </ChartContainer>
            </div>
          </div>
        )}
      </div>

      <div>
        <p className="mb-1 text-sm font-medium">
          Word bank ({history.wordBank.length} unique {history.wordBank.length === 1 ? 'word' : 'words'})
        </p>
        <div className="max-h-[300px] overflow-auto rounded-md border">
          <table className="w-full text-xs">
            <caption className="sr-only">
              Cumulative list of unique words logged across sessions, with word type, first date recorded, sessions used, and status.
            </caption>
            <thead className="bg-muted/40 sticky top-0">
              <tr>
                <th scope="col" className="px-2.5 py-1.5 text-left font-medium">Word</th>
                <th scope="col" className="px-2.5 py-1.5 text-left font-medium">Word type</th>
                <th scope="col" className="px-2.5 py-1.5 text-left font-medium whitespace-nowrap">First added</th>
                <th scope="col" className="px-2.5 py-1.5 text-right font-medium whitespace-nowrap">Sessions</th>
                <th scope="col" className="px-2.5 py-1.5 text-left font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {history.wordBank.map(w => (
                <tr key={w.word.toLowerCase()} className="border-t">
                  <th scope="row" className="px-2.5 py-1.5 text-left font-medium">{w.word}</th>
                  <td className="px-2.5 py-1.5 text-muted-foreground">{VOCAB_CATEGORY_META[w.category].shortLabel}</td>
                  <td className="px-2.5 py-1.5 whitespace-nowrap text-muted-foreground">{formatDateOnly(w.firstDate)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                    {w.unpromptedSessions}
                    {w.promptedSessions > 0 ? <span className="text-muted-foreground"> (+{w.promptedSessions}P)</span> : null}
                  </td>
                  <td className="px-2.5 py-1.5">
                    {w.generalized ? (
                      <span className="rounded-full border border-green-500/50 bg-green-500/15 px-2 py-0.5 font-semibold text-green-700 dark:text-green-400">
                        Generalized ({VOCAB_GENERALIZED_SESSIONS}+)
                      </span>
                    ) : w.acquired ? (
                      <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-medium text-primary">
                        Acquired
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Prompted only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Acquired = used without a prompt at least once · Generalized = used without a prompt in {VOCAB_GENERALIZED_SESSIONS}+ sessions.
        </p>
      </div>
    </div>
  );
}
