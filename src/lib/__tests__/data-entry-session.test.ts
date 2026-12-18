import { describe, expect, it } from 'vitest';
import { freshGoalData, freshStudentState, goalKindOf, moveGoal, sessionFromState, syncSessionStates } from '../data-entry-session';
import type { Goal } from '../types';
import { draftEntryOf } from '../data-entry-draft';
import { goal } from './helpers';
import type { Student } from '../types';

const artic = goal({ id: 'g1', type: 'ARTICULATION' });
const freq = goal({ id: 'g2', type: 'BEHAVIOR_FREQUENCY', name: 'Calling out' });
const ava = (goals = [artic, freq]) => ({ id: 'ava', name: 'Ava', goals }) as unknown as Student;

describe('Data Entry student state', () => {
  it('starts each goal from its type\'s blank data, as a fresh copy', () => {
    const a = freshGoalData(artic);
    a.correct = 9;
    expect(freshGoalData(artic).correct).toBe(0);
    expect(freshStudentState(ava()).goalData.g2).toMatchObject({ count: 0 });
  });

  it('keeps what was entered when nothing about the goals changed (same object)', () => {
    const prev = syncSessionStates({}, [ava()], undefined);
    expect(syncSessionStates(prev, [ava()], undefined)).toBe(prev);
  });

  it('starts from the unsaved draft the first time', () => {
    const states = syncSessionStates({}, [ava()], { ava: { activity: 'cards', notes: '', goalData: { g1: { correct: 3 } } } });
    expect(states.ava.activity).toBe('cards');
    expect(states.ava.goalData.g1).toEqual({ correct: 3 });
    expect(states.ava.goalData.g2).toMatchObject({ count: 0 });
  });

  it('keeps entries when a goal is added, and starts a goal over when its type changes', () => {
    const prev = syncSessionStates({}, [ava([artic])], undefined);
    prev.ava.goalData.g1 = { correct: 4 };
    const added = syncSessionStates(prev, [ava([artic, freq])], undefined);
    expect(added.ava.goalData.g1).toEqual({ correct: 4 });
    const retyped = syncSessionStates(added, [ava([{ ...artic, type: 'AAC' }, freq])], undefined);
    expect(retyped.ava.goalData.g1).toMatchObject({ correct: 0, approximate: 0 });
  });

  it('drops students no longer on the device', () => {
    const prev = syncSessionStates({}, [ava(), { ...ava(), id: 'ben', name: 'Ben' }], undefined);
    expect(Object.keys(syncSessionStates(prev, [ava()], undefined))).toEqual(['ava']);
  });

  it('saves active goals only, with running timers stopped', () => {
    const state = freshStudentState(ava([artic, { ...freq, isArchived: true }, goal({ id: 'g3', type: 'BEHAVIOR_DURATION' })]));
    state.goalData.g3 = { ...state.goalData.g3, runningSince: Date.now() - 5000 };
    const session = sessionFromState(state, { date: new Date('2026-10-05T09:00:00Z'), time: '09:00', endTime: '09:30' });
    expect(session.goals.map(g => g.goalId)).toEqual(['g1', 'g3']);
    expect(session.goals[1].data.runningSince).toBeNull();
    expect(session.goals[1].data.episodeSeconds).toHaveLength(1);
    expect(session).toMatchObject({ studentId: 'ava', date: '2026-10-05T09:00:00.000Z', time: '09:00', endTime: '09:30' });
  });

  it('moves goals up and down within the list', () => {
    const g = [artic, freq, goal({ id: 'g3' })];
    expect(moveGoal(g, 'g2', 'up')!.map(x => x.id)).toEqual(['g2', 'g1', 'g3']);
    expect(moveGoal(g, 'g1', 'up')).toBeNull();
    expect(moveGoal(g, 'g3', 'down')).toBeNull();
    expect(g.map(x => x.id)).toEqual(['g1', 'g2', 'g3']);
  });
});

describe('Data Entry cards follow goal edits', () => {
  it('shows an edited goal (text, blanks, date) and keeps what was entered and the card\'s goal order', () => {
    const second = goal({ id: 'g2', type: 'ARTICULATION', name: 'Second' });
    const prev = syncSessionStates({}, [ava([artic, second])], undefined);
    prev.ava.goalData.g1 = { correct: 3 };
    prev.ava.originalGoalHeaders = [second, artic]; // moved on the card
    const edited = { ...artic, smartGoal: 'Using ___ in ___ out of ___ trials.', blankFills: ['a talker'], targetDate: '2027-01-15' };
    const next = syncSessionStates(prev, [ava([edited, second])], undefined);
    expect(next.ava.originalGoalHeaders.map(g => g.id)).toEqual(['g2', 'g1']);
    expect(next.ava.originalGoalHeaders[1]).toBe(edited);
    expect(next.ava.goalData.g1).toEqual({ correct: 3 });
  });
});

