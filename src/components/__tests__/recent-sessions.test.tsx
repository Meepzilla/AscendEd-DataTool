import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RecentSessions, goalsRecorded, recentSessions } from '../student-profile/ProfileSidePanel';
import { session } from '../../lib/__tests__/helpers';
import type { SessionData } from '../../lib/types';

describe('Recent sessions on the student profile', () => {
  it('counts only goals with data entered, not the blank defaults Data Entry saves', () => {
    const s = session({ goals: [
      { goalId: 'a', goalName: 'Artic', goalType: 'ARTICULATION', data: { correct: 4, incorrect: 1, approximate: 0 } },
      { goalId: 'b', goalName: 'Artic 2', goalType: 'ARTICULATION', data: { correct: 0, incorrect: 0, approximate: 0 } },
      { goalId: 'c', goalName: 'Calling out', goalType: 'BEHAVIOR_FREQUENCY', data: { count: 0 } },
      { goalId: 'd', goalName: 'Custom', goalType: 'CUSTOM', data: { recorded: true } },
    ] });
    expect(goalsRecorded(s)).toBe(2);
  });

  it('shows service minutes from an explicit split without times', () => {
    const s = session({ time: '', endTime: '', serviceMinutes: { related: 20, aac: 10 } } as Partial<SessionData>);
    expect(renderToStaticMarkup(<RecentSessions sessions={[s]} />)).toContain('Held · 30 min');
  });

  it('keeps newest-first ties in saved order, guards bad dates, and names an unknown missed reason', () => {
    const later = session({ sessionId: 'later', date: '2026-10-05', time: '09:00' });
    const earlier = session({ sessionId: 'earlier', date: '2026-10-05', time: '09:00' });
    expect(recentSessions([later, earlier]).map(s => s.sessionId)).toEqual(['later', 'earlier']);
    const html = renderToStaticMarkup(<RecentSessions sessions={[
      session({ date: 'not a date' }),
      session({ missed: { reason: 'snow-day' } } as unknown as Partial<SessionData>),
    ]} />);
    expect(html).not.toMatch(/NaN|Invalid Date|undefined/);
    expect(html).toContain('Missed · Other');
  });
});
