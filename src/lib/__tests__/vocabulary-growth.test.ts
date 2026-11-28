import { describe, expect, it } from 'vitest';
import { GOAL_TYPE_FIELDS, GOAL_TYPES_WITHOUT_PROMPT_COUNTERS } from '../goal-constants';
import { DEFAULT_GOAL_TEMPLATES } from '../goal-constants/seed-bank';
import { goalMeasure, goalMeasureInfo } from '../goal-measures';
import { applyGoalHotkey } from '../data-entry-hotkeys';
import { formatDataValue, formatGoalTarget, goalTypeLabel } from '../helpers';
import { measureFormula } from '../report-formulas';
import { classifyGoal, goalTarget } from '../student-import';
import { mergeGoalData } from '../session-merge';
import { buildNarrative, buildProgressReport } from '../report-narrative';
import { collectRecordedGoalSessions, groupGoalPoints } from '../report-chart-views';
import { goalFromTemplate } from '../goal-templates';
import { assignedGoalChanges, goalTemplateChanges } from '../goal-changes';
import { AssignedGoalEditSchema, GoalTemplateSchema } from '../schemas';
import { GOAL_TYPE_VALUES, type Goal, type GoalTemplate, type SessionData, type Student } from '../types';
import {
  addVocabWords,
  priorVocabularyWords,
  removeVocabWord,
  sessionVocabWords,
  toggleVocabWordPrompted,
  vocabularyGrowthHistory,
} from '../vocabulary-growth';

const makeGoal = (overrides: Partial<Goal> = {}): Goal => ({
  id: 'g-vocab',
  name: 'Add 5 new verbs',
  type: 'VOCABULARY_GROWTH',
  dataCaptureType: 'VOCABULARY_GROWTH',
  wordCategory: 'verb',
  smartGoal: 'By June, the student will add at least 5 new verbs.',
  sessionTargetValue: 5,
  ...overrides,
});

const makeStudent = (goals: Goal[]): Student => ({
  id: 'st-1',
  name: 'Jordan Lee',
  goals,
  createdAt: '2026-01-01T00:00:00.000Z',
  userId: 'u-1',
});

const makeSession = (
  id: string,
  date: string,
  goalId: string,
  data: Record<string, any>,
): SessionData => ({
  sessionId: id,
  studentId: 'st-1',
  studentName: 'Jordan Lee',
  date,
  time: '09:00',
  activity: 'Play',
  notes: '',
  goals: [{ goalId, goalName: 'Add 5 new verbs', goalType: 'VOCABULARY_GROWTH', data }],
  originalGoalHeaders: [],
});

