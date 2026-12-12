'use client';

import React, { useMemo, useRef, useState } from 'react';
import { PlusCircle, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useStudentData } from '@/hooks/use-student-data';
import { useToast } from '@/hooks/use-toast';
import { goalDirection, hasTargetDirection } from '@/lib/goal-constants';
import { goalMeasureInfo } from '@/lib/goal-measures';
import { generateUUID } from '@/lib/helpers';
import { AssignedGoalEditSchema } from '@/lib/schemas';
import { classifyGoal, goalDirectionFor, goalName, goalTarget, goalTargetDate, splitGoals } from '@/lib/student-import';
import type { CustomGoalType, Goal, GoalTemplate, GoalType, Student, TargetDirection } from '@/lib/types';
import { GoalTextPreview, PlaceholderChips } from './PlaceholderChips';
import GoalTypeSelect from './GoalTypeSelect';

// Writing a custom goal for a student (Assign / Create Goal → Write a custom goal). Only the goal text is needed:
// the name, goal type, target, direction and target date are suggested from its wording (the same reading as the
// student import, student-import.ts) and can each be changed; a field changed by hand stops following the text.
// The target date, baseline and mastery are set here too, and the goal can also be saved as a template.

const BEHAVIOR = hasTargetDirection;

type Overrides = Partial<{ name: string; type: GoalType; customType: CustomGoalType; target: string; direction: TargetDirection; targetDate: string }>;

/** What the goal text suggests (the goal, without a label such as "Speech:"), or nothing for an empty text. */
function suggestFromText(text: string, annualReview?: string) {
  const [first] = splitGoals(text);
  if (!first) return null;
  return {
    goalText: first.text,
    name: goalName(first.text),
    type: classifyGoal(first.text, first.area).type,
    targetDate: goalTargetDate(first.text) ?? annualReview ?? '',
  };
}

