import { describe, expect, it } from 'vitest';
import { buildNarrative, buildProgressReport } from '../report-narrative';
import { goal, session } from './helpers';
import type { Student } from '../types';

const student = { id: 'st1', name: 'Ava Smith', goals: [] } as unknown as Student;
const artic = goal({ id: 'g1', name: 'Produce /s/', type: 'ARTICULATION', sessionTargetValue: 80 });
const scored = (date: string, correct: number, incorrect: number) =>
  session({ date, goals: [{ goalId: 'g1', goalName: 'Produce /s/', goalType: 'ARTICULATION', data: { correct, incorrect, approximate: 0 } }] });

describe('buildNarrative', () => {
  const sessions = [scored('2026-10-01T09:00:00Z', 6, 4), scored('2026-10-08T09:00:00Z', 8, 2), scored('2026-10-15T09:00:00Z', 9, 1)];

  it('reports how often the target was met, using the student\'s first name', () => {
    const text = buildNarrative({ student, goals: [artic], sessions });
    expect(text).toContain('Ava');
    expect(text).toMatch(/target was met in 2 of 3 sessions/);
  });

  it('brief style gives one line per goal', () => {
    const text = buildNarrative({ student, goals: [artic], sessions, options: { style: 'brief' } });
    expect(text).toMatch(/Goal 1 – Produce \/s\/: .*target met in 2 of 3/);
  });

  it('counts latency sessions without a response in both styles', () => {
    const latency = goal({ id: 'g2', name: 'Respond', type: 'BEHAVIOR_LATENCY', sessionTargetValue: 5 });
    const s = (date: string, latencies: (number | null)[]) =>
      session({ date, goals: [{ goalId: 'g2', goalName: 'Respond', goalType: 'BEHAVIOR_LATENCY', data: { latencies } }] });
    const input = { student, goals: [latency], sessions: [s('2026-10-01T09:00:00Z', [3]), s('2026-10-08T09:00:00Z', [4]), s('2026-10-15T09:00:00Z', [null])] };
    expect(buildNarrative(input)).toMatch(/target was met in 2 of 3 sessions/);
    expect(buildNarrative({ ...input, options: { style: 'brief' } })).toMatch(/target met in 2 of 3/);
  });

  it('starts the aim line at the goal\'s first recorded session, not the first session of the period', () => {
    // From Oct 1 (the goal's first data) the line expects about 49% and 58% on Oct 8 and 15: on track. From
    // Jun 1 (an earlier session without this goal) it would expect over 70%: behind.
    const aimed = { ...artic, baseline: 40, targetDate: '2026-11-01' };
    const earlier = session({ date: '2026-06-01T09:00:00Z', goals: [] });
    const data = [scored('2026-10-01T09:00:00Z', 5, 5), scored('2026-10-08T09:00:00Z', 6, 4), scored('2026-10-15T09:00:00Z', 7, 3)];
    const text = buildNarrative({ student, goals: [aimed], sessions: [earlier, ...data] });
    expect(text).toMatch(/aim line \(from a baseline of 40%/);
    expect(text).toMatch(/on track with the aim line/);
  });

  it('shows stored date-only sessions on their own day, not the day before (America/Los_Angeles)', () => {
    const data = [scored('2026-10-01', 5, 5), scored('2026-10-08', 6, 4), scored('2026-10-15', 9, 1)];
    const text = buildNarrative({ student, goals: [artic], sessions: data });
    expect(text).toContain('from Oct 1, 2026 to Oct 15, 2026');
    expect(text).toContain('In the most recent session (Oct 15, 2026)');
    expect(text).not.toContain('Sep 30');
    expect(text).not.toContain('Oct 14');
  });
});

describe('trend fitted by elapsed days, not session index', () => {
  // Same scores, different spacing: 50, 60, 70. A day apart the line runs 50% to 70% (10 points
  // per day); with the last session a month later the same scores give a much shallower per-day
  // slope, so the fitted value at the first session is about 54.7%, not 50%.
  it('spaces sessions by elapsed days, so a month apart is shallower than a day apart', () => {
    const close = [scored('2026-10-01T09:00:00Z', 5, 5), scored('2026-10-02T09:00:00Z', 6, 4), scored('2026-10-03T09:00:00Z', 7, 3)];
    expect(buildNarrative({ student, goals: [artic], sessions: close }))
      .toContain('the trend went from about 50% at the start of the period to about 70% at the end');
    const spread = [scored('2026-10-01T09:00:00Z', 5, 5), scored('2026-10-02T09:00:00Z', 6, 4), scored('2026-11-01T09:00:00Z', 7, 3)];
    expect(buildNarrative({ student, goals: [artic], sessions: spread }))
      .toContain('the trend went from about 54.7% at the start of the period to about 70.2% at the end');
  });

  it('fits unsorted sessions in date order', () => {
    const reversed = [scored('2026-10-03T09:00:00Z', 7, 3), scored('2026-10-01T09:00:00Z', 5, 5), scored('2026-10-02T09:00:00Z', 6, 4)];
    expect(buildNarrative({ student, goals: [artic], sessions: reversed }))
      .toContain('the trend went from about 50% at the start of the period to about 70% at the end');
  });

  it('orders an imported (date-only) session after one entered the evening before (America/Los_Angeles)', () => {
    // 8 Nov imported (50%), 9 Nov entered at 5 pm Pacific (60%, stored as 01:00 UTC on the 10th), 10 Nov imported
    // (70%). Read as UTC midnight, the 10 Nov session would sort before the 9 Nov one and the line would be fitted
    // through 50, 70, 60.
    const mixed = [scored('2026-11-08', 5, 5), scored('2026-11-10T01:00:00.000Z', 6, 4), scored('2026-11-10', 7, 3)];
    expect(buildNarrative({ student, goals: [artic], sessions: mixed }))
      .toContain('the trend went from about 49.4% at the start of the period to about 66.5% at the end');
  });

  it('weights each session by its opportunities, so a 1-of-1 session barely moves the trend', () => {
    // Three sessions of 4 out of 10 (40%), then 1 out of 1 (100%). Counted equally, the line would climb steeply;
    // weighted by opportunities, the single response pulls it far less.
    const data = [scored('2026-10-01T09:00:00Z', 4, 6), scored('2026-10-02T09:00:00Z', 4, 6), scored('2026-10-03T09:00:00Z', 4, 6), scored('2026-10-04T09:00:00Z', 1, 0)];
    // Counted equally, the fitted line runs from 28% to 82%; weighted (10, 10, 10 and 1 opportunities), 36.8% to 51.4%.
    expect(buildNarrative({ student, goals: [artic], sessions: data }))
      .toContain('the trend went from about 36.8% at the start of the period to about 51.4% at the end');
  });

  it('reports the unclamped fitted ends, even past the observed range', () => {
    // 50, 60, 70, 71 with the last session a month later: the fitted line ends at about 71.6%,
    // above the highest value actually recorded (71%).
    const data = [scored('2026-10-01T09:00:00Z', 5, 5), scored('2026-10-02T09:00:00Z', 6, 4), scored('2026-10-03T09:00:00Z', 7, 3), scored('2026-11-01T09:00:00Z', 7.1, 2.9)];
    expect(buildNarrative({ student, goals: [artic], sessions: data }))
      .toContain('the trend went from about 59.4% at the start of the period to about 71.6% at the end');
  });

  it('calls a single session too few for a trend', () => {
    const text = buildNarrative({ student, goals: [artic], sessions: [scored('2026-10-01T09:00:00Z', 6, 4)] });
    expect(text).toContain('Data were recorded in 1 session');
    expect(text).not.toContain('trend went');
  });

  it('calls two sessions too few for a trend', () => {
    const text = buildNarrative({ student, goals: [artic], sessions: [scored('2026-10-01T09:00:00Z', 5, 5), scored('2026-10-02T09:00:00Z', 9, 1)] });
    expect(text).not.toContain('trend went');
  });

  it('calls sessions all on the same day steady, with no elapsed span to fit against', () => {
    const sameDay = [scored('2026-10-01T09:00:00Z', 5, 5), scored('2026-10-01T09:00:00Z', 6, 4), scored('2026-10-01T09:00:00Z', 7, 3)];
    const text = buildNarrative({ student, goals: [artic], sessions: sameDay });
    expect(text).toContain("stayed fairly steady over the period (about 60%)");
  });
});

describe('ABC narrative', () => {
  const abc = goal({ id: 'g3', name: 'Calm down', type: 'BEHAVIOR_ABC', sessionTargetValue: 80, targetDirection: 'increase' });
  const withIncidents = (incidents: object[]) => buildNarrative({ student, goals: [abc], sessions: [
    session({ date: '2026-11-01T17:00:00Z', goals: [{ goalId: 'g3', goalName: 'Calm down', goalType: 'BEHAVIOR_ABC', data: { incidents, incidentCount: incidents.length, recorded: true } }] }),
  ] });
  const time = '2026-11-01T17:05:00Z';

  it('reports every choice tied for the most, when an incident has several', () => {
    const text = withIncidents([{
      time, antecedent: 'Unstructured time, Noise or sensory input', behavior: 'Aggression, Self-injury', consequence: 'Break given, Adult attention',
      antecedents: ['Unstructured time', 'Noise or sensory input'], behaviors: ['Aggression', 'Self-injury'], consequences: ['Break given', 'Adult attention'],
      fn: 'Escape', fns: ['Escape', 'Attention'],
    }]);
    expect(text).toContain('1 incident was recorded');
    expect(text).toContain('The most common antecedents were "Unstructured time" and "Noise or sensory input" (1 each).');
    expect(text).toContain('The most frequent problem behaviors were "Aggression" and "Self-injury" (1 each).');
    expect(text).toContain('Consequences most often suggested functions of escape and attention (1 each).');
  });

  it('names only the most common when one stands out', () => {
    const one = (antecedent: string) => ({ time, antecedent, behavior: 'Elopement', consequence: 'Break given' });
    const text = withIncidents([one('Transition'), one('Transition'), one('Peer interaction')]);
    expect(text).toContain('3 incidents were recorded');
    expect(text).toContain('The most common antecedent was "Transition" (2).');
    expect(text).toContain('The most frequent problem behavior was "Elopement" (3).');
    expect(text).toContain('Consequences most often suggested a function of escape (3).');
  });
});

describe('behavior rates and streaks', () => {
  it('works out a frequency rate only from sessions with an observation time', () => {
    const freq = goal({ id: 'g3', name: 'Calling out', type: 'BEHAVIOR_FREQUENCY', sessionTargetValue: 2 });
    const s = (date: string, data: Record<string, any>) => session({ date, goals: [{ goalId: 'g3', goalName: 'Calling out', goalType: 'BEHAVIOR_FREQUENCY', data }] });
    const text = buildNarrative({ student, goals: [freq], sessions: [s('2026-10-01T09:00:00Z', { count: 6, observationMinutes: '30' }), s('2026-10-02T09:00:00Z', { count: 6 })] });
    expect(text).toContain('Over 30 observed minutes (in the 1 session with an observation time), this is a rate of 12 per hour.');
  });

  it('breaks the mastery streak at a latency session with no response, wherever it falls', () => {
    const latency = goal({ id: 'g2', name: 'Respond', type: 'BEHAVIOR_LATENCY', sessionTargetValue: 20 });
    const s = (date: string, latencies: (number | null)[]) =>
      session({ date, goals: [{ goalId: 'g2', goalName: 'Respond', goalType: 'BEHAVIOR_LATENCY', data: { latencies } }] });
    const text = buildNarrative({ student, goals: [latency], sessions: [
      s('2026-10-01T09:00:00Z', [10]), s('2026-10-02T09:00:00Z', [null, null]), s('2026-10-03T09:00:00Z', [10]), s('2026-10-04T09:00:00Z', [12]),
    ] });
    expect(text).not.toMatch(/last 3 sessions in a row/);
    expect(text).toMatch(/last 2 sessions in a row/);
  });
});

describe('communication functions narrative', () => {
  const cf = goal({ id: 'g4', name: 'Use communicative functions', type: 'COMMUNICATION_FUNCTIONS', sessionTargetValue: 3 });
  const cfSession = (date: string, data: Record<string, any>) =>
    session({ date, goals: [{ goalId: 'g4', goalName: 'Use communicative functions', goalType: 'COMMUNICATION_FUNCTIONS', data }] });

  it('keeps concise phrasing when no emerging forms were recorded', () => {
    const text = buildNarrative({
      student,
      goals: [cf],
      sessions: [cfSession('2026-10-01T09:00:00Z', { requestingItemsSpontaneous: 3, commentingPrompted: 2 })],
    });
    expect(text).toContain('Ava used communicative functions 3 times spontaneously and 2 times with a prompt.');
    expect(text).not.toContain('emerging');
  });

  it('reports emerging forms without counting them toward the goal', () => {
    const text = buildNarrative({
      student,
      goals: [cf],
      sessions: [
        cfSession('2026-10-01T09:00:00Z', { requestingItemsSpontaneous: 3, commentingSpontaneous: 1, protestingEmerging: 2, greetingPrompted: 1 }),
        cfSession('2026-10-08T09:00:00Z', { protestingEmerging: 1, askingQuestionsPrompted: 2 }),
      ],
    });
    expect(text).toContain('Ava used communicative functions 4 times spontaneously, 3 times in an emerging form without a prompt, and 3 times with a prompt.');
    expect(text).toContain('The functions used most often spontaneously were requesting items/actions (3), commenting (1).');
    expect(text).toContain('Functions used in an emerging form without a prompt (recorded, but not counted toward the goal) included protesting/rejecting (3).');
    expect(text).toContain('Across 2 sessions with data, the number of functions used spontaneously averaged 1 (range 0 to 2).');
  });

  it('charts spontaneous functions as the value, with emerging functions beside it on progress report points', () => {
    const [progress] = buildProgressReport({
      student,
      goals: [cf],
      sessions: [
        cfSession('2026-10-01T09:00:00Z', {
          requestingItemsSpontaneous: 3,
          requestingItemsEmerging: 1,
          commentingSpontaneous: 1,
          protestingEmerging: 2,
          greetingPrompted: 1,
        }),
        cfSession('2026-10-08T09:00:00Z', {
          protestingEmerging: 1,
          askingQuestionsPrompted: 2,
        }),
      ],
    });
    expect(progress.points).toEqual([
      { date: '2026-10-01T09:00:00Z', value: 2, spontaneous: 2, emerging: 2 },
      { date: '2026-10-08T09:00:00Z', value: 0, spontaneous: 0, emerging: 1 },
    ]);
  });
});

describe('task analysis NotDone and same-day trend handling', () => {
  it('excludes NotDone steps from task analysis narrative counts and support summary', () => {
    const ta = goal({ id: 'ta-1', name: 'Wash hands', type: 'TASK_ANALYSIS', sessionTargetValue: 80 });
    const text = buildNarrative({
      student,
      goals: [ta],
      sessions: [
        session({
          date: '2026-10-01',
          goals: [{
            goalId: 'ta-1',
            goalName: 'Wash hands',
            goalType: 'TASK_ANALYSIS',
            data: {
              steps: [
                { label: 'Turn on water', level: 'Independent' },
                { label: 'Use soap', level: 'Independent' },
                { label: 'Dry hands', level: 'NotDone' },
              ],
            },
          }],
        }),
      ],
    });
    expect(text).toContain('did 2 of 2 steps independently.');
    expect(text).not.toContain('Dry hands');
  });

  it('treats multiple ISO-timestamped sessions on the same local day as a stable trend', () => {
    const artic = goal({ id: 'g-day', name: 'Produce /s/', type: 'ARTICULATION', sessionTargetValue: 80 });
    const mk = (hour: number, correct: number, incorrect: number) =>
      session({
        date: new Date(2026, 9, 5, hour, 0, 0).toISOString(),
        time: `${String(hour).padStart(2, '0')}:00`,
        goals: [{ goalId: 'g-day', goalName: 'Produce /s/', goalType: 'ARTICULATION', data: { correct, incorrect } }],
      });
    const [progress] = buildProgressReport({
      student,
      goals: [artic],
      sessions: [mk(9, 2, 8), mk(10, 5, 5), mk(11, 9, 1)],
    });
    expect(progress.trend).toBe('stable');
  });
});

describe('communication trials narrative', () => {
  const ct = goal({ id: 'g5', name: 'Request help', type: 'COMMUNICATION_TRIALS', sessionTargetValue: 80 });
  const t = (outcome: string, support = 'I', mode = 'aac') => ({ mode, support, outcome, at: null });
  const s = (date: string, trials: ReturnType<typeof t>[]) =>
    session({ date, goals: [{ goalId: 'g5', goalName: 'Request help', goalType: 'COMMUNICATION_TRIALS', data: { trials } }] });
  const modesStudent = { ...student, commModes: { labels: { aac: 'Core board' } } } as Student;

  it('reports attempts, successes, unscored rows, modes and supports, using the student\'s mode labels', () => {
    const text = buildNarrative({
      student: modesStudent, goals: [ct],
      sessions: [
        s('2026-11-02T09:00:00Z', [t('correct', 'M'), t('incorrect'), t('declined', 'I', 'sign')]),
        s('2026-11-09T09:00:00Z', [t('understood', 'I', 'speech'), t('repaired', 'R'), t('inaccessible')]),
      ],
    });
    expect(text).toContain('Ava made 6 communication attempts in any mode; 3 of 4 scored opportunities were successful (75%).');
    expect(text).toContain('left out of the score: 1 declined and 1 inaccessible.');
    expect(text).toMatch(/Modes used: Core board \(4\), .*Sign \(1\)/);
    expect(text).toContain('Successful responses by support: independent 1, model 1 and repair 1.');
    expect(text).not.toMatch(/No success was independent/);
  });

  it('keeps sessions with nothing scored in the counts, and names the least support when no success was independent', () => {
    const text = buildNarrative({
      student, goals: [ct],
      sessions: [s('2026-11-02T09:00:00Z', [t('correct', 'G')]), s('2026-11-09T09:00:00Z', [t('declined'), t('declined')])],
    });
    expect(text).toContain('made 3 communication attempts');
    expect(text).toContain('left out of the score: 2 declined.');
    expect(text).toContain('the least support that led to a success was gesture or point.');
  });

  it('names the access barriers noted, as context, without changing the score', () => {
    const withB = (date: string, trials: ReturnType<typeof t>[], accessBarriers?: string[]) =>
      ({ ...s(date, trials), accessBarriers } as ReturnType<typeof s>);
    const sessions = [
      withB('2026-11-02T09:00:00Z', [t('correct'), t('incorrect')], ['fatigue', 'motor-access']),
      withB('2026-11-09T09:00:00Z', [t('correct')], ['fatigue']),
      withB('2026-11-16T09:00:00Z', [t('correct')]),
    ];
    const text = buildNarrative({ student, goals: [ct], sessions });
    expect(text).toContain('Access barriers were noted in 2 of 3 sessions: fatigue (2 sessions) and motor access (1 session). They are reported as context and do not change any score.');
    const plain = buildNarrative({ student, goals: [ct], sessions: sessions.map(x => ({ ...x, accessBarriers: undefined })) });
    expect(text.replace(/ Access barriers were noted[^.]*\. They are reported as context and do not change any score\./, '')).toBe(plain);
  });

  it('carries the sentences into the progress report comment', () => {
    const [row] = buildProgressReport({ student, goals: [ct], sessions: [s('2026-11-02T09:00:00Z', [t('correct'), t('incorrect')])] });
    expect(row.comment).toContain('1 of 2 scored opportunities was successful (50%)');
  });
});

describe('communication duration supports', () => {
  it('lists the supports present by number of sessions', () => {
    const cd = goal({ id: 'g6', name: 'Stay engaged', type: 'COMMUNICATION_DURATION', sessionTargetValue: 5 });
    const s = (date: string, supportsPresent: string[]) => session({
      date, goals: [{ goalId: 'g6', goalName: 'Stay engaged', goalType: 'COMMUNICATION_DURATION', data: { episodes: [{ start: '2026-11-02T09:00:00Z', end: '2026-11-02T09:05:00Z' }], totalSeconds: 300, recorded: true, supportsPresent } }],
    });
    const text = buildNarrative({ student, goals: [cd], sessions: [s('2026-11-02T09:00:00Z', ['V', 'M']), s('2026-11-09T09:00:00Z', ['V'])] });
    expect(text).toContain('Supports present while engaged: visual or environmental support (2 sessions) and model (1 session).');
  });
});
