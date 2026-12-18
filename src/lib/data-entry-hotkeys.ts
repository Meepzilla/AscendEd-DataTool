import type { GoalType, TrialStatus } from './types';
import { PROMPT_HOTKEY_MAP } from './promptConstants';
import { GOAL_TYPES_WITHOUT_PROMPT_COUNTERS, alignTimes } from './goal-constants';
import { storedTrialCount } from './goal-input-logic';
import { scoreNextStep, type StepLevel } from './task-analysis';
import { scoreNextItem } from './item-mastery';
import { KEY_PREFIX } from './storage-names';

// Data Entry hotkeys that record data for the focused goal (see Help → Hotkeys):
//   C = correct, N = incorrect, B = approximate (Blocks for fluency); R/H/J = fluency repetitions,
//   prolongations, interjections; D/V/G/P/F/I = prompt levels (I also counts a correct response).
// Discrete and sequenced trials: C/N/B fill the next unscored trial. Behavior frequency: C adds an occurrence.
// Task analysis: C (independent), N (not done) and the prompt keys score the next unscored step.
// Item mastery: C and N mark the next unmarked item correct or incorrect.

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}

/**
 * The key a hotkey event stands for, as an upper-case letter or digit ("A", "1") or "ENTER" (or "" for no hotkey).
 * Usually the character typed, so the keys follow the keyboard's layout (C on a Dvorak or AZERTY keyboard is the
 * key labelled C). With Alt (Option) held, a plain letter or digit typed still counts as itself (Windows/Linux
 * AZERTY Alt + the key labelled A is "a"). On macOS/iPadOS, Option+letter produces a symbol in event.key, so
 * falling back to event.code would read the US physical key (Mac French AZERTY Option+A has code KeyQ, which
 * would trigger Alt+Q and remove the student); instead, when Option is held on Mac without a plain letter or digit
 * in event.key, return no hotkey. On non-Mac platforms, Alt + a non-ASCII key still falls back to event.code.
 * Without Alt, the physical key is used for a digit-row key that types a symbol or accented letter (AZERTY's
 * unshifted 1 is "&", 2 is "é") and for a letter key that types a non-Latin letter (a Cyrillic or Greek layout).
 * A Latin letter outside a–z on a letter key (Turkish ü, ç, ı) is a letter of its own: it is no shortcut, rather
 * than the US key in its place (ü sits on the US G key, which would record a Gestural prompt).
 */
export function hotkeyChar(event: Pick<KeyboardEvent, 'code' | 'key'> & { altKey?: boolean }): string {
  const code = event.code || '';
  const key = event.key || '';
  const fromCode = (letters: boolean): string | null => {
    if (letters && /^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.slice(-1);
    return null;
  };
  if (code === 'Enter' || code === 'NumpadEnter' || key === 'Enter') return 'ENTER';
  if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase();
  if (event.altKey) return isMacPlatform() ? '' : (fromCode(true) ?? key.toUpperCase());
  // A typed character that isn't a plain letter or digit: a symbol on the digit row, or a non-Latin letter.
  const letter = key.length === 1 && /\p{L}/u.test(key);
  const latinLetter = letter && /\p{Script=Latin}/u.test(key);
  // Kept as typed (not upper-cased: Turkish ı would become I), so it matches no shortcut.
  if (latinLetter) return fromCode(false) ?? key;
  return fromCode(letter) ?? key.toUpperCase();
}

/** Whether a dialog is open (its own keys, and Ctrl+Enter, belong to it). */
export function dialogIsOpen(): boolean {
  return !!document.querySelector('[role="dialog"], [role="alertdialog"]');
}

/**
 * Whether keyboard input should go to a text field, an open dialog, or an open list or menu instead of the hotkeys.
 * A list or menu (a student picker, Load Group, an interval method) takes letters to jump to an item, and focus is
 * on one of its items, which is not a text field.
 */
export function hotkeysBlocked(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  const typing = !!target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);
  const inListOrMenu = !!target?.closest?.('[role="listbox"], [role="menu"], [role="menubar"], [role="combobox"][aria-expanded="true"]');
  const listOrMenuOpen = !!document.querySelector('[role="listbox"], [role="menu"]');
  return typing || inListOrMenu || listOrMenuOpen || dialogIsOpen();
}

// Correct / incorrect count fields for each count-based goal type.
const COUNT_FIELDS: Partial<Record<GoalType, { correct: string; incorrect: string; approximate?: string }>> = {
  ARTICULATION: { correct: 'correct', incorrect: 'incorrect', approximate: 'approximate' },
  AAC: { correct: 'correct', incorrect: 'incorrect', approximate: 'approximate' },
  LANGUAGE_COMPREHENSION: { correct: 'questionsCorrect', incorrect: 'questionsIncorrect', approximate: 'approximate' },
  LANGUAGE_EXPRESSION: { correct: 'successfulResponses', incorrect: 'unsuccessfulResponses', approximate: 'approximate' },
  PHONOLOGICAL_PROCESSES: { correct: 'correctProductions', incorrect: 'incorrectProductions', approximate: 'approximate' },
  FEEDING_SWALLOWING: { correct: 'trialsAccepted', incorrect: 'trialsRefused' },
  INTELLIGIBILITY: { correct: 'understood', incorrect: 'notUnderstood', approximate: 'partlyUnderstood' },
};

const FLUENCY_KEYS: Record<string, string> = { B: 'blocks', R: 'repetitions', H: 'prolongations', J: 'interjections' };

// Goal types entered on the trial grid.
const TRIAL_GRID_TYPES: GoalType[] = ['DISCRETE_TRIALS', 'SEQUENCED_TRIALS', 'COMMUNICATION_OPPORTUNITIES'];

