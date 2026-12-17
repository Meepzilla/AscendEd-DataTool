import { describe, expect, it } from 'vitest';
import {
  barrierSummary, cleanContext, cleanSupportsPresent, durationRows, effectiveContext, fadingDirection, frequencyRows, generalization,
  promptFading, trialTable, type ViewSession,
} from '../comm-views';
import { studentModes, type CommTrial } from '../communication-trials';
import { mergeSessions } from '../session-merge';
import { backupFileText, createBackup, parseBackup } from '../backup';
import type { Goal, SessionData, Student } from '../types';

const row = (outcome: CommTrial['outcome'], support: CommTrial['support'] = 'I', mode = 'aac'): CommTrial => ({ mode, support, outcome, at: null });
const goal: Goal = {
  id: 'g1', name: 'Request help', type: 'COMMUNICATION_TRIALS', smartGoal: 'Requests help in any mode.', sessionTargetValue: 80,
  plan: { routine: 'Centers', partner: 'SLP' },
};
let n = 0;
const at = (date: string, data: Record<string, any>, time = '09:00', endTime = '09:20'): ViewSession => ({
  session: { sessionId: `s${n++}`, date: `${date}T09:00:00.000Z`, time, endTime }, data,
});

describe('observation context', () => {
  it('stores nothing for blank parts and reads blanks as the plan\'s partner and routine', () => {
    expect(cleanContext({ partner: '  ', setting: '', material: '' })).toBeUndefined();
    expect(cleanContext({ partner: ' Peer ', other: 'x' })).toEqual({ partner: 'Peer' });
    expect(effectiveContext(goal, {})).toEqual({ partner: 'SLP', setting: 'Centers', material: '' });
    expect(effectiveContext(goal, { context: { partner: 'Peer' } })).toEqual({ partner: 'Peer', setting: 'Centers', material: '' });
  });
});

describe('trial-by-trial', () => {
  it('lists one row per opportunity with mode, support and outcome, skipping empty sessions', () => {
    const modes = studentModes({ commModes: { labels: { aac: 'Core board' } } });
    const table = trialTable([at('2026-11-02', { trials: [row('correct', 'V'), row('declined', 'I', 'sign')] }), at('2026-11-03', { trials: [] })], modes);
    expect(table).toHaveLength(1);
    expect(table[0].rows).toEqual([
      { n: 1, mode: 'Core board', support: 'V', supportLabel: 'Visual or environmental support', outcome: 'Correct', outcomeId: 'correct' },
      { n: 2, mode: 'Sign', support: 'I', supportLabel: 'Independent', outcome: 'Declined', outcomeId: 'declined' },
    ]);
  });
});

describe('frequency', () => {
  it('shows successes within the routine with the session length and the opportunity count', () => {
    const [r] = frequencyRows(goal, [at('2026-11-02', { trials: [row('correct'), row('repaired'), row('incorrect'), row('declined')] })]);
    expect(r).toMatchObject({ routine: 'Centers', minutes: 20, opportunities: 4, successes: 2, declined: 1, perMinute: 0.1 });
  });

  it('has no rate without an end time, and uses the observation\'s own setting', () => {
    const [r] = frequencyRows(goal, [at('2026-11-02', { trials: [row('correct')], context: { setting: 'Snack' } }, '09:00', '')]);
    expect(r).toMatchObject({ routine: 'Snack', minutes: null, perMinute: null });
  });
});

describe('prompt fading', () => {
  it('takes the least support on a success per session; R and failures do not count', () => {
    const points = promptFading(goal, [
      at('2026-11-02', { trials: [row('correct', 'P'), row('incorrect', 'I'), row('correct', 'R')] }),
      at('2026-11-03', { trials: [row('correct', 'M'), row('understood', 'G')] }),
      at('2026-11-04', { trials: [row('declined', 'I')] }),
      at('2026-11-05', { trials: [row('repaired', 'V')] }),
    ]);
    expect(points.map(p => p.code)).toEqual(['P', 'G', null, 'V']);
    expect(points[1].successesBySupport).toMatchObject({ G: 1, M: 1, I: 0 });
    expect(fadingDirection(points)).toBe('fading');
    expect(fadingDirection(points.slice(0, 1))).toBeNull();
  });
});