export default function CustomGoalForm({ student, disabled }: { student: Student; disabled?: boolean }) {
  const { assignGoalToStudent, addGoalTemplate } = useStudentData();
  const { toast } = useToast();
  const [text, setText] = useState('');
  // The template saved by the last try, kept until the goal is added (see save).
  const savedTemplateRef = useRef<GoalTemplate | null>(null);
  const [overrides, setOverrides] = useState<Overrides>({});
  const [baseline, setBaseline] = useState('');
  const [baselineDate, setBaselineDate] = useState('');
  const [mastery, setMastery] = useState('3');
  const [saveTemplate, setSaveTemplate] = useState(false);
  const [saving, setSaving] = useState(false);

  const suggested = useMemo(() => suggestFromText(text, student.iep?.annualReviewDate), [text, student.iep?.annualReviewDate]);
  // Each field: what was entered by hand, else what the text suggests.
  const name = overrides.name ?? suggested?.name ?? '';
  const type: GoalType = overrides.type ?? suggested?.type ?? 'DISCRETE_TRIALS';
  const customType = type === 'CUSTOM' ? overrides.customType : undefined;
  // The target and direction are read for the type in use, so choosing another type re-reads them.
  const target = overrides.target ?? (type === 'CUSTOM' && customType?.defaultTarget !== undefined ? String(customType.defaultTarget) : suggested ? String(goalTarget(type, suggested.goalText)) : '');
  const direction: TargetDirection = overrides.direction ?? (type === 'CUSTOM' && customType ? customType.direction : suggested ? goalDirectionFor(type, suggested.goalText) : undefined) ?? goalDirection({ type, customType });
  const targetDate = overrides.targetDate ?? suggested?.targetDate ?? student.iep?.annualReviewDate ?? '';
  const set = (field: keyof Overrides) => (value: string) => setOverrides(prev => ({ ...prev, [field]: value }));
  const fromText = (field: keyof Overrides) => !!suggested && overrides[field] === undefined;

  const info = goalMeasureInfo({ type, targetDirection: direction, customType });
  const minTarget = info.min ?? 0;
  const targetNumber = target === '' ? undefined : Number(target);
  const targetError = targetNumber === undefined ? null
    : Number.isNaN(targetNumber) || targetNumber < minTarget ? `Enter a number of ${minTarget} or more.`
    : info.max !== undefined && targetNumber > info.max ? `The most it can be is ${info.max}.` : null;
  const masteryNumber = Number(mastery);
  const baselineNumber = baseline === '' ? undefined : Number(baseline);
  const busy = disabled || saving;
  // Checked against Edit Goal's own rules (AssignedGoalEditSchema), so a goal added here can be edited and saved
  // later without first fixing fields nobody touched (a 2-letter name, short goal text, 2.5 sessions for mastery).
  const fieldErrors = useMemo(() => {
    const parsed = AssignedGoalEditSchema.safeParse({
      name: name.trim(),
      smartGoal: text.trim(),
      dataCaptureType: type,
      ...(customType ? { customType } : {}),
      ...(BEHAVIOR(type) ? { targetDirection: direction } : {}),
      sessionTargetValue: targetNumber,
      baseline: baselineNumber,
      masterySessions: mastery === '' ? undefined : masteryNumber,
    });
    const errors: Partial<Record<'name' | 'smartGoal' | 'sessionTargetValue' | 'baseline' | 'masterySessions', string>> = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof typeof errors;
        if (field in errors) continue;
        errors[field] = field === 'smartGoal' ? 'Goal text must be at least 10 characters.' : issue.message;
      }
    }
    return errors;
  }, [name, text, type, customType, direction, targetNumber, baselineNumber, mastery, masteryNumber]);
  const masteryError = mastery === '' ? 'Enter a whole number from 1 to 20.' : fieldErrors.masterySessions;
  const canSave = !!text.trim() && !!name.trim() && !targetError && !masteryError && Object.keys(fieldErrors).length === 0;

  const reset = () => {
    savedTemplateRef.current = null;
    setText(''); setOverrides({}); setBaseline(''); setBaselineDate(''); setMastery('3'); setSaveTemplate(false);
  };

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      let template: GoalTemplate | null = null;
      // A template saved by an earlier try whose goal then couldn't be added is used again, not saved twice.
      const earlier = savedTemplateRef.current;
      if (saveTemplate && earlier && earlier.name === name.trim() && earlier.type === type && earlier.smartGoalPrompt === text.trim()) {
        template = earlier;
      } else if (saveTemplate) {
        template = await addGoalTemplate({
          name: name.trim(), type, smartGoalPrompt: text.trim(), generatedSmartGoal: text.trim(), category: 'Custom',
          ...(customType ? { customType } : {}),
          ...(targetNumber !== undefined ? { sessionTargetValue: targetNumber } : {}),
          ...(BEHAVIOR(type) ? { targetDirection: direction } : {}),
        });
        if (!template) return; // Not saved (the error was shown); the goal isn't added either.
        savedTemplateRef.current = template;
      }
      const goal: Goal = {
        id: generateUUID(),
        name: name.trim(),
        type,
        smartGoal: text.trim(),
        ...(customType ? { customType } : {}),
        ...(targetNumber !== undefined ? { sessionTargetValue: targetNumber } : {}),
        ...(BEHAVIOR(type) ? { targetDirection: direction } : {}),
        ...(targetDate ? { targetDate } : {}),
        ...(baselineNumber !== undefined && !Number.isNaN(baselineNumber) ? { baseline: baselineNumber } : {}),
        ...(baselineDate ? { baselineDate } : {}),
        ...(masteryNumber !== 3 ? { masterySessions: masteryNumber } : {}),
        ...(template ? { templateId: template.id } : {}),
      };
      // Not added (the storage error was shown): the form keeps what was typed, so it can be added again.
      if (!(await assignGoalToStudent(student.id, goal))) return;
      toast({ title: 'Goal added', description: `"${goal.name}" was added for ${student.name}${template ? ' and saved as a template' : ''}.` });
      reset();
    } catch {
      toast({ title: 'Error', description: 'The goal couldn\'t be added.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const hint = (field: keyof Overrides) => (fromText(field) ? <span className="ml-1 text-xs font-normal text-muted-foreground">(from the goal text)</span> : null);

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="customGoalSmartText">Goal text</Label>
        <Textarea
          id="customGoalSmartText"
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="Type or paste the goal, e.g. By [date], [student] will produce /s/ in words with 80% accuracy in 4 out of 5 opportunities."
          rows={3}
          disabled={busy}
        />
        <PlaceholderChips textareaId="customGoalSmartText" value={text} onChange={setText} disabled={busy} />
        {text.trim() && fieldErrors.smartGoal && <p className="text-xs text-destructive">{fieldErrors.smartGoal}</p>}
        {suggested && (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Wand2 className="h-3.5 w-3.5" aria-hidden /> The name, type, target and target date below are filled in from the goal text. Change any that are wrong.
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="customGoalName">Goal name{hint('name')}</Label>
          <Input id="customGoalName" value={name} onChange={e => set('name')(e.target.value)} placeholder="e.g. Follow 2-step directions" disabled={busy}
            aria-invalid={!!name.trim() && !!fieldErrors.name} />
          {name.trim() && fieldErrors.name && <p className="text-xs text-destructive">{fieldErrors.name}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="customGoalType">Goal type (how data is recorded){hint('type')}</Label>
          <GoalTypeSelect
            id="customGoalType"
            type={type}
            customType={customType}
            onChange={(nextType, nextCustom) => {
              setOverrides(prev => ({
                ...prev,
                type: nextType,
                customType: nextCustom,
                ...(nextCustom ? {
                  target: nextCustom.defaultTarget !== undefined ? String(nextCustom.defaultTarget) : prev.target,
                  direction: nextCustom.direction,
                } : {}),
              }));
            }}
            disabled={busy}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="customGoalSessionTarget">Target: {info.label.toLowerCase()}{info.unit ? ` (${info.unit.trim()})` : ''}{hint('target')}</Label>
          <Input id="customGoalSessionTarget" type="number" step="any" inputMode="decimal" min={minTarget} max={info.max} value={target}
            onChange={e => set('target')(e.target.value)} disabled={busy} aria-invalid={!!targetError} />
          {(targetError || fieldErrors.sessionTargetValue) && <p className="text-xs text-destructive">{targetError || fieldErrors.sessionTargetValue}</p>}
        </div>
        {BEHAVIOR(type) && (
          <div className="space-y-1">
            <Label htmlFor="customGoalDirection">Aim to{hint('direction')}</Label>
            <Select value={direction} onValueChange={v => set('direction')(v)} disabled={busy}>
              <SelectTrigger id="customGoalDirection"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="decrease">Decrease (target is the most allowed)</SelectItem>
                <SelectItem value="increase">Increase (target is the least needed)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="customGoalTargetDate">Target date{hint('targetDate')}</Label>
          <Input id="customGoalTargetDate" type="date" value={targetDate} onChange={e => set('targetDate')(e.target.value)} disabled={busy} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="customGoalMastery">Mastery: sessions in a row</Label>
          <Input id="customGoalMastery" type="number" inputMode="numeric" step={1} min={1} max={20} value={mastery} onChange={e => setMastery(e.target.value)} disabled={busy}
            aria-invalid={!!masteryError} />
          {masteryError && <p className="text-xs text-destructive">{masteryError}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="customGoalBaseline">Baseline (optional)</Label>
          <Input id="customGoalBaseline" type="number" step="any" inputMode="decimal" min={-2} value={baseline} onChange={e => setBaseline(e.target.value)}
            placeholder={info.unit === '%' ? 'e.g. 40' : ''} disabled={busy} aria-invalid={!!fieldErrors.baseline} />
          {fieldErrors.baseline && <p className="text-xs text-destructive">{fieldErrors.baseline}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="customGoalBaselineDate">Baseline date (optional)</Label>
          <Input id="customGoalBaselineDate" type="date" value={baselineDate} onChange={e => setBaselineDate(e.target.value)} disabled={busy} />
        </div>
      </div>

      <GoalTextPreview studentName={student.name} studentIep={student.iep}
        goal={{ smartGoal: text, type, customType, targetDirection: direction, sessionTargetValue: targetNumber, targetDate: targetDate || undefined,
          masterySessions: masteryNumber || undefined, blankFills: undefined, baseline: baseline === '' ? undefined : Number(baseline), baselineDate: baselineDate || undefined }} />

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <label htmlFor="customGoalSaveTemplate" className="flex items-center gap-2 text-sm">
          <Checkbox id="customGoalSaveTemplate" checked={saveTemplate} onCheckedChange={v => setSaveTemplate(v === true)} disabled={busy} />
          Also save as a template, to give to other students
        </label>
        <Button type="button" onClick={() => void save()} disabled={!canSave || busy}>
          <PlusCircle className="mr-2 h-4 w-4" aria-hidden />
          {saving ? 'Adding…' : `Add Goal for ${student.name.split(/\s+/)[0]}`}
        </Button>
      </div>
    </div>
  );
}
