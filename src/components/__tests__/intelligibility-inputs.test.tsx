// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IntelligibilityInputs } from '@/components/forms/goal-inputs/intelligibility';
import type { GoalInputContext } from '@/components/forms/goal-inputs/shared';
import { applyFieldChange, goalAccuracyText } from '@/lib/goal-input-logic';
import { getGoalTypeDef } from '@/lib/goal-types';
import type { Goal } from '@/lib/types';

// Data Entry for an intelligibility goal: the settings start from the goal statement, a tap counts a word or
// utterance, and a choice made for the session is stored on it.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const goal = {
  id: 'g1', name: 'Speak intelligibly with unfamiliar listeners', type: 'INTELLIGIBILITY', sessionTargetValue: 70,
  smartGoal: 'By [date], the student will produce utterances in conversation that are understood by an unfamiliar listener in 70% of utterances.',
} as unknown as Goal;

let latest: Record<string, any> = {};
function Harness() {
  const [data, setData] = useState<Record<string, any>>(getGoalTypeDef('INTELLIGIBILITY').initialData());
  latest = data;
  const ctx: GoalInputContext = {
    goal, data, captureType: 'INTELLIGIBILITY', isLocked: false,
    handleChange: (field, value) => setData(current => applyFieldChange('INTELLIGIBILITY', current, field, value)),
    adjustCount: (field, delta) => setData(current => ({ ...current, [field]: Math.max(0, (Number(current[field]) || 0) + delta) })),
    handleInteraction: (_e, callback) => callback(),
    calculateAccuracy: () => goalAccuracyText(goal, data),
    handleTrialClick: () => {}, handleFillNextTrial: () => {}, handleClearTrials: () => {}, handleUndoLastTrial: () => {},
  };
  return <IntelligibilityInputs ctx={ctx} />;
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const button = (label: RegExp) => [...document.querySelectorAll('button')].find(b => label.test(b.getAttribute('aria-label') ?? b.textContent ?? '')) as HTMLButtonElement;
const click = (b: HTMLButtonElement) => act(() => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

describe('intelligibility inputs', () => {
  it('starts from the goal statement, counts taps and stores a changed setting on the session', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Harness />));

    expect(button(/^Utterances$/).getAttribute('aria-pressed')).toBe('true');
    expect(button(/^Unfamiliar$/).getAttribute('aria-pressed')).toBe('true');
    expect(button(/^Conversation$/).getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('N/A (no utterances judged yet) · unfamiliar listener, conversation');

    for (let i = 0; i < 3; i++) click(button(/^Understood: /));
    click(button(/^Not understood: /));
    expect(latest).toMatchObject({ understood: 3, notUnderstood: 1, partlyUnderstood: 0 });
    expect(latest.listener).toBeUndefined();
    expect(document.body.textContent).toContain('75.0% of utterances understood (3/4) · unfamiliar listener, conversation');

    // Right-click takes one back, like the other tallies.
    act(() => { button(/^Understood: /).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    expect(latest.understood).toBe(2);

    click(button(/^Familiar$/));
    expect(latest.listener).toBe('familiar');
    expect(button(/^Familiar$/).getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('familiar listener, conversation');
  });
});
