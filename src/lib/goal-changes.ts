import type { CustomGoalType, Goal, GoalTemplate, Student, TargetDirection } from '@/lib/types';
import { goalTypeLabel } from '@/lib/helpers';
import { formatGasLevel } from '@/lib/gas';
import { isGoalWordCategory, VOCAB_CATEGORY_META } from '@/lib/vocabulary-growth';
import { planChanges } from '@/lib/goal-plan';
import { modeLabel, studentModes } from '@/lib/communication-trials';

const commMeasureLabel = (measure: 'functions' | 'uses' | undefined) =>
  measure === 'uses' ? 'Total uses (all functions)' : 'Different functions';

/** One changed field in a goal editor: its label and the old and new values as shown. */
export interface GoalChange {
  label: string;
  from: string;
  to: string;
}

const NOT_SET = 'Not set';
const BLANK = '(blank)';

/** A form number that may be blank: '' and undefined both mean "not set". */
const toNumber = (v: unknown): number | undefined =>
  v === '' || v === undefined || v === null || Number.isNaN(Number(v)) ? undefined : Number(v);

const normText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const formatDate = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return NOT_SET;
  const d = new Date(`${s}T12:00:00`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const formatTarget = (v: unknown): string => {
  const n = toNumber(v);
  return n === undefined ? 'No target' : String(n);
};

/** A baseline: a number, or "Not set" (not "No target", which is the target's wording). */
const formatBaseline = (v: unknown): string => {
  const n = toNumber(v);
  return n === undefined ? NOT_SET : String(n);
};

const formatDirection = (v: unknown): string => {
  if (v === 'decrease') return 'Decrease (target is a maximum)';
  if (v === 'increase') return 'Increase (target is a minimum)';
  return 'Default for this goal type';
};

const truncate = (s: string, max = 120): string => (s.length > max ? `${s.slice(0, max)}…` : s);

const textChange = (label: string, from: string, to: string): GoalChange | null =>
  normText(from) === normText(to) ? null : { label, from: truncate(normText(from) || BLANK), to: truncate(normText(to) || BLANK) };

const push = (changes: GoalChange[], change: GoalChange | null) => {
  if (change) changes.push(change);
};

/**
 * The data capture method line: the method, and for a custom goal type which type. Swapping one custom type for
 * another changes how the goal is measured as much as switching built-in methods, so it is listed too. `customType`
 * left out of the values (not given at all) counts as unchanged.
 */
function captureChange(
  originalCapture: string, originalCustom: CustomGoalType | undefined,
  values: { dataCaptureType?: string; customType?: CustomGoalType },
  fallbackType: string,
): GoalChange | null {
  if (values.dataCaptureType === undefined && !('customType' in values)) return null;
  const capture = values.dataCaptureType || fallbackType;
  const custom = 'customType' in values ? values.customType : originalCustom;
  const customSwapped = capture === 'CUSTOM' && originalCapture === 'CUSTOM' && (custom?.id ?? null) !== (originalCustom?.id ?? null);
  if (capture === originalCapture && !customSwapped) return null;
  return { label: 'Data capture method', from: goalTypeLabel(originalCapture, originalCustom), to: goalTypeLabel(capture, custom) };
}

/**
 * What changed between a student's assigned goal and its current editor values, as plain
 * old-to-new lines. Only fields that actually differ are listed, so an untouched editor
 * shows nothing.
 */
export interface AssignedGoalFormValues {
  name?: string;
  smartGoal?: string;
  sessionTargetValue?: number | string;
  sessionTargetUses?: number | string;
  commMeasure?: 'functions' | 'uses';
  commCountsEmerging?: boolean;
  targetDate?: string;
  taskSteps?: string | string[];
  listItems?: string | string[];
  sampleUnit?: string;
  wordCategory?: string;
  baseline?: number | string;
  baselineDate?: string;
  gasLevelDescriptions?: string[];
  masterySessions?: number | string;
  blankFills?: string[];
  targetDirection?: TargetDirection;
  isArchived?: boolean;
  dataCaptureType?: string;
  customType?: CustomGoalType;
  /** The goal plan (goal-plan.ts); compared field by field. */
  plan?: unknown;
}

export function assignedGoalChanges(original: Goal, values: AssignedGoalFormValues): GoalChange[] {
  // A field left out of `values` counts as unchanged; a field set to '' counts as cleared.
  // The editors always watch every field, so in practice all of them are present.
  const changes: GoalChange[] = [];
  if (values.name !== undefined) push(changes, textChange('Goal name', original.name, values.name));
  if (values.smartGoal !== undefined) push(changes, textChange('Goal text', original.smartGoal, values.smartGoal));

  push(changes, captureChange(original.dataCaptureType ?? original.type, original.customType, values, original.type));

  if (values.taskSteps !== undefined) {
    const taskSteps = Array.isArray(values.taskSteps) ? values.taskSteps.join('\n') : values.taskSteps;
    const originalSteps = (original.taskSteps ?? []).join('\n');
    if (normText(taskSteps) !== normText(originalSteps)) {
      const fromCount = originalSteps ? originalSteps.split('\n').filter(l => l.trim()).length : 0;
      const toCount = taskSteps ? taskSteps.split('\n').filter(l => l.trim()).length : 0;
      const reworded = fromCount === toCount;
      changes.push({
        label: 'Task steps',
        from: reworded ? `${fromCount} steps (reworded)` : `${fromCount} steps`,
        to: reworded ? `${toCount} steps (reworded)` : `${toCount} steps`,
      });
    }
  }

  if (values.listItems !== undefined) {
    const items = Array.isArray(values.listItems) ? values.listItems.join('\n') : values.listItems;
    const originalItems = (original.listItems ?? []).join('\n');
    if (normText(items) !== normText(originalItems)) {
      const count = (text: string) => (text ? text.split('\n').filter(l => l.trim()).length : 0);
      const fromCount = count(originalItems);
      const toCount = count(items);
      const reworded = fromCount === toCount;
      changes.push({
        label: 'Items',
        from: reworded ? `${fromCount} items (reworded)` : `${fromCount} items`,
        to: reworded ? `${toCount} items (reworded)` : `${toCount} items`,
      });
    }
  }

  if (values.sampleUnit !== undefined && (values.sampleUnit || 'words') !== (original.sampleUnit || 'words')) {
    changes.push({ label: 'Count utterances in', from: original.sampleUnit || 'words', to: values.sampleUnit || 'words' });
  }
  if (values.wordCategory !== undefined && (values.wordCategory || 'all') !== (original.wordCategory || 'all')) {
    const labelOf = (v?: string) => (isGoalWordCategory(v) ? VOCAB_CATEGORY_META[v].label : VOCAB_CATEGORY_META.all.label);
    changes.push({ label: 'Target word type', from: labelOf(original.wordCategory), to: labelOf(values.wordCategory) });
  }

  if (values.gasLevelDescriptions !== undefined) {
    const originalGas = Array.from({ length: 5 }, (_, i) => original.gasLevelDescriptions?.[i] ?? '');
    values.gasLevelDescriptions.forEach((desc, i) => {
      if (i >= 5) return;
      if (normText(desc) !== normText(originalGas[i])) {
        changes.push({
          label: `Level ${formatGasLevel(i - 2)} description`,
          from: truncate(normText(originalGas[i]) || BLANK, 80),
          to: truncate(normText(desc) || BLANK, 80),
        });
      }
    });
  }

  if (values.sessionTargetValue !== undefined && formatTarget(values.sessionTargetValue) !== formatTarget(original.sessionTargetValue)) {
    changes.push({ label: 'Session target', from: formatTarget(original.sessionTargetValue), to: formatTarget(values.sessionTargetValue) });
  }
  if (values.sessionTargetUses !== undefined && formatTarget(values.sessionTargetUses) !== formatTarget(original.sessionTargetUses)) {
    changes.push({ label: 'Minimum uses per session', from: formatTarget(original.sessionTargetUses), to: formatTarget(values.sessionTargetUses) });
  }
  if (values.commMeasure !== undefined && (values.commMeasure || 'functions') !== (original.commMeasure || 'functions')) {
    changes.push({ label: 'Measure progress by', from: commMeasureLabel(original.commMeasure), to: commMeasureLabel(values.commMeasure) });
  }
  if (values.commCountsEmerging !== undefined && values.commCountsEmerging !== (original.commCountsEmerging === true)) {
    changes.push({ label: 'Count emerging forms toward the goal', from: original.commCountsEmerging ? 'Yes' : 'No', to: values.commCountsEmerging ? 'Yes' : 'No' });
  }
  if (values.targetDate !== undefined && formatDate(values.targetDate) !== formatDate(original.targetDate)) {
    changes.push({ label: 'Target date', from: formatDate(original.targetDate), to: formatDate(values.targetDate) });
  }
  if (values.baseline !== undefined && formatBaseline(values.baseline) !== formatBaseline(original.baseline)) {
    changes.push({ label: 'Baseline', from: formatBaseline(original.baseline), to: formatBaseline(values.baseline) });
  }
  if (values.baselineDate !== undefined && formatDate(values.baselineDate) !== formatDate(original.baselineDate)) {
    changes.push({ label: 'Baseline date', from: formatDate(original.baselineDate), to: formatDate(values.baselineDate) });
  }
  if (values.masterySessions !== undefined && toNumber(values.masterySessions) !== toNumber(original.masterySessions)) {
    const from = toNumber(original.masterySessions);
    const to = toNumber(values.masterySessions);
    changes.push({
      label: 'Mastery: sessions in a row',
      from: from === undefined ? 'Not set (3 by default)' : String(from),
      to: to === undefined ? 'Not set (3 by default)' : String(to),
    });
  }
  if (values.targetDirection !== undefined && formatDirection(values.targetDirection) !== formatDirection(original.targetDirection)) {
    changes.push({ label: 'Goal direction', from: formatDirection(original.targetDirection), to: formatDirection(values.targetDirection) });
  }
  if (values.isArchived !== undefined && !!values.isArchived !== !!original.isArchived) {
    changes.push({ label: 'Archived', from: original.isArchived ? 'Yes' : 'No', to: values.isArchived ? 'Yes' : 'No' });
  }

  if (values.blankFills !== undefined) {
    const originalFills = original.blankFills ?? [];
    const blankCount = Math.max(values.blankFills.length, originalFills.length);
    for (let i = 0; i < blankCount; i += 1) {
      if (normText(values.blankFills[i] ?? '') !== normText(originalFills[i] ?? '')) {
        changes.push({
          label: `Blank ${i + 1} fill`,
          from: truncate(normText(originalFills[i] ?? '') || BLANK, 80),
          to: truncate(normText(values.blankFills[i] ?? '') || BLANK, 80),
        });
      }
    }
  }
  if ('plan' in values) {
    const modes = studentModes(null);
    changes.push(...planChanges(original.plan, values.plan, id => modeLabel(modes, id)));
  }
  return changes;
}

/** Same old-to-new summary for the goal template editor, which edits the template itself. */
export interface GoalTemplateFormValues {
  name?: string;
  type?: string;
  dataCaptureType?: string;
  smartGoalPrompt?: string;
  generatedSmartGoal?: string;
  gasLevelDescriptions?: string[];
  wordCategory?: string;
  sessionTargetValue?: number | string;
  sessionTargetUses?: number | string;
  commMeasure?: 'functions' | 'uses';
  commCountsEmerging?: boolean;
  targetDirection?: TargetDirection;
  customType?: CustomGoalType;
}

export function goalTemplateChanges(original: GoalTemplate, values: GoalTemplateFormValues): GoalChange[] {
  // A field left out of `values` counts as unchanged; a field set to '' counts as cleared.
  const changes: GoalChange[] = [];
  if (values.name !== undefined) push(changes, textChange('Template name', original.name, values.name));
  if (values.smartGoalPrompt !== undefined) push(changes, textChange('Goal description', original.smartGoalPrompt, values.smartGoalPrompt));
  if (values.generatedSmartGoal !== undefined) push(changes, textChange('Final SMART goal', original.generatedSmartGoal, values.generatedSmartGoal));

  if (values.type !== undefined && values.type !== original.type) {
    changes.push({ label: 'Clinical goal category', from: goalTypeLabel(original.type), to: goalTypeLabel(values.type) });
  }
  push(changes, captureChange(original.dataCaptureType ?? original.type, original.customType, values, values.type ?? original.type));
  if (values.wordCategory !== undefined && (values.wordCategory || 'all') !== (original.wordCategory || 'all')) {
    const labelOf = (v?: string) => (isGoalWordCategory(v) ? VOCAB_CATEGORY_META[v].label : VOCAB_CATEGORY_META.all.label);
    changes.push({ label: 'Target word type', from: labelOf(original.wordCategory), to: labelOf(values.wordCategory) });
  }
  if (values.sessionTargetValue !== undefined && formatTarget(values.sessionTargetValue) !== formatTarget(original.sessionTargetValue)) {
    changes.push({ label: 'Session target', from: formatTarget(original.sessionTargetValue), to: formatTarget(values.sessionTargetValue) });
  }
  if (values.sessionTargetUses !== undefined && formatTarget(values.sessionTargetUses) !== formatTarget(original.sessionTargetUses)) {
    changes.push({ label: 'Minimum uses per session', from: formatTarget(original.sessionTargetUses), to: formatTarget(values.sessionTargetUses) });
  }
  if (values.commMeasure !== undefined && (values.commMeasure || 'functions') !== (original.commMeasure || 'functions')) {
    changes.push({ label: 'Measure progress by', from: commMeasureLabel(original.commMeasure), to: commMeasureLabel(values.commMeasure) });
  }
  if (values.commCountsEmerging !== undefined && values.commCountsEmerging !== (original.commCountsEmerging === true)) {
    changes.push({ label: 'Count emerging forms toward the goal', from: original.commCountsEmerging ? 'Yes' : 'No', to: values.commCountsEmerging ? 'Yes' : 'No' });
  }
  if (values.gasLevelDescriptions !== undefined) {
    const originalGas = Array.from({ length: 5 }, (_, i) => original.gasLevelDescriptions?.[i] ?? '');
    values.gasLevelDescriptions.forEach((desc, i) => {
      if (i >= 5) return;
      if (normText(desc) !== normText(originalGas[i])) {
        changes.push({
          label: `Level ${formatGasLevel(i - 2)} description`,
          from: normText(originalGas[i]) || BLANK,
          to: truncate(normText(desc) || BLANK, 80),
        });
      }
    });
  }
  if (values.targetDirection !== undefined && formatDirection(values.targetDirection) !== formatDirection(original.targetDirection)) {
    changes.push({ label: 'Goal direction', from: formatDirection(original.targetDirection), to: formatDirection(values.targetDirection) });
  }
  return changes;
}

/** A student's goals with one more added (assigning a goal to a student). */
export function goalsWithAdded(goals: Goal[], goal: Goal): Goal[] {
  return [...goals, goal];
}

/**
 * A copy of one of a student's goals, to edit into a similar goal: every setting (type, target, plan, steps,
 * items, baseline, dates, custom type) is kept, with a new id and a name that tells it apart ("Name (copy)",
 * then "(copy 2)" and so on). The copy is active even when the original is archived. Recorded data stays
 * with the original: sessions refer to goals by id.
 */
export function duplicateGoal(source: Goal, goals: Goal[], id: string): Goal {
  const copy = structuredClone(source) as Goal;
  delete copy.isArchived;
  const names = new Set(goals.map(g => g.name.trim().toLowerCase()));
  const base = source.name.replace(/\s*\(copy(?: \d+)?\)$/i, '').trim() || source.name.trim();
  let name = `${base} (copy)`;
  for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} (copy ${n})`;
  return { ...copy, id, name };
}

/** A student's goals with a copy placed right after its original (or at the end if the original is gone). */
export function goalsWithDuplicate(goals: Goal[], sourceId: string, copy: Goal): Goal[] {
  const at = goals.findIndex(g => g.id === sourceId);
  return at < 0 ? [...goals, copy] : [...goals.slice(0, at + 1), copy, ...goals.slice(at + 1)];
}

/** A student's goals without the named one (removing a goal from a student). */
export function goalsWithout(goals: Goal[], goalId: string): Goal[] {
  return goals.filter(g => g.id !== goalId);
}

/** A student's goals with the named one updated in place (editing an assigned goal). */
export function goalsWithUpdated(goals: Goal[], goalId: string, data: Partial<Goal>): Goal[] {
  return goals.map(g => (g.id === goalId ? { ...g, ...data } : g));
}

/**
 * The students list with one student's goals replaced by `change` applied to that student's
 * goals as they stand in `students` right now, and the record marked updated at `updatedAt`.
 * Goal changes are computed through this, from the latest stored list at the moment of the
 * write: a goals list built from an older snapshot and written back over the record would
 * silently undo any goal change that landed in between. Null when the student isn't there.
 */
export function withStudentGoals(
  students: Student[],
  studentId: string,
  change: (goals: Goal[]) => Goal[],
  updatedAt: string,
): Student[] | null {
  if (!students.some(s => s.id === studentId)) return null;
  return students.map(s => (s.id === studentId ? { ...s, goals: change(s.goals), updatedAt } : s));
}
