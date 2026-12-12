// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { copyName, useCustomGoalTypes } from '@/hooks/use-custom-goal-types';
import { getCustomGoalTypes, isValidStoredCustomGoalType, saveCustomGoalTypes } from '../custom-goal-types';
import type { CustomGoalType } from '../types';

// Duplicating a type with a long name made "… (Copy)" over the 60-character limit: the copy was saved, then
// dropped the next time the list was read, after "Created" was shown.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const longType = {
  id: 'ct1', version: 1, name: 'A'.repeat(58), color: '#123456', kind: 'rating',
  rating: { min: 1, max: 5, levelLabels: [] }, direction: 'increase', extras: { promptLevel: false, notes: true }, createdAt: '2026-01-01T00:00:00.000Z',
} as CustomGoalType;

describe('duplicating a custom goal type', () => {
  beforeEach(() => localStorage.clear());

  it('cuts a long name short so "(Copy)" fits', () => {
    expect(copyName('Short')).toBe('Short (Copy)');
    expect(copyName('A'.repeat(60))).toHaveLength(60);
    expect(copyName('A'.repeat(60)).endsWith(' (Copy)')).toBe(true);
  });

  it('makes a copy of a long-named type that stays in the list', () => {
    saveCustomGoalTypes('u', [longType]);
    let hook: ReturnType<typeof useCustomGoalTypes> | undefined;
    const Probe = () => { hook = useCustomGoalTypes('u'); return null; };
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Probe />));
    let copy: CustomGoalType | null = null;
    act(() => { copy = hook!.duplicateCustomType('ct1'); });
    expect(copy).not.toBeNull();
    expect(isValidStoredCustomGoalType(copy)).toBe(true);
    expect(getCustomGoalTypes('u').map(t => t.name)).toEqual([longType.name, `${'A'.repeat(53)} (Copy)`]);
    act(() => root.unmount());
  });
});
