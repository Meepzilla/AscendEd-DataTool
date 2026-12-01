'use client';

import React from 'react';
import { useWatch, type Control, type FieldValues } from 'react-hook-form';
import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

// The Communication Functions settings shared by the goal and template editors: what the goal is measured by
// (different functions, or total uses across all functions), and, for a goal measured by functions, an optional
// minimum of total uses alongside it (a goal worded "at least 5 times for at least 2 different functions"), and whether
// emerging forms count toward the goal as well as spontaneous uses (off by default; for total-communication goals).

interface CommMeasureFieldsProps<T extends FieldValues> {
  // The form's own field names commMeasure, commCountsEmerging and sessionTargetUses are used; the editors' forms all have them.
  control: Control<T>;
}

export default function CommMeasureFields<T extends FieldValues>({ control: typedControl }: CommMeasureFieldsProps<T>) {
  const control = typedControl as unknown as Control<FieldValues>;
  const measure = useWatch({ control, name: 'commMeasure' }) as 'functions' | 'uses' | undefined;
  const byUses = measure === 'uses';
  const countsEmerging = useWatch({ control, name: 'commCountsEmerging' }) === true;
  const counted = countsEmerging ? 'without a prompt (spontaneous or emerging)' : 'spontaneously';
  const notCounted = countsEmerging ? 'Prompted uses are recorded but not counted.' : 'Emerging and prompted uses are recorded but not counted.';
  return (
    <>
      <FormField
        control={control}
        name="commMeasure"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Measure Progress By</FormLabel>
            <Select value={field.value === 'uses' ? 'uses' : 'functions'} onValueChange={field.onChange}>
              <FormControl>
                <SelectTrigger className="w-full sm:w-80"><SelectValue /></SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value="functions">Different functions used</SelectItem>
                <SelectItem value="uses">Total uses, all functions</SelectItem>
              </SelectContent>
            </Select>
            <FormDescription>
              {byUses
                ? `Every use made ${counted} is added up across all the functions, for goals like "at least 5 times" to request, reject, comment and so on. The session target is a number of uses. ${notCounted}`
                : `The number of different functions used ${counted}, for goals like "at least 3 different functions". The session target is a number of functions. ${notCounted}`}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="commCountsEmerging"
        render={({ field }) => (
          <FormItem>
            <div className="flex items-center gap-3">
              <FormControl>
                <Switch id="comm-counts-emerging" checked={field.value === true} onCheckedChange={checked => field.onChange(checked ? true : undefined)} />
              </FormControl>
              <FormLabel htmlFor="comm-counts-emerging" className="!mt-0">Count emerging forms toward this goal</FormLabel>
            </div>
            <FormDescription>
              Off: only spontaneous uses count toward the target and mastery, which fits goals worded &ldquo;will spontaneously use&hellip;&rdquo;. Turn it on for
              total-communication or AAC goals worded &ldquo;using any means (words, signs, gestures, AAC)&rdquo;, where an unprompted gesture,
              vocalization or approximation is the target behavior. Emerging uses are recorded and shown either way.
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      {!byUses && (
        <FormField
          control={control}
          name="sessionTargetUses"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Minimum Total Uses per Session (Optional)</FormLabel>
              <FormControl>
                <Input
                  type="number"
                  placeholder="e.g., 5"
                  {...field}
                  value={field.value ?? ''}
                  onChange={e => field.onChange(e.target.value === '' ? '' : Number(e.target.value))}
                  min="0"
                  max="1000"
                />
              </FormControl>
              <FormDescription>
                A session counts toward the target only when the student also reaches this many uses made {counted} in total, across all functions. Leave blank for no minimum.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}
    </>
  );
}