it('keeps the card\'s goal order when a goal is renamed, and adds new goals at the end', () => {
  const second = goal({ id: 'g2', type: 'ARTICULATION', name: 'Second' });
  const prev = syncSessionStates({}, [ava([artic, second])], undefined);
  prev.ava.originalGoalHeaders = [second, artic];
  const next = syncSessionStates(prev, [ava([{ ...artic, name: 'Renamed' }, second, goal({ id: 'g3' })])], undefined);
  expect(next.ava.originalGoalHeaders.map(g => g.id)).toEqual(['g2', 'g1', 'g3']);
  expect(next.ava.originalGoalHeaders[1].name).toBe('Renamed');
});

it('updates studentName when a student is renamed while keeping entered goal data', () => {
  const prev = syncSessionStates({}, [ava()], undefined);
  prev.ava.goalData.g1 = { correct: 5 };
  const renamed = { ...ava(), name: 'Ava Martinez' };
  const next = syncSessionStates(prev, [renamed], undefined);
  expect(next.ava.studentName).toBe('Ava Martinez');
  expect(next.ava.goalData.g1).toEqual({ correct: 5 });
});

// A draft restored after the goal's type changed (on the student's profile, with Data Entry closed) used to put the
// old type's data on the new type: the card showed 0/0, still counted as unsaved, and saving stored trials on an
// Articulation goal.
describe('restoring the unsaved draft after a goal changed type', () => {
  const trials = goal({ id: 'g1', type: 'DISCRETE_TRIALS' });
  const trialsData = { numberOfTrials: 5, trials: ['correct', 'correct', 'incorrect', 'untouched', 'untouched'], recorded: true };

  it('starts the goal over when the stored kind no longer matches', () => {
    const entry = draftEntryOf({ ...freshStudentState(ava([trials])), activity: 'cards', goalData: { g1: trialsData } });
    expect(entry.goalKinds).toEqual({ g1: 'DISCRETE_TRIALS' });
    const states = syncSessionStates({}, [ava([artic])], { ava: entry });
    expect(states.ava.goalData.g1).toEqual(freshGoalData(artic));
    expect(states.ava.activity).toBe('cards');
    expect(sessionFromState(states.ava, { date: new Date(), time: '09:00', endTime: '09:30' }).goals[0].data).not.toHaveProperty('trials');
  });

  it('starts a custom goal over when its kind changed, and keeps data whose kind still matches', () => {
    const custom = (kind: string) => goal({ id: 'g1', type: 'CUSTOM', customType: { id: 'ct', name: 'Mine', kind, version: 1 } as unknown as Goal['customType'] });
    const entry = { activity: '', notes: '', goalData: { g1: { correct: 2, incorrect: 1 } }, goalKinds: { g1: goalKindOf(custom('accuracy')) } };
    expect(syncSessionStates({}, [ava([custom('accuracy')])], { ava: entry }).ava.goalData.g1).toEqual({ correct: 2, incorrect: 1 });
    expect(syncSessionStates({}, [ava([custom('counter')])], { ava: entry }).ava.goalData.g1).toEqual(freshGoalData(custom('counter')));
  });

  it('checks an older draft (no stored kinds) by the fields its data has', () => {
    // Trials data on what is now an Articulation goal: nothing in it fits.
    const old = syncSessionStates({}, [ava([artic])], { ava: { activity: '', notes: '', goalData: { g1: trialsData } } });
    expect(old.ava.goalData.g1).toEqual(freshGoalData(artic));
    // Data that fits the goal's type, even partly, is kept.
    const fits = syncSessionStates({}, [ava([artic])], { ava: { activity: '', notes: '', goalData: { g1: { correct: 3, recorded: true } } } });
    expect(fits.ava.goalData.g1).toEqual({ correct: 3, recorded: true });
    // Only notes and prompt counts: those fit any type.
    const shared = syncSessionStates({}, [ava([trials])], { ava: { activity: '', notes: '', goalData: { g1: { notes: 'n', Verbal: 2 } } } });
    expect(shared.ava.goalData.g1).toEqual({ notes: 'n', Verbal: 2 });
  });

  it('starts an older draft over when only a shared field fits (Language Comprehension data on an Articulation goal)', () => {
    const comprehension = { questionsCorrect: 4, questionsIncorrect: 1, approximate: 1, details: 'story', recorded: true };
    const old = syncSessionStates({}, [ava([artic])], { ava: { activity: '', notes: '', goalData: { g1: comprehension } } });
    expect(old.ava.goalData.g1).toEqual(freshGoalData(artic));
    // Fields Data Entry adds beyond the starting data still fit their own type.
    const custom = (kind: string) => goal({ id: 'g1', type: 'CUSTOM', customType: { id: 'ct', name: 'Mine', kind, version: 1 } as unknown as Goal['customType'] });
    const accuracy = { correct: 2, incorrect: 1, approximate: 1, recorded: true };
    expect(syncSessionStates({}, [ava([custom('accuracy')])], { ava: { activity: '', notes: '', goalData: { g1: accuracy } } }).ava.goalData.g1).toEqual(accuracy);
    const gas = goal({ id: 'g1', type: 'GOAL_ATTAINMENT_SCALE' });
    expect(syncSessionStates({}, [ava([gas])], { ava: { activity: '', notes: '', goalData: { g1: { gasLevel: 1, recorded: true } } } }).ava.goalData.g1)
      .toEqual({ gasLevel: 1, recorded: true });
  });
});

