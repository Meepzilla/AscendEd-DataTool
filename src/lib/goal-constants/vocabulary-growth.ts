import type { GoalTemplate } from '../types';

export { VOCABULARY_GROWTH_FIELDS } from './fields';

const OBSERVED = 'as measured by SLP or teacher observation and data collection';

export const VOCABULARY_GROWTH_TEMPLATES: Omit<GoalTemplate, 'id' | 'createdAt' | 'userId'>[] = [
  {
    name: 'Add 15 new verbs to expressive vocabulary',
    type: 'VOCABULARY_GROWTH',
    isDefault: true,
    sessionTargetValue: 15,
    wordCategory: 'verb',
    smartGoalPrompt: `By [date], during play, routines, or structured activities, the student will add at least 15 new verbs (action words) to their expressive vocabulary without a prompt, ${OBSERVED}.`,
    generatedSmartGoal: `By [date], during play, routines, or structured activities, the student will add at least 15 new verbs (action words) to their expressive vocabulary without a prompt, ${OBSERVED}.`,
  },
  {
    name: 'Add 15 new descriptive words (adjectives) to expressive vocabulary',
    type: 'VOCABULARY_GROWTH',
    isDefault: true,
    sessionTargetValue: 15,
    wordCategory: 'descriptive',
    smartGoalPrompt: `By [date], during play, reading, or structured activities, the student will add at least 15 new descriptive words (e.g., size, color, feelings, texture) to their expressive vocabulary without a prompt, ${OBSERVED}.`,
    generatedSmartGoal: `By [date], during play, reading, or structured activities, the student will add at least 15 new descriptive words (e.g., size, color, feelings, texture) to their expressive vocabulary without a prompt, ${OBSERVED}.`,
  },
  {
    name: 'Add 20 new nouns to expressive vocabulary',
    type: 'VOCABULARY_GROWTH',
    isDefault: true,
    sessionTargetValue: 20,
    wordCategory: 'noun',
    smartGoalPrompt: `By [date], during daily routines or structured activities, the student will add at least 20 new nouns (people, places, objects) to their expressive vocabulary without a prompt, ${OBSERVED}.`,
    generatedSmartGoal: `By [date], during daily routines or structured activities, the student will add at least 20 new nouns (people, places, objects) to their expressive vocabulary without a prompt, ${OBSERVED}.`,
  },
  {
    name: 'Add 25 new words across word types (nouns, verbs, descriptive)',
    type: 'VOCABULARY_GROWTH',
    isDefault: true,
    sessionTargetValue: 25,
    wordCategory: 'all',
    smartGoalPrompt: `By [date], using their preferred communication method, the student will add at least 25 new words across word types (verbs, nouns, descriptive words, location words, and core words) without a prompt, ${OBSERVED}.`,
    generatedSmartGoal: `By [date], using their preferred communication method, the student will add at least 25 new words across word types (verbs, nouns, descriptive words, location words, and core words) without a prompt, ${OBSERVED}.`,
  },
  {
    name: 'Add 10 new location words (prepositions)',
    type: 'VOCABULARY_GROWTH',
    isDefault: true,
    sessionTargetValue: 10,
    wordCategory: 'preposition',
    smartGoalPrompt: `By [date], during play or structured activities, the student will add at least 10 new location words (e.g., in, on, under, behind, next to) to their expressive vocabulary without a prompt, ${OBSERVED}.`,
    generatedSmartGoal: `By [date], during play or structured activities, the student will add at least 10 new location words (e.g., in, on, under, behind, next to) to their expressive vocabulary without a prompt, ${OBSERVED}.`,
  },
  {
    name: 'Add 15 new core vocabulary words (speech, sign, or AAC)',
    type: 'VOCABULARY_GROWTH',
    isDefault: true,
    sessionTargetValue: 15,
    wordCategory: 'core',
    smartGoalPrompt: `By [date], during classroom routines and communication exchanges, the student will add at least 15 new core vocabulary words (by speech, sign, or AAC) without a prompt, ${OBSERVED}.`,
    generatedSmartGoal: `By [date], during classroom routines and communication exchanges, the student will add at least 15 new core vocabulary words (by speech, sign, or AAC) without a prompt, ${OBSERVED}.`,
  },
];
