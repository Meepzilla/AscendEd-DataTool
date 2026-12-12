import { describe, expect, it } from 'vitest';
import { applyGoalHotkey, hotkeyChar, removeCorrect } from '../data-entry-hotkeys';

describe('Data Entry hotkeys', () => {
  it('C and N count correct and incorrect responses', () => {
    expect(applyGoalHotkey('ARTICULATION', 'C', { correct: 1, incorrect: 0 })).toMatchObject({ correct: 2 });
    expect(applyGoalHotkey('ARTICULATION', 'N', { correct: 1, incorrect: 0 })).toMatchObject({ incorrect: 1 });
  });
  it('fills the next trial on a trial grid', () => {
    const next = applyGoalHotkey('DISCRETE_TRIALS', 'C', { numberOfTrials: 3, trials: ['correct', 'untouched', 'untouched'] });
    expect(next?.trials).toEqual(['correct', 'correct', 'untouched']);
  });
  it('I counts an independent response as correct too', () => {
    expect(applyGoalHotkey('ARTICULATION', 'I', { correct: 0 })).toMatchObject({ Independent: 1, correct: 1 });
  });
  it('scores the next task analysis step', () => {
    const next = applyGoalHotkey('TASK_ANALYSIS', 'V', {}, ['a', 'b']);
    expect(next?.steps.map((s: { level: string }) => s.level)).toEqual(['Verbal', '']);
  });
  it('ignores keys that mean nothing for the goal type', () => {
    expect(applyGoalHotkey('STORY_ELEMENTS', 'V', {})).toBeNull();
    expect(applyGoalHotkey('ARTICULATION', 'Z', {})).toBeNull();
  });
  it('removeCorrect undoes C on behavior frequency and communication count goals', () => {
    const incBehavior = applyGoalHotkey('BEHAVIOR_FREQUENCY', 'C', { count: 1, occurrenceTimes: ['2026-10-05T09:00:00.000Z'] });
    expect(incBehavior?.count).toBe(2);
    expect(incBehavior?.occurrenceTimes).toHaveLength(2);
    const decBehavior = removeCorrect('BEHAVIOR_FREQUENCY', incBehavior!);
    expect(decBehavior.count).toBe(1);
    expect(decBehavior.occurrenceTimes).toHaveLength(1);

    const incComm = applyGoalHotkey('COMMUNICATION_COUNT', 'C', { count: 2 });
    expect(incComm?.count).toBe(3);
    const decComm = removeCorrect('COMMUNICATION_COUNT', incComm!);
    expect(decComm.count).toBe(2);
  });
  it('increments totalSyllables for all fluency dysfluency hotkeys including H (prolongations)', () => {
    for (const [key, field] of [['B', 'blocks'], ['R', 'repetitions'], ['H', 'prolongations'], ['J', 'interjections']] as const) {
      const next = applyGoalHotkey('FLUENCY_SYLLABLE_STUTTER', key, { totalSyllables: 10, [field]: 0 });
      expect(next).toMatchObject({ [field]: 1, totalSyllables: 11 });
    }
  });

});

// The keys follow the keyboard's layout. They used to follow the physical QWERTY key: on Dvorak, C (the QWERTY I key)
// recorded an Independent prompt as well as a correct, and on AZERTY the key labelled A did nothing.
describe('hotkeyChar', () => {
  it('uses the character typed for single keys (Dvorak, AZERTY)', () => {
    expect(hotkeyChar({ code: 'KeyI', key: 'c' })).toBe('C'); // Dvorak C
    expect(hotkeyChar({ code: 'KeyN', key: 'b' })).toBe('B'); // Dvorak B
    expect(hotkeyChar({ code: 'KeyQ', key: 'a' })).toBe('A'); // AZERTY A
    expect(hotkeyChar({ code: 'KeyA', key: 'q' })).toBe('Q'); // AZERTY Q
    expect(hotkeyChar({ code: 'KeyC', key: 'C' })).toBe('C'); // Caps Lock or Shift
    expect(hotkeyChar({ code: 'KeyW', key: ',' })).toBe(','); // Dvorak comma: not a shortcut
  });
  it('uses the physical key for digit-row symbols and non-Latin letters', () => {
    expect(hotkeyChar({ code: 'Digit1', key: '&' })).toBe('1'); // AZERTY unshifted 1
    expect(hotkeyChar({ code: 'Digit2', key: 'é' })).toBe('2');
    expect(hotkeyChar({ code: 'Numpad3', key: 'PageDown' })).toBe('3');
    expect(hotkeyChar({ code: 'KeyC', key: 'с' })).toBe('C'); // Cyrillic
  });
  it('uses the physical key with Alt (Option), which types symbols on Apple keyboards', () => {
    expect(hotkeyChar({ code: 'KeyA', key: 'å', altKey: true })).toBe('A');
    expect(hotkeyChar({ code: 'Digit2', key: '™', altKey: true })).toBe('2');
  });
  it('follows the layout with Alt when a plain letter or digit is typed (Windows AZERTY)', () => {
    expect(hotkeyChar({ code: 'KeyQ', key: 'a', altKey: true })).toBe('A'); // the key labelled A, not Q (remove student)
    expect(hotkeyChar({ code: 'KeyA', key: 'q', altKey: true })).toBe('Q');
    expect(hotkeyChar({ code: 'KeyI', key: 'c', altKey: true })).toBe('C'); // Dvorak C
    expect(hotkeyChar({ code: 'Digit1', key: '&', altKey: true })).toBe('1'); // AZERTY digit row
  });
  it('treats Latin letters outside a–z on letter keys as no shortcut (Turkish, accented layouts)', () => {
    expect(hotkeyChar({ code: 'KeyG', key: 'ü' })).not.toBe('G'); // not a Gestural prompt
    expect(hotkeyChar({ code: 'KeyB', key: 'ç' })).not.toBe('B');
    expect(hotkeyChar({ code: 'KeyR', key: 'ı' })).not.toMatch(/^[A-Z0-9]$/);
    expect(hotkeyChar({ code: 'KeyS', key: 'ş' })).not.toMatch(/^[A-Z0-9]$/);
    expect(hotkeyChar({ code: 'Digit7', key: 'è' })).toBe('7'); // AZERTY digit row still gives the digit
    expect(hotkeyChar({ code: 'KeyC', key: 'с' })).toBe('C'); // Cyrillic still uses the physical key
  });
  it('reads Enter from either Enter key', () => {
    expect(hotkeyChar({ code: 'Enter', key: 'Enter' })).toBe('ENTER');
    expect(hotkeyChar({ code: 'NumpadEnter', key: 'Enter' })).toBe('ENTER');
  });
  it('does not fall back to event.code on Mac when Option/Alt is held (Mac French AZERTY Option+A does not trigger Q)', () => {
    const prevNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
      configurable: true,
    });
    try {
      // Mac French AZERTY Option+A: physical KeyQ, event.key is 'æ' — must return no hotkey, not 'Q' (remove student).
      expect(hotkeyChar({ code: 'KeyQ', key: 'æ', altKey: true })).toBe('');
      // Mac US Option+A: physical KeyA, event.key is 'å' — no fallback to event.code either.
      expect(hotkeyChar({ code: 'KeyA', key: 'å', altKey: true })).toBe('');
      expect(hotkeyChar({ code: 'Digit2', key: '™', altKey: true })).toBe('');
      // Enter with Option still reads as Enter.
      expect(hotkeyChar({ code: 'Enter', key: 'Enter', altKey: true })).toBe('ENTER');
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
    }
  });
});
