
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import GenericModal from './generic-modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import CommMeasureFields from './CommMeasureFields';
import { Textarea } from '@/components/ui/textarea';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from '@/components/ui/form';
import { useStudentData } from '@/hooks/use-student-data';
import type { Goal, StudentIep } from '@/lib/types';
import { PlaceholderChips } from '@/components/goal-templates/PlaceholderChips';
import { AssignedGoalEditSchema } from '@/lib/schemas';
import { useToast } from '@/hooks/use-toast';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import GoalTypeSelect from '@/components/goal-templates/GoalTypeSelect';
import type { GoalType } from '@/lib/types';
import TargetDirectionField from '@/components/goal-templates/TargetDirectionField';
import GoalChangeSummary from '@/components/goal-templates/GoalChangeSummary';
import GasLevelDescriptionsField from '@/components/goal-templates/GasLevelDescriptionsField';
import { assignedGoalChanges } from '@/lib/goal-changes';
import { goalStatement, goalTypeLabel } from '@/lib/helpers';
import { toSafeErrorMessage } from '@/lib/error-message';
import { automaticBlankValues, findBlanks } from '@/lib/goal-blanks';
import { goalMeasureInfo } from '@/lib/goal-measures';
import { GOAL_WORD_CATEGORIES, VOCAB_CATEGORY_META } from '@/lib/vocabulary-growth';
import { tidiedUpdate } from '@/lib/goal-type-fields';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertTriangle, Info } from 'lucide-react';
import { goalDirection, hasTargetDirection, keepsSessionData } from '@/lib/goal-constants/behavior';
import { convertedRowDefaults, convertsCountsToTrials, countsOverTrialLimit, sessionWithCountsAsTrials, unconvertedCountSessions } from '@/lib/count-to-trials';
import { cleanPlan, criterionOf } from '@/lib/goal-plan';
import { modeLabel, supportLabel } from '@/lib/communication-trials';
import { MAX_TRIALS } from '@/lib/goal-input-logic';
import GoalPlanFields from './GoalPlanFields';
import { studentModes } from '@/lib/communication-trials';
import { masterySessions } from '@/lib/aim-line';
import { toolTypeOf } from '@/lib/goal-constants';

type EditAssignedGoalFormData = z.infer<typeof AssignedGoalEditSchema>;

interface EditAssignedGoalModalProps {
  isOpen: boolean;
  onClose: () => void;
  studentId: string;
  goalToEdit: Goal;
}

