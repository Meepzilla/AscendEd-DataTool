import { describe, expect, it } from 'vitest';
import { buildNarrative, buildProgressReport } from '../report-narrative';
import { aimStartDate, collectRecordedGoalSessions, vocabularyTotalBefore, vocabularyTotals } from '../report-chart-views';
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
