import { describe, expect, it } from 'vitest';
import { buildNarrative, buildProgressReport } from '../report-narrative';
import {
  aimStartDate, collectRecordedGoalSessions, itemMasteryThroughPeriod, studentHeldHistory, vocabularyPeriodHistory, vocabularyTotalBefore, vocabularyTotals,
} from '../report-chart-views';
import { goalStatExplanations } from '../report-formulas';
import { goal, session } from './helpers';
import type { Goal, Student } from '../types';

// A report for one period still measures against the goal's whole history: the aim line starts at the goal's
// first session (not the first session of the period), and vocabulary totals count words from before the period.

const student = { id: 'st1', name: 'Ava Smith', goals: [] } as unknown as Student;

describe('aim line across report periods', () => {
  // Baseline 40% to 80% by Jun 1, 2027, no baseline date. Data since Sep 1: by December the line expects about
  // 53-55%. Restarted at Dec 1 (the first session of the period) it would expect only 40-43%.
  const aimed = goal({ id: 'g1', name: 'Produce /s/', type: 'ARTICULATION', sessionTargetValue: 80, baseline: 40, targetDate: '2027-06-01' });
  const scored = (date: string, correct: number) =>
    session({ date, goals: [{ goalId: 'g1', goalName: 'Produce /s/', goalType: 'ARTICULATION', data: { correct, incorrect: 100 - correct, approximate: 0 } }] });
  const earlier = [scored('2026-09-01', 40), scored('2026-10-01', 44)];
  const period = [scored('2026-12-01', 47), scored('2026-12-08', 48), scored('2026-12-15', 49)];
  const history = [...earlier, ...period];

  it('starts at the goal\'s first session in the history', () => {
    expect(aimStartDate(aimed, '2026-12-01', history)).toBe('2026-09-01');
    expect(aimStartDate(aimed, '2026-12-01')).toBe('2026-12-01');
    expect(aimStartDate({ ...aimed, baselineDate: '2026-11-15' }, '2026-12-01', history)).toBe('2026-12-01');
  });

  it('reports behind for a period below the line, as the full history does', () => {
    const [row] = buildProgressReport({ student, goals: [aimed], sessions: period, history });
    expect(row.aimStatus).toBe('behind');
    expect(buildNarrative({ student, goals: [aimed], sessions: period, history })).toMatch(/last 3 sessions were below the aim line/);
    // The whole history gives the same answer.
    expect(buildProgressReport({ student, goals: [aimed], sessions: history })[0].aimStatus).toBe('behind');
  });

  it('still uses the period alone when no history is given', () => {
    expect(buildProgressReport({ student, goals: [aimed], sessions: period })[0].aimStatus).toBe('on-track');
  });
});

describe('vocabulary totals across report periods', () => {
  const vocab: Goal = goal({
    id: 'g-vocab', name: 'Add new words', type: 'VOCABULARY_GROWTH', dataCaptureType: 'VOCABULARY_GROWTH',
    wordCategory: 'all', sessionTargetValue: 4,
  });
  const words = (date: string, list: string[]) =>
    session({ date, goals: [{ goalId: 'g-vocab', goalName: 'Add new words', goalType: 'VOCABULARY_GROWTH', data: { words: list.map(word => ({ word, category: 'verb' })) } }] });
  const earlier = [words('2026-09-01', ['jump', 'run']), words('2026-10-01', ['hop'])];
  const period = [words('2026-12-01', ['jump', 'swim']), words('2026-12-08', ['run', 'climb'])];
  const history = [...earlier, ...period];

  it('counts words from before the period once, not as new', () => {
    const recorded = collectRecordedGoalSessions(vocab, period, false, history);
    expect(recorded.map(r => r.value)).toEqual([4, 5]);
    expect(vocabularyTotals(vocab, recorded, history)).toEqual([4, 5]);
    // The period alone counts jump and run as new.
    expect(collectRecordedGoalSessions(vocab, period).map(r => r.value)).toEqual([2, 4]);
  });

  it('gives the report the student\'s real total', () => {
    const [row] = buildProgressReport({ student, goals: [vocab], sessions: period, history });
    expect(row.latest).toBe('5 words');
    expect(row.points.map(p => p.value)).toEqual([4, 5]);
  });
});