// Edit Goal promises past sessions are kept across a switch between two methods recorded by the same tool, and
// converts a count to trials; what is entered on the card (live, or in the unsaved draft) follows the same rules.
describe('switching a goal\'s method while something is entered for it', () => {
  const count = goal({ id: 'g2', type: 'BEHAVIOR_FREQUENCY', name: 'Requests' });
  const as = (dataCaptureType: string) => ({ ...count, dataCaptureType }) as Goal;
  const PAIRS = [
    ['BEHAVIOR_FREQUENCY', 'COMMUNICATION_COUNT'], ['BEHAVIOR_DURATION', 'COMMUNICATION_DURATION'],
    ['BEHAVIOR_LATENCY', 'RESPONSE_TIME'], ['DISCRETE_TRIALS', 'COMMUNICATION_OPPORTUNITIES'],
  ] as const;

  for (const [from, to] of PAIRS) {
    it(`keeps live and drafted data switching ${from} ⇄ ${to}`, () => {
      const entered = { ...freshGoalData(as(from)), recorded: true, notes: 'kept' };
      const prev = syncSessionStates({}, [ava([as(from)])], undefined);
      prev.ava.goalData.g2 = entered;
      expect(syncSessionStates(prev, [ava([as(to)])], undefined).ava.goalData.g2).toBe(entered);
      const draft = draftEntryOf({ ...prev.ava, goalData: { g2: entered } });
      expect(syncSessionStates({}, [ava([as(to)])], { ava: draft }).ava.goalData.g2).toBe(entered);
      // And back again.
      const back = syncSessionStates(syncSessionStates(prev, [ava([as(to)])], undefined), [ava([as(from)])], undefined);
      expect(back.ava.goalData.g2).toBe(entered);
    });
  }

  it('converts a live or drafted count to Opportunities or Communication Trials, as past sessions are', () => {
    const prev = syncSessionStates({}, [ava([count])], undefined);
    prev.ava.goalData.g2 = { ...prev.ava.goalData.g2, count: 7 };
    const draft = draftEntryOf(prev.ava);
    for (const [to, check] of [
      ['COMMUNICATION_OPPORTUNITIES', (d: Record<string, any>) => expect(d).toMatchObject({ count: 7, trials: Array(7).fill('correct'), countConverted: 'COMMUNICATION_OPPORTUNITIES' })],
      ['COMMUNICATION_TRIALS', (d: Record<string, any>) => {
        expect(d).toMatchObject({ count: 7, countConverted: 'COMMUNICATION_TRIALS' });
        expect(d.trials).toHaveLength(7);
      }],
    ] as const) {
      check(syncSessionStates(prev, [ava([as(to)])], undefined).ava.goalData.g2);
      check(syncSessionStates({}, [ava([as(to)])], { ava: draft }).ava.goalData.g2);
    }
  });

  it('starts a count of 0 over on a trial method (nothing to convert)', () => {
    const prev = syncSessionStates({}, [ava([count])], undefined);
    const opportunities = as('COMMUNICATION_OPPORTUNITIES');
    expect(syncSessionStates(prev, [ava([opportunities])], undefined).ava.goalData.g2).toEqual(freshGoalData(opportunities));
  });
});
