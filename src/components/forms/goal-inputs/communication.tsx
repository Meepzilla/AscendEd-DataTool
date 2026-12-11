'use client';

import React from 'react';
import { NotesTextarea } from '@/components/ui/notes-textarea';
import { Button } from '@/components/ui/button';
import TallyButton from '../TallyButton';
import { commFunctionKeysIn, commFunctionLabel, isUnknownCommFunction, STORY_PARTS, STORY_PART_SCORE_LABELS, STORY_PART_NOT_ASSESSED, STORY_LINKING_WORDS, linkingWordField } from '@/lib/goal-constants';
import { FormItem, FormLabel, type GoalInputContext } from './shared';
import { useCommFunctions } from '@/hooks/use-comm-functions';

// Data Entry inputs for goal types (see goal-data-input.tsx, which picks the inputs for a goal's type).

/** Communication functions: each function tallied as spontaneous, emerging (unprompted), or prompted. */
export function CommunicationFunctionsInputs({ ctx }: { ctx: GoalInputContext }) {
  const { data, isArchived, isLocked, handleChange, adjustCount, handleInteraction, calculateAccuracy } = ctx;
  const tally = (field: string, delta: number) => (e: React.SyntheticEvent<HTMLButtonElement>) =>
    handleInteraction(e, () => adjustCount(field, delta));
  // The functions in Settings, then any other function this session already has tallies for (one removed since).
  const listed = useCommFunctions().filter(f => !f.hidden);
  const extra = commFunctionKeysIn(data).filter(key => !listed.some(f => f.key === key)).map(key => ({ key, label: commFunctionLabel(key) }));
  // Unknown (communication whose function couldn't be told) goes last, set apart: it is tallied but never counted.
  const all = [...listed, ...extra];
  const functions = [...all.filter(f => !isUnknownCommFunction(f.key)), ...all.filter(f => isUnknownCommFunction(f.key))];
  return (
    <>
      <FormItem>
        <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-1 gap-y-1.5">
          <FormLabel>Function</FormLabel>
          <FormLabel className="text-center" title="Spontaneous (target/symbolic form without a prompt)">Spont.</FormLabel>
          <FormLabel className="text-center" title="Emerging or alternative form used without a prompt (e.g., gesture, vocalization, approximation)">Emerg.</FormLabel>
          <FormLabel className="text-center" title="Prompted">Prompt.</FormLabel>
          {functions.map(({ key, label }) => {
            const unknown = isUnknownCommFunction(key);
            return (
            <React.Fragment key={key}>
              <span className={`text-xs leading-tight pr-0.5${unknown ? ' italic' : ''}`} title={unknown ? 'Communication whose function couldn\'t be told. Recorded and charted on Reports, but not counted toward the goal.' : undefined}>
                {label}
                {unknown && <span className="block text-[10px] not-italic text-muted-foreground">not counted</span>}
              </span>
              <TallyButton
                label="S"
                count={Number(data[`${key}Spontaneous`]) || 0}
                title={`${label}, spontaneous`}
                className="min-w-[3rem] px-1.5 border-green-600 text-green-700 dark:text-green-400"
                disabled={isArchived}
                onIncrement={tally(`${key}Spontaneous`, 1)}
                onDecrement={tally(`${key}Spontaneous`, -1)}
              />
              <TallyButton
                label="E"
                count={Number(data[`${key}Emerging`]) || 0}
                title={`${label}, emerging form (unprompted)`}
                className="min-w-[3rem] px-1.5 border-sky-500 text-sky-700 dark:text-sky-400"
                disabled={isArchived}
                onIncrement={tally(`${key}Emerging`, 1)}
                onDecrement={tally(`${key}Emerging`, -1)}
              />
              <TallyButton
                label="P"
                count={Number(data[`${key}Prompted`]) || 0}
                title={`${label}, prompted`}
                className="min-w-[3rem] px-1.5 border-yellow-600 text-yellow-700 dark:text-yellow-400"
                disabled={isArchived}
                onIncrement={tally(`${key}Prompted`, 1)}
                onDecrement={tally(`${key}Prompted`, -1)}
              />
            </React.Fragment>
            );
          })}
        </div>
        <p className="text-[11px] text-muted-foreground">Tap S (spontaneous), E (emerging form, unprompted), or P (prompted) to add. Press and hold (or right-click) to remove.</p>
      </FormItem>
      <div className="mt-1.5">
        <FormLabel>Functions Used</FormLabel>
        <p className="text-sm font-semibold text-primary">{calculateAccuracy()}</p>
      </div>
      <FormItem>
        <FormLabel>Notes</FormLabel>
        <NotesTextarea
          value={data.notes || ''}
          onValueChange={v => handleChange('notes', v)}
          placeholder="e.g., Context, communication modes used"
          rows={1}
          className="text-sm"
          disabled={isArchived || isLocked}
        />
      </FormItem>
    </>
  );
}