describe('vocabulary narrative', () => {
  const verbGoal: Goal = goal({
    id: 'g-verb', name: 'Use new verbs', type: 'VOCABULARY_GROWTH', dataCaptureType: 'VOCABULARY_GROWTH',
    wordCategory: 'verb', sessionTargetValue: 3,
  });
  const used = (date: string, words: { word: string; category: string; prompted?: boolean }[]) =>
    session({ date, goals: [{ goalId: 'g-verb', goalName: 'Use new verbs', goalType: 'VOCABULARY_GROWTH', data: { words } }] });

  it('counts only words used unprompted in the goal\'s category, as the measure does', () => {
    // "run" unprompted as a noun, then prompted as a verb: not one of the goal's verbs.
    const sessions = [used('2026-10-01', [{ word: 'run', category: 'noun' }]), used('2026-10-08', [{ word: 'run', category: 'verb', prompted: true }])];
    const text = buildNarrative({ student, goals: [verbGoal], sessions });
    expect(text).not.toMatch(/used 1 unique unprompted verb/);
    expect(buildProgressReport({ student, goals: [verbGoal], sessions })[0].latest).toBe('0 verbs');
  });

  it('describes the running total by where it started and ended, not an average', () => {
    const sessions = [
      used('2026-10-01', [{ word: 'run', category: 'verb' }]),
      used('2026-10-08', [{ word: 'jump', category: 'verb' }, { word: 'hop', category: 'verb' }]),
      used('2026-10-15', [{ word: 'swim', category: 'verb' }]),
    ];
    const text = buildNarrative({ student, goals: [verbGoal], sessions });
    expect(text).toMatch(/grew from 1 verb to 4 verbs/);
    expect(text).not.toMatch(/averaged/);
    expect(buildNarrative({ student, goals: [verbGoal], sessions, options: { style: 'brief' } })).toMatch(/reached 4 verbs over 3 sessions/);
    const [row] = buildProgressReport({ student, goals: [verbGoal], sessions });
    expect(row.average).toBeNull();
    expect(row.range).toBe('1 verb – 4 verbs');
  });

  it('works out new words per session from what the period added, not every word ever used', () => {
    // Ten verbs known before the period, then three sessions adding two new verbs each.
    const words = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ word: `w${from + i}`, category: 'verb' }));
    const earlier = used('2026-09-01', words(0, 10));
    const period = [used('2026-10-01', words(10, 2)), used('2026-10-08', words(12, 2)), used('2026-10-15', words(14, 2))];
    const recorded = collectRecordedGoalSessions(verbGoal, period, false, [earlier, ...period]);
    const totals = vocabularyTotals(verbGoal, recorded, [earlier, ...period]);
    expect(totals).toEqual([12, 14, 16]);
    const before = vocabularyTotalBefore(verbGoal, recorded, [earlier, ...period]);
    expect(before).toBe(10);
    const explain = goalStatExplanations(verbGoal, recorded.map((r, i) => ({ date: r.session.date, value: totals[i], data: r.data })), null, 3, 3, before);
    expect(explain.average).toContain('(16 − 10 known before these sessions) ÷ 3 = 2');
    // Without earlier sessions, nothing is taken off.
    expect(vocabularyTotalBefore(verbGoal, collectRecordedGoalSessions(verbGoal, period), period)).toBe(0);
  });
});