export default function EditAssignedGoalModal({ isOpen, onClose, studentId, goalToEdit }: EditAssignedGoalModalProps) {
  const { updateStudentGoal, students, sessions, loading: dataLoading } = useStudentData();
  const studentName = students.find(s => s.id === studentId)?.name;
  const studentIep = students.find(s => s.id === studentId)?.iep;
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Changing the data capture method of a goal with recorded sessions reads those sessions with the new method
  // (they keep only their raw numbers), so past results can change or drop off the charts. Saving that change
  // needs an explicit "I understand".
  const [methodChangeUnderstood, setMethodChangeUnderstood] = useState(false);
  const recordedSessionCount = useMemo(
    () => sessions.filter(s => s.studentId === studentId && !s.missed && s.goals?.some(g => g.goalId === goalToEdit?.id)).length,
    [sessions, studentId, goalToEdit?.id],
  );


  const form = useForm<EditAssignedGoalFormData>({
    // zod 4 types a preprocessed field's input as unknown; the form holds values of the output's types.
    resolver: zodResolver(AssignedGoalEditSchema) as Resolver<EditAssignedGoalFormData>,
    defaultValues: {
      name: '',
      smartGoal: '',
      sessionTargetValue: undefined,
      sessionTargetUses: undefined,
      commMeasure: undefined,
      commCountsEmerging: undefined,
      isArchived: false,
      dataCaptureType: undefined,
    },
  });

  const goalId = goalToEdit?.id;
  useEffect(() => {
    if (goalToEdit && isOpen) {
      form.reset({
        name: goalToEdit.name,
        smartGoal: goalToEdit.smartGoal,
        sessionTargetValue: goalToEdit.sessionTargetValue,
        sessionTargetUses: goalToEdit.sessionTargetUses,
        commMeasure: goalToEdit.commMeasure,
        commCountsEmerging: goalToEdit.commCountsEmerging,
        targetDate: goalToEdit.targetDate ?? '',
        taskSteps: (goalToEdit.taskSteps ?? []).join('\n') as unknown as string[],
        listItems: (goalToEdit.listItems ?? []).join('\n') as unknown as string[],
        sampleUnit: goalToEdit.sampleUnit ?? 'words',
        wordCategory: goalToEdit.wordCategory ?? 'all',
        baseline: goalToEdit.baseline ?? ('' as unknown as number),
        baselineDate: goalToEdit.baselineDate ?? '',
        gasLevelDescriptions: Array.from({ length: 5 }, (_, i) => goalToEdit.gasLevelDescriptions?.[i] ?? ''),
        masterySessions: goalToEdit.masterySessions ?? ('' as unknown as number),
        blankFills: goalToEdit.blankFills ?? [],
        targetDirection: goalToEdit.targetDirection,
        isArchived: goalToEdit.isArchived || false,
        dataCaptureType: goalToEdit.dataCaptureType || goalToEdit.type,
        customType: goalToEdit.customType,
        plan: goalToEdit.plan,
      });
    }
    // Only reset when a different goal is opened, so cross-tab reloads don't wipe in-progress edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goalId, isOpen, form]);

  // What changed, old to new, so the editor says plainly what saving will change. Compared against
  // the goal as it was, not against the form's dirty flags, so only real differences are listed.
  const watched = form.watch(['name', 'smartGoal', 'sessionTargetValue', 'targetDate', 'taskSteps', 'baseline', 'baselineDate', 'gasLevelDescriptions', 'masterySessions', 'blankFills', 'targetDirection', 'isArchived', 'dataCaptureType', 'sessionTargetUses', 'listItems', 'sampleUnit', 'customType', 'commMeasure', 'wordCategory', 'commCountsEmerging', 'plan']);
  const changes = React.useMemo(() => assignedGoalChanges(goalToEdit, {
    name: watched[0], smartGoal: watched[1], sessionTargetValue: watched[2], targetDate: watched[3],
    taskSteps: watched[4], baseline: watched[5], baselineDate: watched[6], gasLevelDescriptions: watched[7],
    masterySessions: watched[8], blankFills: watched[9], targetDirection: watched[10], isArchived: watched[11],
    dataCaptureType: watched[12], sessionTargetUses: watched[13], listItems: watched[14], sampleUnit: watched[15], customType: watched[16], commMeasure: watched[17], wordCategory: watched[18], commCountsEmerging: watched[19] === true, plan: watched[20],
  }), [goalToEdit, watched]);

  const captureBefore = goalToEdit?.dataCaptureType || goalToEdit?.type;
  const captureNow = form.watch('dataCaptureType') || goalToEdit?.type;
  const customNow = form.watch('customType');
  const methodChanged = captureNow !== captureBefore
    || (captureNow === 'CUSTOM' && (customNow?.id !== goalToEdit?.customType?.id));
  // A switch between methods recorded by the same tool (Behavior Frequency to Communication Count and back, and
  // the other pairs) reads every past session exactly as before, so it needs no confirmation: only the wording,
  // and the direction when the goal has none of its own, change.
  const methodKeepsData = methodChanged && keepsSessionData(captureBefore ?? '', captureNow ?? '');
  // A count goal switched to Communication Opportunities: its sessions are converted, each counted time becoming
  // a correct trial (count-to-trials.ts), with the counts kept, so it needs no confirmation either.
  const convertsCounts = methodChanged && convertsCountsToTrials(captureBefore ?? '', captureNow ?? '');
  const needsMethodConfirm = methodChanged && !methodKeepsData && !convertsCounts && recordedSessionCount > 0;
  // A trial goal whose sessions still hold counts: switched from a count method before conversion existed (or
  // before it covered Communication Trials). Edit Goal offers to convert them now.
  const studentSessions = useMemo(() => sessions.filter(s => s.studentId === studentId), [sessions, studentId]);
  const pendingCounts = useMemo(
    () => (!methodChanged && goalToEdit ? unconvertedCountSessions(studentSessions, goalToEdit) : 0),
    [methodChanged, goalToEdit, studentSessions],
  );
  const [convertingNow, setConvertingNow] = useState(false);
  const convertPendingCounts = async () => {
    if (!goalToEdit) return;
    setConvertingNow(true);
    try {
      // Converted rows follow the goal's plan, so an edited plan is saved with them, in the same transaction: the
      // rows then match the plan shown. The other edits stay in the form for Save Changes.
      const change = planUnsaved ? { plan: cleanPlan(form.getValues('plan')) } : {};
      if (await updateStudentGoal(studentId, goalToEdit.id, change, { quiet: true, sessions: sessionWithCountsAsTrials })) {
        toast({
          title: 'Sessions converted',
          description: `${pendingCounts} past session${pendingCounts === 1 ? '' : 's'} now show their counts as correct trials.${planUnsaved ? ' The goal plan was saved with them.' : ''}`,
        });
      }
    } finally {
      setConvertingNow(false);
    }
  };
  // What a converted Communication Trials row is recorded as, for the notes below.
  const trialGoalNow = { plan: form.watch('plan') ?? goalToEdit?.plan };
  // Converted rows follow the goal plan: with the plan edited and not saved, converting saves the plan too.
  const planUnsaved = JSON.stringify(form.watch('plan') ?? null) !== JSON.stringify(goalToEdit?.plan ?? null);
  // Under a frequency or consistency criterion a Communication Trials session scores its count, not a percentage.
  const convertedScoresCount = captureNow === 'COMMUNICATION_TRIALS' && ['frequency', 'consistency'].includes(criterionOf(trialGoalNow));
  const rowDefaults = convertedRowDefaults(trialGoalNow);
  const rowDefaultsText = `${modeLabel(studentModes(students.find(s => s.id === studentId)), rowDefaults.mode)}, ${supportLabel(rowDefaults.support)}`;
  // The goal with the method chosen now: what saving converts its sessions with.
  const goalNow = useMemo(
    () => (goalToEdit ? { id: goalToEdit.id, type: goalToEdit.type, dataCaptureType: captureNow as Goal['dataCaptureType'] } : null),
    [goalToEdit, captureNow],
  );
  // The sessions saving would convert (a missed session or a count of 0 has nothing to convert).
  const convertingCount = useMemo(
    () => (convertsCounts && goalNow ? unconvertedCountSessions(studentSessions, goalNow) : 0),
    [convertsCounts, goalNow, studentSessions],
  );
  // Counts over the trial limit, among the sessions converted on saving, or by the Convert button.
  const overTrialLimit = useMemo(() => {
    const converting = convertsCounts ? goalNow : pendingCounts > 0 ? goalToEdit : null;
    return converting ? countsOverTrialLimit(studentSessions, converting) : 0;
  }, [convertsCounts, goalNow, pendingCounts, goalToEdit, studentSessions]);
  const directionWas = goalToEdit ? goalDirection(goalToEdit) : 'increase';
  const directionNow = goalToEdit
    ? goalDirection({ type: goalToEdit.type, dataCaptureType: captureNow, targetDirection: form.watch('targetDirection') })
    : 'increase';
  useEffect(() => { if (!methodChanged) setMethodChangeUnderstood(false); }, [methodChanged]);
  useEffect(() => { if (isOpen) setMethodChangeUnderstood(false); }, [isOpen]);

  const onSubmit = async (data: EditAssignedGoalFormData) => {
    if (!goalToEdit) return;
    // Ctrl+Enter saves without the button, so the confirmation is checked here too.
    if (needsMethodConfirm && !methodChangeUnderstood) {
      toast({ title: 'Confirm the data capture change', description: 'Tick "I understand" under the warning to change how this goal\'s past sessions are read.', variant: 'destructive' });
      return;
    }
    setIsSubmitting(true);
    try {
      // One fill per blank in the (possibly edited) text; empty ones use the automatic value.
      const blankCount = findBlanks(data.smartGoal).length;
      const blankFills = Array.from({ length: blankCount }, (_, i) => (data.blankFills?.[i] ?? '').trim());
      // Five level descriptions, one per level from -2 to +2; all blank means no custom descriptions.
      const descriptions = Array.from({ length: 5 }, (_, i) => (data.gasLevelDescriptions?.[i] ?? '').trim());
      const gasLevelDescriptions = descriptions.some(Boolean) ? descriptions : undefined;
      // Not saved (the storage error was shown): the window stays open with the edits, so they can be saved again.
      // A direction, custom type or negative baseline the new data capture method can't use is tidied (goal-type-fields.ts).
      const updates = tidiedUpdate(goalToEdit, { ...data, blankFills: blankFills.some(Boolean) ? blankFills : undefined, gasLevelDescriptions } as Partial<Goal>);
      const converting = convertsCountsToTrials(captureBefore ?? '', updates.dataCaptureType || goalToEdit.type);
      if (!(await updateStudentGoal(studentId, goalToEdit.id, updates, converting ? { sessions: sessionWithCountsAsTrials } : undefined))) return;
      toast({ title: 'Success', description: 'Goal updated successfully.' });
      onClose();
    } catch (error) {
      console.error('Error updating assigned goal:', toSafeErrorMessage(error));
      toast({ title: 'Error', description: 'Failed to update goal.', variant: 'destructive' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <GenericModal
      isOpen={isOpen}
      onClose={onClose}
      title={`Edit Assigned Goal: ${goalToEdit?.name}`}
      description={`Changes apply only to ${studentName ?? 'this student'}. The goal template and other students with this goal stay as they are.`}
      size="3xl"
    >
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          onKeyDown={(e) => {
            if (e.ctrlKey && e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              form.handleSubmit(onSubmit)();
            }
          }}
          className="space-y-4"
        >
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Goal Name</FormLabel>
                <FormControl>
                  <Input placeholder="Enter goal name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="smartGoal"
            render={({ field }) => (
              <FormItem>
                <FormLabel>SMART Goal Text</FormLabel>
                <FormControl>
                  <Textarea
                    id="assigned-goal-text"
                    placeholder="Describe the SMART goal... e.g. By [date], [student] will … in [opportunities] opportunities."
                    {...field}
                    rows={4}
                  />
                </FormControl>
                <PlaceholderChips textareaId="assigned-goal-text" value={field.value ?? ''}
                  onChange={v => form.setValue('smartGoal', v, { shouldDirty: true, shouldValidate: true })} />
                <FormMessage />
              </FormItem>
            )}
          />

          <ShownAs form={form} studentName={studentName} studentIep={studentIep} />

          <BlankFills form={form} goalType={goalToEdit.type} />

          <FormField
            control={form.control}
            name="dataCaptureType"
            render={({ field }) => (
              <FormItem>
                <FormLabel htmlFor="edit-goal-capture-type">Data Capture Method</FormLabel>
                {/* Built-in goal types and your custom goal types (or a new one, made in the builder). */}
                <GoalTypeSelect
                  id="edit-goal-capture-type"
                  type={(field.value || goalToEdit.type) as GoalType}
                  customType={form.watch('customType')}
                  placeholder="Select a data capture method"
                  onChange={(type, customType) => {
                    field.onChange(type);
                    form.setValue('customType', type === 'CUSTOM' ? customType : undefined, { shouldDirty: true });
                    // A custom type brings its own direction; a method with no direction choice keeps none.
                    if (type === 'CUSTOM' && customType) form.setValue('targetDirection', customType.direction, { shouldDirty: true });
                    else if (!hasTargetDirection(type)) form.setValue('targetDirection', undefined, { shouldDirty: true });
                  }}
                />
                <FormDescription>
                  This determines the type of data entry fields shown for this goal.
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          {(form.watch('dataCaptureType') || goalToEdit?.type) === 'TASK_ANALYSIS' && (
            <FormField
              control={form.control}
              name="taskSteps"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Task Steps</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={6}
                      placeholder={'One step per line, in order, e.g.\nTurn on water\nWet hands\nGet soap'}
                      value={Array.isArray(field.value) ? field.value.join('\n') : (field.value as unknown as string) ?? ''}
                      onChange={e => field.onChange(e.target.value)}
                    />
                  </FormControl>
                  <FormDescription>
                    One step per line, in order. In Data Entry each step is scored Independent, with a prompt level, or
                    Not done; the goal&apos;s measure is the percentage of steps done independently.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {(form.watch('dataCaptureType') || goalToEdit?.type) === 'ITEM_MASTERY' && (
            <FormField
              control={form.control}
              name="listItems"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Items</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={6}
                      placeholder={'One item per line, e.g.\nwant\nmore\nhelp'}
                      value={Array.isArray(field.value) ? field.value.join('\n') : (field.value as unknown as string) ?? ''}
                      onChange={e => field.onChange(e.target.value)}
                    />
                  </FormControl>
                  <FormDescription>
                    One item per line (words, signs, sounds or other targets), up to 100. In Data Entry each item tried is
                    marked correct or incorrect; the goal&apos;s measure is the percentage of items tried that were correct,
                    and an item counts as mastered once it is correct 3 sessions in a row.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {(form.watch('dataCaptureType') || goalToEdit?.type) === 'LANGUAGE_SAMPLE' && (
            <FormField
              control={form.control}
              name="sampleUnit"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Count utterances in</FormLabel>
                  <Select value={field.value ?? 'words'} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="words">Words (MLU-w)</SelectItem>
                      <SelectItem value="morphemes">Morphemes (MLU-m)</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    In Data Entry you tap the length of each utterance in this unit; the goal&apos;s measure is the mean
                    length of utterance (MLU). Sessions already recorded keep the unit they were counted in.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {(form.watch('dataCaptureType') || goalToEdit?.type) === 'VOCABULARY_GROWTH' && (
            <FormField
              control={form.control}
              name="wordCategory"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Target word type</FormLabel>
                  <Select value={field.value ?? 'all'} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {GOAL_WORD_CATEGORIES.map(cat => (
                        <SelectItem key={cat} value={cat}>{VOCAB_CATEGORY_META[cat].label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    In Data Entry you log words the student produces; unique unprompted words of this type accumulate toward the target count across sessions.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {(form.watch('dataCaptureType') || goalToEdit?.type) === 'GOAL_ATTAINMENT_SCALE' && (
            <GasLevelDescriptionsField
              values={form.watch('gasLevelDescriptions') ?? []}
              onChange={next => form.setValue('gasLevelDescriptions', next, { shouldDirty: true })}
            />
          )}

          <TargetDirectionField control={form.control} goalType={form.watch('dataCaptureType') || goalToEdit?.type} />

          {(() => {
            const targetInfo = goalMeasureInfo({
              type: form.watch('dataCaptureType') || goalToEdit?.type,
              targetDirection: form.watch('targetDirection'),
              customType: form.watch('customType'),
              wordCategory: form.watch('wordCategory'),
              commMeasure: form.watch('commMeasure'),
              plan: form.watch('plan'),
            });
            return (
          <FormField
            control={form.control}
            name="sessionTargetValue"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Session Target Value (Optional)</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    placeholder={targetInfo.min !== undefined && targetInfo.max !== undefined ? `e.g., 0 (${targetInfo.min} to ${targetInfo.max})` : 'e.g., 80 (for 80%)'}
                    {...field}
                    value={field.value ?? ''}
                    onChange={e => field.onChange(e.target.value === '' ? '' : Number(e.target.value))} // '' (not undefined, which react-hook-form replaces with the starting value) = no target
                    step="any" // decimals allowed (an MLU of 3.5, 2.5 minutes); without this the browser refuses them
                    min={targetInfo.min ?? 0}
                    max={targetInfo.max ?? 1000}
                  />
                </FormControl>
                <FormDescription>
                  Target percentage (0-100) for accuracy/fluency goals, a rating for qualitative goals (e.g. 4 out of 5), level (-2 to +2) for GAS goals, or a count/duration/seconds target.
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
            );
          })()}

          {/* Communication Functions goals: measured by different functions or by total uses (see CommMeasureFields). */}
          {(form.watch('dataCaptureType') ?? goalToEdit?.dataCaptureType ?? goalToEdit?.type) === 'COMMUNICATION_FUNCTIONS' && <CommMeasureFields control={form.control} />}

          <FormField
            control={form.control}
            name="targetDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Target Date (Optional)</FormLabel>
                <FormControl>
                  <Input type="date" {...field} value={(field.value as string | undefined) ?? ''} className="w-full sm:w-56" />
                </FormControl>
                <FormDescription>
                  When the goal&apos;s criteria should be met by (for example, the IEP&apos;s annual review date). It fills in &quot;[date]&quot; in the goal text and is shown with the target on the progress report.
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          {/* Progress monitoring: the aim line runs from the baseline to the target at the target date; mastery is
              the target met in a number of sessions in a row. Shown on Reports and the progress report. */}
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField
              control={form.control}
              name="baseline"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Baseline (Optional)</FormLabel>
                  <FormControl>
                    <Input type="number" step="any" min="-2" placeholder="e.g., 40" {...field} value={field.value ?? ''}
                      onChange={e => field.onChange(e.target.value === '' ? '' : Number(e.target.value))} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="baselineDate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Baseline Date (Optional)</FormLabel>
                  <FormControl>
                    <Input type="date" {...field} value={(field.value as string | undefined) ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="masterySessions"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Mastery: Sessions in a Row</FormLabel>
                  <FormControl>
                    <Input type="number" min="1" max="20" placeholder="3" {...field} value={field.value ?? ''}
                      onChange={e => field.onChange(e.target.value === '' ? '' : Number(e.target.value))} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <p className="-mt-2 text-sm text-muted-foreground">
            The baseline is where the student started, in the goal&apos;s measure (e.g. 40 for 40%). With a target and a
            target date it draws an aim line on the charts and shows whether the student is on track. The goal counts as
            mastered when the target is met in the set number of sessions in a row (3 if left blank), or in that many of
            the last observations when the goal plan below sets an observation window.
          </p>

          <GoalPlanFields
            plan={form.watch('plan')}
            onChange={next => form.setValue('plan', next, { shouldDirty: true })}
            modes={studentModes(students.find(s => s.id === studentId))}
            isCommTrials={toolTypeOf(captureNow ?? '') === 'COMMUNICATION_TRIALS'}
            mastery={masterySessions({ ...goalToEdit, masterySessions: Number(form.watch('masterySessions')) || undefined })}
          />

          <FormField
            control={form.control}
            name="isArchived"
            render={({ field }) => (
              <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3 shadow-sm">
                <div className="space-y-0.5">
                  <FormLabel>Archive Goal</FormLabel>
                  <FormDescription>
                    Archived goals are hidden from active lists but data is retained.
                  </FormDescription>
                </div>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </FormItem>
            )}
          />


          {methodKeepsData && recordedSessionCount > 0 && (
            <Alert>
              <Info className="h-4 w-4" />
              <AlertTitle>Past sessions are kept</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>
                  {goalTypeLabel({ type: captureBefore ?? '' })} and {goalTypeLabel({ type: captureNow ?? '' })} record
                  the same data, so this goal&apos;s {recordedSessionCount} recorded session{recordedSessionCount === 1 ? '' : 's'} keep
                  their results in charts and reports. Only the wording changes.
                </p>
                {directionWas !== directionNow && (
                  <p>
                    The goal will aim to {directionNow} instead of {directionWas}, so whether past sessions met the target is
                    judged that way. Change the target direction above to keep it as it was.
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {pendingCounts > 0 && (
            <Alert>
              <Info className="h-4 w-4" />
              <AlertTitle>Past sessions recorded as counts</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>
                  {pendingCounts} past session{pendingCounts === 1 ? ' was' : 's were'} recorded as counts before this goal
                  became {goalTypeLabel({ type: captureBefore ?? '' })}, so {pendingCounts === 1 ? 'it doesn\u2019t' : 'they don\u2019t'} show
                  in its reports. Convert them to make each counted time a correct trial (4 times becomes 4 of 4 correct).
                  {captureBefore === 'COMMUNICATION_TRIALS' ? ` Each trial is recorded as ${rowDefaultsText}; edit a session to change it.` : ''} Each
                  session keeps its count.
                </p>
                {overTrialLimit > 0 && (
                  <p>
                    {overTrialLimit} session{overTrialLimit === 1 ? ' has' : 's have'} a count over {MAX_TRIALS}, the most trials a
                    session can hold, so {overTrialLimit === 1 ? 'it gets' : 'they get'} {MAX_TRIALS} trials.
                  </p>
                )}
                {planUnsaved && (
                  <p>The goal plan has edits that aren&apos;t saved. Converting saves the plan too, so the trials follow it.</p>
                )}
                <Button type="button" size="sm" variant="outline" disabled={convertingNow || dataLoading} onClick={convertPendingCounts}>
                  {convertingNow ? 'Converting…' : `${planUnsaved ? 'Save plan and convert' : 'Convert'} ${pendingCounts} session${pendingCounts === 1 ? '' : 's'} to correct trials`}
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {convertsCounts && convertingCount > 0 && (
            <Alert>
              <Info className="h-4 w-4" />
              <AlertTitle>Past sessions become trials</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>
                  {convertingCount} of this goal&apos;s recorded sessions {convertingCount === 1 ? 'is' : 'are'} converted when you
                  save: each counted time becomes a correct trial (4 times becomes 4 of 4 correct). The counts didn&apos;t record
                  misses, so {convertedScoresCount ? 'these sessions show their counts as successes' : 'these sessions show 100%'} in
                  charts and reports; a session with a count of 0 has no trials. Each
                  session keeps its count, so switching back to {goalTypeLabel({ type: captureBefore ?? '' })} reads it as before.
                </p>
                {captureNow === 'COMMUNICATION_TRIALS' && (
                  <p>
                    Counts didn&apos;t record the mode or support, so each trial is recorded as {rowDefaultsText}. Edit a session
                    to change them.
                  </p>
                )}
                {overTrialLimit > 0 && (
                  <p>
                    {overTrialLimit} session{overTrialLimit === 1 ? ' has' : 's have'} a count over {MAX_TRIALS}, the most trials a
                    session can hold, so {overTrialLimit === 1 ? 'it gets' : 'they get'} {MAX_TRIALS} trials.
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {needsMethodConfirm && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Past sessions will be read with the new method</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>
                  This goal has {recordedSessionCount} recorded session{recordedSessionCount === 1 ? '' : 's'} measured
                  as {goalTypeLabel({ type: captureBefore ?? '', customType: goalToEdit?.customType })}. After the change they are measured
                  as {goalTypeLabel({ type: captureNow ?? '', customType: customNow })}, so past results can change or no longer
                  show in charts and reports. To keep them as they are, cancel and add a new goal for the new method instead.
                </p>
                <label className="flex items-center gap-2 font-medium">
                  <Checkbox checked={methodChangeUnderstood} onCheckedChange={v => setMethodChangeUnderstood(v === true)} />
                  I understand
                </label>
              </AlertDescription>
            </Alert>
          )}

          <GoalChangeSummary changes={changes} />

          <div className="flex justify-end gap-2 pt-4">
            <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting || dataLoading}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || dataLoading || (needsMethodConfirm && !methodChangeUnderstood)}>
              {isSubmitting || dataLoading ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Form>
    </GenericModal>
  );
}

/**
 * Fill in the Blanks: a box for each blank ("___") in the goal text, labelled with the words around it. A blank the
 * goal's target or mastery answers shows that value as its placeholder and is filled with it unless something is
 * typed. The goal is shown with its blanks filled; the text itself keeps them.
 */
function BlankFills({ form, goalType }: { form: ReturnType<typeof useForm<EditAssignedGoalFormData>>; goalType: Goal['type'] }) {
  const [text, target, mastery, fills, dataCaptureType, targetDirection] = form.watch([
    'smartGoal', 'sessionTargetValue', 'masterySessions', 'blankFills', 'dataCaptureType', 'targetDirection',
  ]);
  const blanks = findBlanks(text ?? '');
  if (blanks.length === 0) return null;
  const toNumber = (v: unknown) => (v === '' || v === undefined || v === null || Number.isNaN(Number(v)) ? undefined : Number(v));
  const automatic = automaticBlankValues(text ?? '', {
    type: goalType,
    dataCaptureType,
    targetDirection,
    sessionTargetValue: toNumber(target),
    masterySessions: toNumber(mastery),
  });
  const setFill = (index: number, value: string) => {
    const next = Array.from({ length: blanks.length }, (_, i) => (fills ?? [])[i] ?? '');
    next[index] = value;
    form.setValue('blankFills', next, { shouldDirty: true });
  };
  return (
    <fieldset className="space-y-2 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">Fill in the Blanks</legend>
      <p className="text-xs text-muted-foreground">
        What each blank in the goal text says when the goal is shown. Blanks the target answers fill in on their own
        (shown greyed); type to use something else.
      </p>
      {blanks.map(blank => (
        <div key={blank.index} className="space-y-1">
          <label htmlFor={`goal-blank-${blank.index}`} className="block text-xs text-muted-foreground">
            {blank.before ? `…${blank.before} ` : ''}<span className="font-semibold text-foreground">[blank {blank.index + 1}]</span>{blank.after ? ` ${blank.after}…` : ''}
          </label>
          <Input
            id={`goal-blank-${blank.index}`}
            value={(fills ?? [])[blank.index] ?? ''}
            placeholder={automatic[blank.index] ?? 'Leave empty to keep the blank'}
            onChange={e => setFill(blank.index, e.target.value)}
          />
        </div>
      ))}
    </fieldset>
  );
}


/**
 * The goal as it will be shown: blanks filled, the stated target ("80%", "4 out of 5") and consecutive sessions
 * matching the settings below, the target date and the student's name. Updates as the fields change.
 */
function ShownAs({ form, studentName, studentIep }: { form: ReturnType<typeof useForm<EditAssignedGoalFormData>>; studentName?: string; studentIep?: StudentIep }) {
  const [smartGoal, target, mastery, blankFills, targetDate, dataCaptureType, targetDirection, baseline, baselineDate, customType] =
    form.watch(['smartGoal', 'sessionTargetValue', 'masterySessions', 'blankFills', 'targetDate', 'dataCaptureType', 'targetDirection', 'baseline', 'baselineDate', 'customType']);
  const toNumber = (v: unknown) => (v === '' || v === undefined || v === null || Number.isNaN(Number(v)) ? undefined : Number(v));
  const shown = goalStatement({
    smartGoal, blankFills, targetDate: targetDate || undefined, sessionTargetValue: toNumber(target),
    masterySessions: toNumber(mastery), dataCaptureType, targetDirection, customType,
    baseline: toNumber(baseline), baselineDate: baselineDate || undefined,
  }, studentName, studentIep);
  if (!shown || shown === smartGoal) return null;
  return (
    <div className="rounded-md border border-dashed p-3 text-sm" aria-live="polite">
      <p className="mb-1 text-xs font-medium text-muted-foreground">As shown on the profile, Data Entry and reports</p>
      <p>{shown}</p>
    </div>
  );
}