// The choices for each story part: its score, or not assessed (left out of the story score).
const STORY_PART_CHOICES = [
  { value: 0, text: '0', title: STORY_PART_SCORE_LABELS[0] },
  { value: 1, text: '1', title: STORY_PART_SCORE_LABELS[1] },
  { value: 2, text: '2', title: STORY_PART_SCORE_LABELS[2] },
  { value: STORY_PART_NOT_ASSESSED, text: 'N/A', title: 'Not assessed (left out of the story score)' },
];

/** Story elements: each story part scored 0-2 or marked not assessed, and linking words. */
export function StoryElementsInputs({ ctx }: { ctx: GoalInputContext }) {
  const { data, isArchived, isLocked, handleChange, adjustCount, handleInteraction, calculateAccuracy } = ctx;
  return (
    <>
      <FormItem>
        <FormLabel>Story Parts (0 Missing · 1 Partial · 2 Complete · N/A Not assessed)</FormLabel>
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1">
          {STORY_PARTS.map(({ key, label }) => {
            const score = Number(data[key]) || 0;
            return (
              <React.Fragment key={key}>
                <span className="text-xs">{label}</span>
                <div className="flex gap-1" role="radiogroup" aria-label={label}>
                  {STORY_PART_CHOICES.map(({ value, text, title }) => (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      variant={score === value ? 'default' : 'outline'}
                      role="radio"
                      aria-checked={score === value}
                      aria-label={`${label}: ${title}`}
                      className={`h-7 min-h-11 min-w-11 px-0 text-xs touch-manipulation ${value === STORY_PART_NOT_ASSESSED ? 'w-10' : 'w-8'}`}
                      title={`${label}: ${title}`}
                      onClick={(e) => handleInteraction(e, () => handleChange(key, value))}
                      disabled={isArchived}
                    >
                      {text}
                    </Button>
                  ))}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </FormItem>
      <div className="mt-1.5">
        <FormLabel>Story Score</FormLabel>
        <p className="text-sm font-semibold text-primary">{calculateAccuracy()}</p>
      </div>
      <FormItem>
        <FormLabel>Linking Words</FormLabel>
        <div className="grid grid-cols-3 gap-1.5">
          {STORY_LINKING_WORDS.map(word => {
            const field = linkingWordField(word);
            const change = (delta: number) => (e: React.SyntheticEvent<HTMLButtonElement>) =>
              handleInteraction(e, () => adjustCount(field, delta));
            return (
              <TallyButton
                key={word}
                label={word}
                count={Number(data[field]) || 0}
                title={`Linking word "${word}"`}
                className="w-full"
                disabled={isArchived}
                onIncrement={change(1)}
                onDecrement={change(-1)}
              />
            );
          })}
        </div>
        <p className="text-[11px] text-muted-foreground">Tap to count a linking word. Press and hold (or right-click) to remove one.</p>
      </FormItem>
      <FormItem>
        <FormLabel>Story / Notes</FormLabel>
        <NotesTextarea
          value={data.notes || ''}
          onValueChange={v => handleChange('notes', v)}
          placeholder="e.g., Story used, retell or personal story, supports given"
          rows={1}
          className="text-sm"
          disabled={isArchived || isLocked}
        />
      </FormItem>
    </>
  );
}