describe('vocabulary "New vs. repeated" chart across report periods', () => {
  const vocab: Goal = goal({
    id: 'g-vocab', name: 'Add new words', type: 'VOCABULARY_GROWTH', dataCaptureType: 'VOCABULARY_GROWTH', wordCategory: 'all',
  });
  const words = (date: string, list: string[]) =>
    session({ date, goals: [{ goalId: 'g-vocab', goalName: 'Add new words', goalType: 'VOCABULARY_GROWTH', data: { words: list.map(word => ({ word, category: 'verb' })) } }] });
  // Five words known before the period; each period session uses them plus two new ones.
  const known = ['a1', 'a2', 'a3', 'a4', 'a5'];
  const earlier = [words('2026-09-01', known)];
  const period = [
    words('2026-11-03', [...known.slice(0, 5), 'n1', 'n2']),
    words('2026-11-10', [...known, 'n3', 'n4']),
    words('2026-11-17', [...known, 'n5', 'n6']),
  ];
  const later = [words('2027-01-05', ['z1', 'z2', 'z3'])];
  const history = [...earlier, ...period, ...later];

  it('counts words from before the period as repeated, and its total agrees with the main line', () => {
    const recorded = collectRecordedGoalSessions(vocab, period, false, history);
    const chart = vocabularyPeriodHistory(vocab, recorded, history);
    expect(chart.perSession.map(s => s.newCount)).toEqual([2, 2, 2]);
    expect(chart.perSession.map(s => s.repeatCount)).toEqual([5, 5, 5]);
    expect(chart.perSession.map(s => s.label)).toEqual(recorded.map(r => r.label));
    // The caption's total is the main line's latest total; words after the period aren't counted.
    expect(chart.totalUnique).toBe(11);
    expect(chart.totalUnique).toBe(recorded[recorded.length - 1].value);
    expect(chart.wordBank.some(w => w.word === 'z1')).toBe(false);
  });

  it('counts the period alone without a history', () => {
    const recorded = collectRecordedGoalSessions(vocab, period);
    expect(vocabularyPeriodHistory(vocab, recorded).perSession.map(s => s.newCount)).toEqual([7, 2, 2]);
  });
});

