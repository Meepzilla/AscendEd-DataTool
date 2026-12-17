// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import CommunicationTrialsInput from '@/components/forms/goal-inputs/CommunicationTrialsInput';
import { studentModes } from '@/lib/communication-trials';
import type { Goal } from '@/lib/types';

// Student access locked: the typed fields on a Communication Trials card (context and next step) are disabled, as on
// every other goal type; taps still go through interact, which blocks them.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const goal: Goal = { id: 'g1', name: 'Request help', type: 'COMMUNICATION_TRIALS', smartGoal: 'Requests help.', sessionTargetValue: 80 };
let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function render(isLocked: boolean) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(
    <CommunicationTrialsInput modes={studentModes()} data={{ trials: [{ mode: 'aac', support: 'I', outcome: 'correct' }] }}
      update={vi.fn()} interact={vi.fn()} goal={goal} goalId="g1" isLocked={isLocked} />,
  ));
  return [...host.querySelectorAll('input')];
}

describe('Communication Trials input with student access locked', () => {
  it('disables the context and next step fields', () => {
    const inputs = render(true);
    expect(inputs.length).toBeGreaterThanOrEqual(4);
    expect(inputs.every(i => i.disabled)).toBe(true);
  });

  it('leaves them editable when unlocked', () => {
    expect(render(false).every(i => !i.disabled)).toBe(true);
  });
});
