import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage, goal as goalBuilder, session } from './helpers';
import type { Goal, Student } from '../types';

// The Unknown communication function: communication whose function couldn't be told. It is tallied spontaneous /
// emerging / prompted like any function and charted on Reports, but it never counts toward a goal.
let storage: ReturnType<typeof memoryStorage>;
let comm: typeof import('../comm-functions');
let constants: typeof import('../goal-constants/communication');
let measures: typeof import('../goal-measures');
let views: typeof import('../report-chart-views');
let logic: typeof import('../goal-input-logic');
let narrative: typeof import('../report-narrative');

beforeEach(async () => {
  storage = memoryStorage();
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('localStorage', storage);
  vi.resetModules();
  comm = await import('../comm-functions');
  constants = await import('../goal-constants/communication');
  measures = await import('../goal-measures');
  views = await import('../report-chart-views');
  logic = await import('../goal-input-logic');
  narrative = await import('../report-narrative');
});

const functionsGoal = () => goalBuilder({ id: 'g1', name: 'Functions', type: 'COMMUNICATION_FUNCTIONS', sessionTargetValue: 2 } as Partial<Goal>);
const usesGoal = () => goalBuilder({ id: 'g2', name: 'Uses', type: 'COMMUNICATION_FUNCTIONS', sessionTargetValue: 5, commMeasure: 'uses' } as Partial<Goal>);

describe('Unknown communication function', () => {
  it('is in the default list, last, and added to a list saved before it existed (once)', () => {
    expect(comm.loadCommFunctions().at(-1)).toEqual({ key: 'unknown', label: 'Unknown' });
    comm.saveCommFunctions([{ key: 'requestingItems', label: 'Requesting items/actions' }, { key: 'commenting', label: 'Commenting' }]);
    const saved = JSON.parse(storage.getItem(comm.COMM_FUNCTIONS_KEY)!) as { key: string }[];
    storage.setItem(comm.COMM_FUNCTIONS_KEY, JSON.stringify(saved.filter(f => f.key !== 'unknown')));
    expect(comm.loadCommFunctions().map(f => f.key)).toEqual(['requestingItems', 'commenting', 'unknown']);
    expect(constants.withUnknownCommFunction(comm.loadCommFunctions()).filter(f => f.key === 'unknown')).toHaveLength(1);
  });

  it('treats a function the user named "Unknown" the same way, without adding a second one', () => {
    comm.saveCommFunctions([{ key: 'commenting', label: 'Commenting' }, { key: 'c_unknown', label: 'Unknown' }]);
    expect(comm.loadCommFunctions().map(f => f.key)).toEqual(['commenting', 'c_unknown']);
    expect(constants.isUnknownCommFunction('c_unknown')).toBe(true);
    const summary = constants.summarizeCommunicationFunctions({ commentingSpontaneous: 1, c_unknownSpontaneous: 4 });
    expect(summary.spontaneous).toBe(1);
    expect(summary.unknown.spontaneous).toBe(4);
  });

  it('never counts toward the number of functions or the total uses', () => {
    const data = { requestingItemsSpontaneous: 2, unknownSpontaneous: 3, unknownEmerging: 1, unknownPrompted: 2 };
    const summary = constants.summarizeCommunicationFunctions(data);
    expect(summary).toMatchObject({ spontaneous: 2, emerging: 0, prompted: 0, total: 2, functionsUsedSpontaneously: 1 });
    expect(summary.unknown).toEqual({ spontaneous: 3, emerging: 1, prompted: 2, total: 6 });
    expect(summary.functionCount).toBe(constants.COMMUNICATION_FUNCTIONS.length); // Unknown isn't a function to count
    expect(measures.goalMeasure(functionsGoal(), data)).toBe(1);
    expect(measures.goalMeasure(usesGoal(), data)).toBe(2);
    expect(measures.sessionMeetsTarget(usesGoal(), { unknownSpontaneous: 10 }, 5)).toBe(false);
  });

  it('makes a session with only Unknown uses an observed 0, not a missing session', () => {
    expect(measures.goalMeasure(functionsGoal(), { unknownSpontaneous: 2 })).toBe(0);
    expect(measures.goalMeasure(usesGoal(), { unknownPrompted: 1 })).toBe(0);
    expect(measures.goalMeasure(usesGoal(), {})).toBeNull();
  });

  it('notes Unknown uses after the counted result in Data Entry', () => {
    expect(logic.goalAccuracyText(usesGoal(), { requestingItemsSpontaneous: 2, unknownSpontaneous: 3 }))
      .toBe('2 spontaneous uses across 1 function (also 0 emerging, 0 prompted, not counted) · 3 uses with an unknown function, not counted');
    expect(logic.goalAccuracyText(usesGoal(), { requestingItemsSpontaneous: 2 })).not.toContain('unknown');
  });

  it('carries Unknown uses by form on the Reports chart points, summed per week', () => {
    const g = functionsGoal();
    const sessions = [
      session({ date: '2026-12-07T09:00:00Z', goals: [{ goalId: 'g1', goalName: 'Functions', goalType: 'COMMUNICATION_FUNCTIONS', data: { commentingSpontaneous: 1, unknownSpontaneous: 2, unknownPrompted: 1 } }] }),
      session({ date: '2026-12-08T09:00:00Z', goals: [{ goalId: 'g1', goalName: 'Functions', goalType: 'COMMUNICATION_FUNCTIONS', data: { unknownEmerging: 3 } }] }),
    ];
    const recorded = views.collectRecordedGoalSessions(g, sessions);
    expect(recorded).toHaveLength(2); // the Unknown-only session is still a session
    const bySession = views.groupGoalPoints(g, recorded, 'session', null);
    expect(bySession.map(p => [p.unknownSpontaneous, p.unknownEmerging, p.unknownPrompted])).toEqual([[2, 0, 1], [0, 3, 0]]);
    const byWeek = views.groupGoalPoints(g, recorded, 'week', null);
    expect(byWeek).toHaveLength(1);
    expect([byWeek[0].unknownSpontaneous, byWeek[0].unknownEmerging, byWeek[0].unknownPrompted]).toEqual([2, 3, 1]);
  });

  it('gets its own sentence in the report narrative and is left out of "functions used most often"', () => {
    const student = { id: 'st1', name: 'Isac Lee', goals: [] } as unknown as Student;
    const text = narrative.buildNarrative({
      student,
      goals: [functionsGoal()],
      sessions: [session({ date: '2026-12-07T09:00:00Z', goals: [{ goalId: 'g1', goalName: 'Functions', goalType: 'COMMUNICATION_FUNCTIONS', data: { commentingSpontaneous: 1, unknownSpontaneous: 5, unknownPrompted: 1 } }] })],
    });
    expect(text).toContain("Isac also communicated 6 times where the function couldn't be determined (5 spontaneous, 1 with a prompt); these were recorded but not counted toward the goal.");
    expect(text).toContain('The functions used most often spontaneously were commenting (1).');
  });
});