describe('item mastery across report periods', () => {
  const items: Goal = goal({ id: 'g-items', name: 'Name pictures', type: 'ITEM_MASTERY', dataCaptureType: 'ITEM_MASTERY', listItems: ['cat', 'dog', 'sun'] });
  const scored = (date: string, results: Record<string, 'correct' | 'incorrect'>) =>
    session({ date, goals: [{ goalId: 'g-items', goalName: 'Name pictures', goalType: 'ITEM_MASTERY', data: { items: Object.entries(results).map(([label, result]) => ({ label, result })) } }] });
  // "cat" mastered in September (3 correct in a row), then correct again in November.
  const earlier = [scored('2026-09-01', { cat: 'correct' }), scored('2026-09-08', { cat: 'correct' }), scored('2026-09-15', { cat: 'correct' })];
  // In November "dog" is missed once, then right; "sun" is right both times but not yet 3 in a row.
  const period = [
    scored('2026-11-03', { cat: 'correct', dog: 'incorrect', sun: 'correct' }),
    scored('2026-11-10', { cat: 'correct', dog: 'correct', sun: 'correct' }),
  ];
  const history = [...earlier, ...period];

  it('keeps an item mastered before the period mastered in it', () => {
    const recorded = collectRecordedGoalSessions(items, period, false, history);
    const result = itemMasteryThroughPeriod(items, recorded, history);
    expect(result.items.find(h => h.label === 'cat')?.mastered).toBe(true);
    expect(result.items.find(h => h.label === 'cat')?.results).toEqual([true, true]);
    expect(result.masteredBySession).toEqual([1, 1]);
    const text = buildNarrative({ student, goals: [items], sessions: period, history });
    expect(text).toMatch(/has mastered 1 of 3 items \(correct 3 sessions in a row\): "cat"/);
  });

  it('lists only items that were missed under "most need practice"', () => {
    const text = buildNarrative({ student, goals: [items], sessions: period, history });
    expect(text).toMatch(/Items that most need practice: "dog"\./);
    expect(text).not.toMatch(/need practice:[^.]*"sun"/);
    expect(text).not.toMatch(/need practice:[^.]*"cat"/);
  });

  it('leaves out items dropped from the list before the period', () => {
    // September's list was "the, was"; in October it became "dog, sun".
    const swapped: Goal = { ...items, listItems: ['dog', 'sun'] };
    const old = [scored('2026-09-01', { the: 'correct', was: 'incorrect' }), scored('2026-09-08', { the: 'incorrect', was: 'incorrect' })];
    const dec = [scored('2026-12-01', { dog: 'correct', sun: 'incorrect' }), scored('2026-12-08', { dog: 'correct', sun: 'correct' })];
    const all = [...old, ...dec];
    const recorded = collectRecordedGoalSessions(swapped, dec, false, all);
    const result = itemMasteryThroughPeriod(swapped, recorded, all);
    expect(result.items.map(h => h.label)).toEqual(['dog', 'sun']);
    const text = buildNarrative({ student, goals: [swapped], sessions: dec, history: all });
    expect(text).toMatch(/has mastered 0 of 2 items/);
    expect(text).toMatch(/Items that most need practice: "sun"\./);
    // An item off the list but tried in the period is still reported.
    const extra = [scored('2026-12-15', { dog: 'correct', was: 'incorrect' })];
    const withExtra = collectRecordedGoalSessions(swapped, [...dec, ...extra], false, [...all, ...extra]);
    expect(itemMasteryThroughPeriod(swapped, withExtra, [...all, ...extra]).items.map(h => h.label)).toEqual(['dog', 'sun', 'was']);
  });

  it('keeps earlier mastered items when the goal has no item list (e.g. after a sessions import)', () => {
    const noList: Goal = { ...items, listItems: undefined };
    const earlierAll = [
      scored('2026-09-01', { cat: 'correct', dog: 'correct', sun: 'correct' }),
      scored('2026-09-08', { cat: 'correct', dog: 'correct', sun: 'correct' }),
      scored('2026-09-15', { cat: 'correct', dog: 'correct', sun: 'correct' }),
    ];
    const nov = [scored('2026-11-03', { hat: 'incorrect' })];
    const all = [...earlierAll, ...nov];
    const recorded = collectRecordedGoalSessions(noList, nov, false, all);
    const result = itemMasteryThroughPeriod(noList, recorded, all);
    expect(result.items.map(h => h.label)).toEqual(['cat', 'dog', 'sun', 'hat']);
    expect(result.items.filter(h => h.mastered).map(h => h.label)).toEqual(['cat', 'dog', 'sun']);
    expect(result.masteredBySession).toEqual([3]);
    const text = buildNarrative({ student, goals: [noList], sessions: nov, history: all });
    expect(text).toMatch(/has mastered 3 of 4 items/);
  });
});

describe('the student history both reports count from', () => {
  const dog: Goal = goal({ id: 'g-dog', name: 'Name dog', type: 'ITEM_MASTERY', dataCaptureType: 'ITEM_MASTERY', listItems: ['dog'] });
  const scored = (sessionId: string, date: string, result: 'correct' | 'incorrect') =>
    session({ sessionId, date, time: '09:00', goals: [{ goalId: 'g-dog', goalName: 'Name dog', goalType: 'ITEM_MASTERY', data: { items: [{ label: 'dog', result }] } }] });
  // Two sessions on Sep 15 at the same time: "a" was saved first (missed), "b" after it (right). Stored newest first.
  const stored = [
    scored('d', '2026-09-29', 'correct'), scored('c', '2026-09-22', 'correct'),
    scored('b', '2026-09-15', 'correct'), scored('a', '2026-09-15', 'incorrect'),
    session({ sessionId: 'other', studentId: 'st2', date: '2026-09-01' }),
    session({ sessionId: 'missed', date: '2026-09-02', missed: { reason: 'student-absent' } }),
  ];

  it('keeps same-time sessions in saved order, so item mastery matches between Reports and the Progress Report', () => {
    const history = studentHeldHistory(stored, 'st1');
    expect(history.map(s => s.sessionId)).toEqual(['a', 'b', 'c', 'd']);
    const recorded = collectRecordedGoalSessions(dog, history, false, history);
    expect(itemMasteryThroughPeriod(dog, recorded, history).items[0].mastered).toBe(true);
    expect(studentHeldHistory(stored, undefined)).toEqual([]);
  });
});
