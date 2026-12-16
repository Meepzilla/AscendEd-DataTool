// The session note for a Communication Trials goal, generated from the data, in a fixed order:
//   context → communication action → mode → support → result → next step.
// Only the next step is typed (optional, `nextStep` in the goal's session data); everything else is read from the
// rows and the goal plan each time it is shown, so the note always matches the data and is never stored twice.
// Access barriers are not part of it (they are shown with the session, apart from any result).

import type { Goal } from './types';
import { commTrialsResultText, modeLabel, summarizeCommTrials, supportLabel, type CommMode } from './communication-trials';
import { criterionMeasure, criterionMeasureInfo, criterionOf, trialRulesOf } from './goal-plan';
import { effectiveContext } from './comm-views';

export const NEXT_STEP_MAX = 200;

export const NOTE_PARTS = ['context', 'action', 'mode', 'support', 'result', 'next'] as const;
export type NotePart = typeof NOTE_PARTS[number];
export const NOTE_PART_LABELS: Record<NotePart, string> = {
  context: 'Context', action: 'Communication action', mode: 'Mode', support: 'Support', result: 'Result', next: 'Next step',
};

export interface SessionNoteLine { part: NotePart; label: string; text: string }

/** The typed next step, trimmed and capped; empty when none. */
export function nextStepOf(data: Record<string, any> | undefined): string {
  return typeof data?.nextStep === 'string' ? data.nextStep.trim().slice(0, NEXT_STEP_MAX) : '';
}

/**
 * The note's lines, in order. Null when the session has no opportunities. A part with nothing to say (no context,
 * no next step) is left out rather than shown blank.
 */
export function commSessionNote(goal: Pick<Goal, 'name' | 'plan'>, data: Record<string, any> | undefined, modes: CommMode[]): SessionNoteLine[] | null {
  const rules = trialRulesOf(goal);
  const s = summarizeCommTrials(data, rules);
  if (s.attempts === 0) return null;
  const lines: SessionNoteLine[] = [];
  const add = (part: NotePart, text: string) => { if (text) lines.push({ part, label: NOTE_PART_LABELS[part], text }); };

  const c = effectiveContext(goal, data);
  add('context', [c.setting, c.partner && `with ${c.partner}`, c.material && `using ${c.material}`].filter(Boolean).join(', '));
  add('action', goal.plan?.response || goal.name);
  add('mode', [...s.byMode].sort((a, b) => b.count - a.count).map(m => `${modeLabel(modes, m.mode)} (${m.count})`).join(', '));

  const used = Object.entries(s.bySupport).filter(([, n]) => n > 0).map(([code, n]) => `${code} ×${n}`).join(', ');
  add('support', s.leastSupport
    ? `Least support for a success: ${s.leastSupport} (${supportLabel(s.leastSupport).toLowerCase()}). Used: ${used}.`
    : `No success at a ranked support level. Used: ${used}.`);

  let result = commTrialsResultText(data, rules);
  if (criterionOf(goal) !== 'percent') {
    const value = criterionMeasure(goal, data);
    const info = criterionMeasureInfo(goal);
    result = `${info.label}: ${value === null ? 'not scored' : `${Math.round(value * 10) / 10}${info.unit}`} (${result})`;
  }
  add('result', result);
  add('next', nextStepOf(data));
  return lines;
}

/** The note as one paragraph, e.g. for the session details window. */
export function sessionNoteText(lines: SessionNoteLine[] | null): string {
  if (!lines) return '';
  return lines.map(l => `${l.label}: ${l.text.replace(/\.$/, '')}.`).join(' ');
}