describe('generalization', () => {
  const sessions = [
    at('2026-11-02', { trials: [row('correct'), row('incorrect')] }), // plan context: SLP · Centers
    at('2026-11-03', { trials: [row('correct'), row('correct')], context: { partner: 'Peer' } }),
    at('2026-11-04', { trials: [row('incorrect'), row('declined')], context: { partner: 'Peer', setting: 'Lunch', material: 'Tablet' } }),
    at('2026-11-05', { trials: [row('correct')] }),
  ];

  it('pools sessions per context against the plan\'s context, and flags more than one changed variable', () => {
    const rows = generalization(goal, sessions);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ isReference: true, sessions: 2, attempts: 3, changed: [] });
    expect(rows[0].measure).toBeCloseTo(66.67, 1);
    expect(rows[1]).toMatchObject({ context: { partner: 'Peer', setting: 'Centers', material: '' }, changed: ['partner'], measure: 100 });
    expect(rows[2]).toMatchObject({ changed: ['partner', 'setting', 'material'], measure: 0, declined: 1 });
  });

  it('compares a count criterion as the average per session, not the pooled total', () => {
    const counted: Goal = { ...goal, plan: { ...goal.plan, criterion: 'frequency' } };
    const often = Array.from({ length: 4 }, (_, i) => at(`2026-11-1${i}`, { trials: [row('correct'), row('correct'), row('correct')] }));
    const once = at('2026-11-20', { trials: Array.from({ length: 5 }, () => row('correct')), context: { partner: 'Peer' } });
    const rows = generalization(counted, [...often, once]);
    expect(rows.map(r => [r.sessions, r.measure])).toEqual([[4, 3], [1, 5]]);
  });

  it('access barriers on the data change nothing', () => {
    const withBarriers = sessions.map(s => ({ ...s, data: { ...s.data, accessBarriers: ['fatigue'] } }));
    expect(generalization(goal, withBarriers)).toEqual(generalization(goal, sessions));
  });

  it('without a session in the plan\'s context, the first context is the reference', () => {
    const explicit = [
      at('2026-11-02', { trials: [row('correct')], context: { partner: 'Peer', setting: 'Recess' } }),
      at('2026-11-03', { trials: [row('correct')], context: { partner: 'Teacher', setting: 'Recess' } }),
    ];
    const rows = generalization(goal, explicit);
    expect(rows.map(r => [r.context.partner, r.isReference, r.changed])).toEqual([['Peer', true, []], ['Teacher', false, ['partner']]]);
  });
});

describe('duration with supports present', () => {
  it('keeps known codes in order, once each', () => {
    expect(cleanSupportsPresent(['M', 'I', 'M', 'PartialPhysical', 3])).toEqual(['I', 'M']);
    expect(durationRows([{ ...at('2026-11-02', { supportsPresent: ['V'] }), value: 12.5 }])).toEqual([
      { sessionId: expect.any(String), date: '2026-11-02T09:00:00.000Z', minutes: 12.5, supports: ['V'], barriers: [] },
    ]);
  });

  it('merging two parts of a session joins the supports without repeats', () => {
    const base = { studentId: 'st', studentName: 'A.B.', date: '2026-11-02T09:00:00.000Z', time: '09:00', activity: '', notes: '', originalGoalHeaders: [] };
    const part = (id: string, supports: string[]): SessionData => ({
      ...base, sessionId: id,
      goals: [{ goalId: 'd', goalName: 'Engage', goalType: 'COMMUNICATION_DURATION', data: { episodeSeconds: [60], supportsPresent: supports } }],
    });
    const merged = mergeSessions([part('a', ['V', 'M']), part('b', ['M', 'I'])]);
    expect(merged.goals[0].data.supportsPresent).toEqual(['I', 'V', 'M']);
  });

  it('observation context and supports present survive a backup', async () => {
    const student: Student = { id: 'st', name: 'A.B.', goals: [goal], createdAt: '2026-09-01T00:00:00.000Z', userId: 'u' };
    const session: SessionData = {
      sessionId: 'x', studentId: 'st', studentName: 'A.B.', date: '2026-12-01T10:00:00.000Z', time: '10:00', activity: '', notes: '', originalGoalHeaders: [goal],
      goals: [
        { goalId: 'g1', goalName: 'Request help', goalType: 'COMMUNICATION_TRIALS', data: { trials: [row('correct')], context: { partner: 'Peer', material: 'Tablet' } } },
        { goalId: 'd', goalName: 'Engage', goalType: 'COMMUNICATION_DURATION', data: { episodeSeconds: [60], supportsPresent: ['V'] } },
      ],
    };
    const parsed = parseBackup(await backupFileText(createBackup({ students: [student], goalTemplates: [], sessions: [session] })));
    expect(parsed.strippedUnknownFields).toBe(false);
    expect(parsed.data.sessions[0].goals[0].data.context).toEqual({ partner: 'Peer', material: 'Tablet' });
    expect(parsed.data.sessions[0].goals[1].data.supportsPresent).toEqual(['V']);
  });
});

describe('access barriers', () => {
  const withBarriers = (date: string, accessBarriers: string[] | undefined, trials = [row('correct')]): ViewSession => ({
    session: { sessionId: `s${n++}`, date: `${date}T09:00:00.000Z`, time: '09:00', endTime: '09:20', accessBarriers: accessBarriers as never },
    data: { trials },
  });

  it('counts the sessions each barrier was noted in, most first, dropping unknown ids', () => {
    const s = barrierSummary([
      withBarriers('2026-11-02', ['fatigue', 'motor-access']),
      withBarriers('2026-11-03', ['fatigue', 'not-a-barrier']),
      withBarriers('2026-11-04', undefined),
    ]);
    expect(s).toEqual({ sessions: 3, withBarriers: 2, byBarrier: [{ id: 'fatigue', count: 2 }, { id: 'motor-access', count: 1 }] });
  });

  it('shows each session\'s barriers beside its rows without changing any figure', () => {
    const recorded = [withBarriers('2026-11-02', ['sensory-load'], [row('correct'), row('incorrect')])];
    const plain = [{ ...recorded[0], session: { ...recorded[0].session, accessBarriers: undefined } }];
    expect(trialTable(recorded, studentModes())[0].barriers).toEqual(['sensory-load']);
    const [withB] = frequencyRows(goal, recorded);
    const [without] = frequencyRows(goal, plain);
    expect(withB.barriers).toEqual(['sensory-load']);
    expect({ ...withB, barriers: [] }).toEqual({ ...without, barriers: [] });
    expect(promptFading(goal, recorded)[0].barriers).toEqual(['sensory-load']);
  });
});
