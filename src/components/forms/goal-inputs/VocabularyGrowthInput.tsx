'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { Goal, GoalDataUpdater } from '@/lib/types';
import {
  VOCAB_CATEGORY_META,
  VOCAB_WORD_CATEGORIES,
  addVocabWords,
  defaultEntryCategory,
  goalWordCategory,
  matchesGoalCategory,
  normalizeWordKey,
  removeVocabWord,
  sessionVocabWords,
  toggleVocabWordPrompted,
  vocabUnitWord,
  vocabularySessionSummary,
  type VocabWordCategory,
  type VocabWordEntry,
} from '@/lib/vocabulary-growth';

// Data Entry for a Vocabulary Growth goal: log new words used in the session (one at a time or
// comma-separated), tagged by word type (verb, noun, descriptive, preposition, pronoun, core, other)
// and spontaneous vs. prompted. Shows whether each word is newly acquired relative to prior sessions.

interface Props {
  goal: Goal;
  data: Record<string, any>;
  update: (data: GoalDataUpdater) => void;
  interact: (e: React.SyntheticEvent<HTMLButtonElement>, callback: () => void) => void;
  priorWords?: VocabWordEntry[];
  disabled?: boolean;
  isLocked?: boolean;
  goalId: string;
}

export default function VocabularyGrowthInput({
  goal,
  data,
  update,
  interact,
  priorWords = [],
  disabled,
  isLocked,
  goalId,
}: Props) {
  const targetCat = goalWordCategory(goal);
  const defaultCat = defaultEntryCategory(goal);
  const [selectedCategory, setSelectedCategory] = useState<VocabWordCategory>(
    targetCat === 'all' ? 'verb' : defaultCat,
  );
  const [typed, setTyped] = useState('');
  const [promptedMode, setPromptedMode] = useState(false);
  const [showPrior, setShowPrior] = useState(false);

  const words = useMemo(() => sessionVocabWords(data), [data]);
  const summary = useMemo(() => vocabularySessionSummary(goal, data), [goal, data]);

  const priorKeySet = useMemo(
    () => new Set(priorWords.map(w => normalizeWordKey(w.word))),
    [priorWords],
  );
  const sessionKeySet = useMemo(
    () => new Set(words.map(w => normalizeWordKey(w.word))),
    [words],
  );

  // Words added in this session that are unprompted, match the goal's target word type, and weren't seen before.
  const newTodayCount = useMemo(
    () =>
      words.filter(
        w => !w.prompted && matchesGoalCategory(w.category, targetCat) && !priorKeySet.has(normalizeWordKey(w.word)),
      ).length,
    [words, targetCat, priorKeySet],
  );
  const projectedTotal = priorKeySet.size + newTodayCount;

  const activeCategory: VocabWordCategory = targetCat === 'all' ? selectedCategory : targetCat;
  const meta = VOCAB_CATEGORY_META[targetCat];
  const entryMeta = VOCAB_CATEGORY_META[activeCategory];

  const commitTyped = () => {
    const trimmed = typed.trim();
    if (!trimmed || disabled || isLocked) return;
    update(current => ({ ...addVocabWords(current, trimmed, activeCategory, promptedMode), recorded: true }));
    setTyped('');
  };

  return (
    <div className="space-y-3">
      {targetCat === 'all' ? (
        <div className="space-y-1">
          <span className="block text-xs font-medium text-muted-foreground">Word type</span>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Word type">
            {VOCAB_WORD_CATEGORIES.map(cat => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={disabled || isLocked}
                  onClick={() => setSelectedCategory(cat)}
                  className={cn(
                    'min-h-9 rounded-md border px-2.5 py-1 text-xs font-medium touch-manipulation transition-colors disabled:opacity-50',
                    active
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {VOCAB_CATEGORY_META[cat].shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Tracking <span className="font-medium text-foreground">{meta.label.toLowerCase()}</span>. Type one word or a comma-separated list.
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`vg-input-${goalId}`} className="block text-xs">
          Add {entryMeta.plural} (separate multiple with commas)
        </Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={`vg-input-${goalId}`}
            type="text"
            placeholder={entryMeta.placeholder}
            value={typed}
            onChange={e => setTyped(e.target.value)}
            onKeyDown={e => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              e.stopPropagation();
              commitTyped();
            }}
            className="h-11 min-w-[160px] flex-1 text-sm"
            disabled={disabled || isLocked}
          />
          <Button
            type="button"
            variant={promptedMode ? 'secondary' : 'outline'}
            className="h-11 px-3 text-xs"
            aria-pressed={promptedMode}
            disabled={disabled || isLocked}
            onClick={() => setPromptedMode(p => !p)}
            title="Toggle whether newly added words were prompted or spontaneous"
          >
            {promptedMode ? 'Prompted' : 'Spontaneous'}
          </Button>
          <Button
            type="button"
            variant="default"
            className="h-11 px-3"
            disabled={!typed.trim() || disabled || isLocked}
            onClick={e => interact(e, commitTyped)}
          >
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add
          </Button>
        </div>
      </div>

      {words.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Words logged this session (tap a word to toggle Spontaneous / Prompted)</span>
          </div>
          <ul className="flex flex-wrap gap-1.5" aria-label="Words logged this session">
            {words.map((entry, idx) => {
              const isNew =
                !entry.prompted &&
                matchesGoalCategory(entry.category, targetCat) &&
                !priorKeySet.has(normalizeWordKey(entry.word));
              return (
                <li
                  key={`${normalizeWordKey(entry.word)}-${idx}`}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border pl-2.5 pr-1 py-0.5 text-xs',
                    entry.prompted
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                      : isNew
                        ? 'border-green-500/50 bg-green-500/15 text-green-800 dark:text-green-300'
                        : 'border-border bg-muted/60 text-foreground',
                  )}
                >
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={e => interact(e, () => update(current => toggleVocabWordPrompted(current, idx)))}
                    className="inline-flex items-center gap-1 py-0.5 text-left font-medium hover:underline disabled:opacity-50"
                    title={entry.prompted ? 'Prompted — tap to mark Spontaneous' : 'Spontaneous — tap to mark Prompted'}
                  >
                    {isNew && <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />}
                    <span>{entry.word}</span>
                    {targetCat === 'all' && (
                      <span className="text-[11px] opacity-75">· {VOCAB_CATEGORY_META[entry.category].shortLabel}</span>
                    )}
                    {entry.prompted && <span className="text-[11px] font-semibold">(P)</span>}
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={`Remove ${entry.word}`}
                    title={`Remove ${entry.word}`}
                    onClick={e => interact(e, () => update(current => removeVocabWord(current, idx)))}
                    className="ml-0.5 flex h-6 w-6 items-center justify-center rounded-full hover:bg-background/70 disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {priorWords.length > 0 && (
        <div className="rounded-md border border-dashed p-2">
          <button
            type="button"
            onClick={() => setShowPrior(s => !s)}
            className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground"
            aria-expanded={showPrior}
          >
            <span className="inline-flex items-center gap-1">
              {showPrior ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Word bank from prior sessions ({priorWords.length} {vocabUnitWord(targetCat, priorWords.length)})
            </span>
            <span className="text-[11px] font-normal">Tap any word to log again today</span>
          </button>
          {showPrior && (
            <div className="mt-2 flex flex-wrap gap-1">
              {priorWords.map(pw => {
                const alreadyToday = sessionKeySet.has(normalizeWordKey(pw.word));
                return (
                  <button
                    key={normalizeWordKey(pw.word)}
                    type="button"
                    disabled={disabled || alreadyToday}
                    onClick={e =>
                      interact(e, () =>
                        update(current => ({ ...addVocabWords(current, pw.word, pw.category, false), recorded: true })),
                      )
                    }
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-xs transition-colors',
                      alreadyToday
                        ? 'border-primary/40 bg-primary/10 text-primary opacity-70'
                        : 'border-input bg-background text-muted-foreground hover:border-primary hover:text-foreground',
                    )}
                    title={alreadyToday ? 'Already logged in this session' : `Tap to log "${pw.word}" again today`}
                  >
                    {alreadyToday ? '✓ ' : '+ '}
                    {pw.word}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <p className="text-sm font-semibold text-primary" aria-live="polite">
        {summary.unpromptedCount} {vocabUnitWord(targetCat, summary.unpromptedCount)} today
        {newTodayCount > 0 ? ` (${newTodayCount} new)` : ''}
        {summary.promptedCount > 0 ? ` · ${summary.promptedCount} prompted` : ''}
        {goal.sessionTargetValue !== undefined
          ? ` · ${projectedTotal} of ${goal.sessionTargetValue} total unique`
          : priorWords.length > 0
            ? ` · ${projectedTotal} total unique`
            : ''}
      </p>

      <div className="space-y-1">
        <Label htmlFor={`vg-notes-${goalId}`} className="text-xs">Notes</Label>
        <Textarea
          id={`vg-notes-${goalId}`}
          value={data.notes || ''}
          onChange={e => {
            const notes = e.target.value;
            update(current => ({ ...current, notes }));
          }}
          rows={1}
          className="text-sm"
          disabled={disabled || isLocked}
        />
      </div>
    </div>
  );
}
