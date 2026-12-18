import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ProfileGlance, { LineRow, deadlineFigure, serviceTileTitle } from '../student-profile/ProfileGlance';
import { DueBadge } from '../student-profile/IepDetails';
import type { Student } from '../../lib/types';

describe('ProfileGlance and DueBadge', () => {
  it('shows nothing unreadable for invalid IEP dates', () => {
    expect(renderToStaticMarkup(<DueBadge date="not a date" />)).toBe('');
    const student = { id: 's', name: 'Ava', goals: [], iep: { iepDate: 'bad', annualReviewDate: 'also bad', reevaluationDate: '2026-13-45' } } as unknown as Student;
    const html = renderToStaticMarkup(<ProfileGlance student={student} sessions={[]} />);
    expect(html).not.toMatch(/NaN|Invalid Date/);
    expect(html).toContain('No annual review or re-evaluation date yet');
  });

  it('says Today for a deadline due today, not "0 days"', () => {
    expect(deadlineFigure(0)).toEqual({ value: 'Today' });
    expect(deadlineFigure(-1)).toEqual({ value: 1, unit: 'day overdue' });
    expect(deadlineFigure(3)).toEqual({ value: 3, unit: 'days' });
  });

  it('titles the tile plainly when service lines mix periods', () => {
    expect(serviceTileTitle('week', ['week', 'month'])).toBe('Service minutes');
    expect(serviceTileTitle('week', ['month'])).toBe('Service minutes this month');
    expect(serviceTileTitle('week', [])).toBe('Service minutes this week');
  });

  it('shows last period and the shortfall on each service line', () => {
    const html = renderToStaticMarkup(<LineRow line={{ type: 'related', label: 'Related services', required: 60, per: 'week', thisPeriod: 20, lastPeriod: 45, schoolYear: 300 }} />);
    expect(html).toContain('40 min to go');
    expect(html).toContain('Last week: 45 min');
    expect(html).toContain('15 min short');
  });
});