const add = (data: Record<string, any>, field: string, amount = 1) => ({ ...data, [field]: (Number(data[field]) || 0) + amount });

function fillNextTrial(data: Record<string, any>, status: TrialStatus): Record<string, any> | null {
  const trials: TrialStatus[] = Array.isArray(data.trials) ? [...data.trials] : Array(storedTrialCount(data.numberOfTrials)).fill('untouched');
  const next = trials.indexOf('untouched');
  if (next === -1) return null;
  trials[next] = status;
  return { ...data, trials };
}

/** Records a "correct" response for the goal type (C, and I for independent). */
function addCorrect(type: GoalType, data: Record<string, any>): Record<string, any> | null {
  if (TRIAL_GRID_TYPES.includes(type)) return fillNextTrial(data, 'correct');
  if (type === 'BEHAVIOR_FREQUENCY' || type === 'COMMUNICATION_COUNT') {
    const count = Number(data.count) || 0;
    return { ...data, count: count + 1, occurrenceTimes: [...alignTimes(data.occurrenceTimes, count), new Date().toISOString()] };
  }
  const fields = COUNT_FIELDS[type];
  return fields ? add(data, fields.correct) : null;
}

/** Takes back one correct response (the one Independent added): the last correct trial, or one from the count. */
export function removeCorrect(type: GoalType, data: Record<string, any>): Record<string, any> {
  if (TRIAL_GRID_TYPES.includes(type)) {
    const trials: TrialStatus[] = Array.isArray(data.trials) ? [...data.trials] : [];
    const last = trials.lastIndexOf('correct');
    if (last === -1) return data;
    trials[last] = 'untouched';
    return { ...data, trials };
  }
  if (type === 'BEHAVIOR_FREQUENCY' || type === 'COMMUNICATION_COUNT') {
    const count = Number(data.count) || 0;
    if (count <= 0) return data;
    return { ...data, count: count - 1, occurrenceTimes: alignTimes(data.occurrenceTimes, count - 1) };
  }
  const field = COUNT_FIELDS[type]?.correct;
  return field && Number(data[field]) > 0 ? { ...data, [field]: Number(data[field]) - 1 } : data;
}

/**
 * The goal's data after a hotkey, or null when the key does nothing for this goal type.
 * `type` is the type the goal's data is entered as (its data capture type).
 */
export function applyGoalHotkey(
  type: GoalType,
  key: string,
  data: Record<string, any>,
  steps: string[] = [],
  allowPrompts?: boolean,
): Record<string, any> | null {
  // Task analysis: the next unscored step gets the level (C = independent, N = not done, prompt keys = that prompt).
  if (type === 'TASK_ANALYSIS') {
    const level: StepLevel | undefined = key === 'C' ? 'Independent' : key === 'N' ? 'NotDone' : PROMPT_HOTKEY_MAP[key as keyof typeof PROMPT_HOTKEY_MAP];
    return level ? scoreNextStep(data, steps, level) : null;
  }
  // Item mastery: `steps` holds the goal's items.
  if (type === 'ITEM_MASTERY') {
    if (key === 'C') return scoreNextItem(data, steps, 'correct');
    if (key === 'N') return scoreNextItem(data, steps, 'incorrect');
    return null;
  }
  if (type === 'LANGUAGE_SAMPLE' || type === 'VOCABULARY_GROWTH') return null;
  if (key === 'C') return addCorrect(type, data);

  if (key === 'N') {
    if (TRIAL_GRID_TYPES.includes(type)) return fillNextTrial(data, 'incorrect');
    const fields = COUNT_FIELDS[type];
    return fields ? add(data, fields.incorrect) : null;
  }

  if (type === 'FLUENCY_SYLLABLE_STUTTER' && FLUENCY_KEYS[key]) {
    // Same as the fluency buttons: blocks, repetitions, prolongations and interjections also add to the total syllables.
    const field = FLUENCY_KEYS[key];
    return add(add(data, field), 'totalSyllables');
  }

  if (key === 'B') {
    if (TRIAL_GRID_TYPES.includes(type)) return fillNextTrial(data, 'approximate');
    const approximate = COUNT_FIELDS[type]?.approximate;
    return approximate ? add(data, approximate) : null;
  }

  const promptType = PROMPT_HOTKEY_MAP[key as keyof typeof PROMPT_HOTKEY_MAP];
  const promptsAllowed = allowPrompts ?? (!GOAL_TYPES_WITHOUT_PROMPT_COUNTERS.includes(type) && type !== 'CUSTOM');
  if (promptType && promptsAllowed) {
    const withPrompt = add(data, promptType);
    // An independent response is also a correct one. On the trial grid it needs a trial to fill: with every trial
    // scored it does nothing, so each Independent tally stands for a correct trial that removing it can take back.
    if (promptType !== 'Independent') return withPrompt;
    const withCorrect = addCorrect(type, withPrompt);
    if (!withCorrect && TRIAL_GRID_TYPES.includes(type)) return null;
    return withCorrect ?? withPrompt;
  }
  return null;
}

/** Settings → Data Entry single-key shortcuts. Off leaves only the Alt and Ctrl/Cmd shortcuts, so speech input
 *  or a stray key press can't record data (WCAG 2.1.4). On unless turned off. */
export const SINGLE_KEY_SHORTCUTS_KEY = `${KEY_PREFIX}single_key_shortcuts`;
export function singleKeyShortcutsEnabled(): boolean {
  try { return localStorage.getItem(SINGLE_KEY_SHORTCUTS_KEY) !== 'off'; } catch { return true; }
}
export function setSingleKeyShortcutsEnabled(enabled: boolean) {
  try { localStorage.setItem(SINGLE_KEY_SHORTCUTS_KEY, enabled ? 'on' : 'off'); } catch { /* applies for this visit only */ }
}