describe('VOCABULARY_GROWTH built-in goal type', () => {
  it('is registered with its own fields, label, target formatting, and no letter hotkeys', () => {
    expect(GOAL_TYPE_VALUES).toContain('VOCABULARY_GROWTH');
    expect(GOAL_TYPE_FIELDS.VOCABULARY_GROWTH).toEqual({ words: [], notes: '' });
    expect(GOAL_TYPES_WITHOUT_PROMPT_COUNTERS).toContain('VOCABULARY_GROWTH');
    expect(goalTypeLabel('VOCABULARY_GROWTH')).toBe('Vocabulary Growth');
    expect(applyGoalHotkey('VOCABULARY_GROWTH', 'C', { words: [] })).toBeNull();

    const verbGoal = makeGoal({ wordCategory: 'verb', sessionTargetValue: 15 });
    expect(goalMeasureInfo(verbGoal).label).toBe('Total unique verbs');
    expect(formatGoalTarget(verbGoal, 15)).toBe('≥ 15 new verbs');
    expect(measureFormula(verbGoal)).toMatch(/unique unprompted verbs/i);

    const descGoal = makeGoal({ wordCategory: 'descriptive', sessionTargetValue: 20 });
    expect(goalMeasureInfo(descGoal).label).toBe('Total unique descriptive words');
    expect(formatGoalTarget(descGoal, 20)).toBe('≥ 20 new descriptive words');
  });

  it('ships built-in templates for verbs, descriptive words, nouns, and all word types and copies wordCategory', () => {
    const templates = DEFAULT_GOAL_TEMPLATES.filter(t => t.type === 'VOCABULARY_GROWTH');
    expect(templates.length).toBeGreaterThanOrEqual(6);
    const verbTpl = templates.find(t => t.wordCategory === 'verb')!;
    const descTpl = templates.find(t => t.wordCategory === 'descriptive')!;
    const nounTpl = templates.find(t => t.wordCategory === 'noun')!;
    expect(verbTpl).toBeDefined();
    expect(descTpl).toBeDefined();
    expect(nounTpl).toBeDefined();

    const assigned = goalFromTemplate({ ...descTpl, id: 'tpl-1', createdAt: new Date() } as GoalTemplate);
    expect(assigned.wordCategory).toBe('descriptive');
    expect(assigned.sessionTargetValue).toBe(15);
  });

  it('adds comma-separated words, deduplicates case-insensitively, toggles prompted, and removes words', () => {
    let data: Record<string, any> = { words: [], notes: '' };
    data = addVocabWords(data, 'jump, push, Jump', 'verb', false);
    expect(sessionVocabWords(data)).toEqual([
      { word: 'jump', category: 'verb' },
      { word: 'push', category: 'verb' },
    ]);

    data = addVocabWords(data, 'climb', 'verb', true);
    expect(sessionVocabWords(data)[2]).toEqual({ word: 'climb', category: 'verb', prompted: true });

    // Re-adding as unprompted upgrades prompted entry.
    data = addVocabWords(data, 'Climb', 'verb', false);
    expect(sessionVocabWords(data)[2]).toEqual({ word: 'climb', category: 'verb' });

    data = toggleVocabWordPrompted(data, 1);
    expect(sessionVocabWords(data)[1].prompted).toBe(true);

    data = removeVocabWord(data, 0);
    expect(sessionVocabWords(data).map(w => w.word)).toEqual(['push', 'climb']);
  });

  it('computes cumulative unique word growth, new vs. repeated counts, generalization, and category breakdowns', () => {
    const goal = makeGoal({ wordCategory: 'verb', sessionTargetValue: 5 });
    const sessions = [
      makeSession('s1', '2026-03-02', goal.id, {
        words: [
          { word: 'jump', category: 'verb' },
          { word: 'open', category: 'verb' },
          { word: 'big', category: 'descriptive' }, // non-matching category excluded from verb total
        ],
      }),
      makeSession('s2', '2026-03-04', goal.id, {
        words: [
          { word: 'Jump', category: 'verb' }, // repeat
          { word: 'push', category: 'verb' }, // new
          { word: 'climb', category: 'verb', prompted: true }, // prompted only
        ],
      }),
      makeSession('s3', '2026-03-09', goal.id, {
        words: [
          { word: 'jump', category: 'verb' }, // 3rd unprompted session -> generalized!
          { word: 'climb', category: 'verb' }, // now unprompted -> new acquired
          { word: 'pour', category: 'verb' }, // new -> total = 5 (meets target!)
        ],
      }),
    ];

    expect(goalMeasure(goal, sessions[0].goals[0].data)).toBe(2);
    expect(goalMeasure(goal, { words: [] })).toBeNull();

    const history = vocabularyGrowthHistory(
      goal,
      sessions.map(s => ({ date: s.date, data: s.goals[0].data })),
    );
    expect(history.totalUnique).toBe(5);
    expect(history.perSession.map(p => p.cumulativeTotal)).toEqual([2, 3, 5]);
    expect(history.perSession.map(p => p.newCount)).toEqual([2, 1, 2]);
    expect(history.perSession.map(p => p.repeatCount)).toEqual([0, 1, 1]);
    expect(history.perSession.map(p => p.promptedCount)).toEqual([0, 1, 0]);
    expect(history.wordBank.find(w => w.word === 'jump')?.generalized).toBe(true);

    const prior = priorVocabularyWords(goal, sessions, 'st-1', 's3');
    expect(prior.map(w => w.word)).toEqual(['jump', 'open', 'push']);
  });

  it('plots cumulative totals in report charts, uses end-of-week totals when grouped, and reports goal met in narratives', () => {
    const goal = makeGoal({ wordCategory: 'all', sessionTargetValue: 4 });
    const sessions = [
      makeSession('s1', '2026-03-02', goal.id, {
        words: [
          { word: 'jump', category: 'verb' },
          { word: 'big', category: 'descriptive' },
        ],
      }),
      makeSession('s2', '2026-03-04', goal.id, {
        words: [
          { word: 'dog', category: 'noun' },
          { word: 'soft', category: 'descriptive' },
        ],
      }),
    ];

    const recorded = collectRecordedGoalSessions(goal, sessions);
    expect(recorded.map(r => r.value)).toEqual([2, 4]);

    // Both sessions fall in the same week -> end-of-week cumulative total should be 4 (not average 3).
    const weekly = groupGoalPoints(goal, recorded, 'week', null);
    expect(weekly).toHaveLength(1);
    expect(weekly[0].value).toBe(4);
    expect(weekly[0].metTarget).toBe(true);

    const student = makeStudent([goal]);
    const [reportRow] = buildProgressReport({ student, goals: [goal], sessions });
    expect(reportRow.status).toBe('mastered');
    expect(reportRow.latest).toBe('4 words');

    const narrative = buildNarrative({ student, goals: [goal], sessions });
    expect(narrative).toContain('4 unique unprompted words');
    expect(narrative).toContain('By word type:');
  });

  it('merges split-session vocabulary entries cleanly and formats words in formatDataValue', () => {
    const merged = mergeGoalData([
      { words: [{ word: 'jump', category: 'verb', prompted: true }, { word: 'run', category: 'verb' }] },
      { words: [{ word: 'Jump', category: 'verb' }, { word: 'hop', category: 'verb' }] },
    ]);
    expect(merged.words).toEqual([
      { word: 'jump', category: 'verb' },
      { word: 'run', category: 'verb' },
      { word: 'hop', category: 'verb' },
    ]);
    expect(formatDataValue([{ word: 'big', category: 'descriptive', prompted: true }])).toBe('big (descriptive, prompted)');
  });

  it('classifies IEP vocabulary growth goals on import and tracks wordCategory in schemas and change summaries', () => {
    const verbs = classifyGoal('By May, the student will add 15 new verbs to their expressive vocabulary.');
    expect(verbs).toEqual({ type: 'VOCABULARY_GROWTH', wordCategory: 'verb' });
    expect(goalTarget('VOCABULARY_GROWTH', 'add 15 new verbs')).toBe(15);

    const desc = classifyGoal('By May, the student will acquire 20 new descriptive words during play.');
    expect(desc).toEqual({ type: 'VOCABULARY_GROWTH', wordCategory: 'descriptive' });
    expect(goalTarget('VOCABULARY_GROWTH', 'acquire 20 new descriptive words')).toBe(20);

    const nouns = classifyGoal('By May, the student will learn 25 new nouns in daily routines.');
    expect(nouns).toEqual({ type: 'VOCABULARY_GROWTH', wordCategory: 'noun' });

    const mixed = classifyGoal('By May, the student will add 30 new words across nouns, verbs, and descriptive words.');
    expect(mixed).toEqual({ type: 'VOCABULARY_GROWTH', wordCategory: 'all' });

    expect(
      AssignedGoalEditSchema.safeParse({
        name: 'New verbs',
        smartGoal: 'By June, add 15 new verbs.',
        dataCaptureType: 'VOCABULARY_GROWTH',
        wordCategory: 'verb',
        sessionTargetValue: 15,
      }).success,
    ).toBe(true);

    expect(
      GoalTemplateSchema.safeParse({
        name: 'New descriptive words',
        type: 'VOCABULARY_GROWTH',
        dataCaptureType: 'VOCABULARY_GROWTH',
        wordCategory: 'descriptive',
        smartGoalPrompt: 'Add 15 new descriptive words.',
        sessionTargetValue: 15,
      }).success,
    ).toBe(true);

    const goal = makeGoal({ wordCategory: 'verb' });
    expect(assignedGoalChanges(goal, { wordCategory: 'descriptive' })).toEqual([
      { label: 'Target word type', from: 'Verbs (action words)', to: 'Descriptive words (adjectives / adverbs)' },
    ]);
    expect(
      goalTemplateChanges(
        {
          id: 't1', name: 'T', type: 'VOCABULARY_GROWTH', smartGoalPrompt: 'prompt text', generatedSmartGoal: '',
          createdAt: new Date(), isDefault: false, wordCategory: 'noun',
        },
        { wordCategory: 'all' },
      ),
    ).toEqual([
      { label: 'Target word type', from: 'Nouns (people, places, things)', to: 'All word types' },
    ]);
  });
});
