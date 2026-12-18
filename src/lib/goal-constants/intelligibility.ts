import type { GoalTemplate } from '../types';

export { INTELLIGIBILITY_FIELDS } from './fields';

// Built-in Intelligibility goals. Each statement names what is judged (words or utterances), the listener and the
// speech task, so Data Entry starts every session with those settings (intelligibility.ts reads them from the text).

const BY = 'as measured by SLP or teacher observation and data collection';
const statement = (text: string) => ({ smartGoalPrompt: text, generatedSmartGoal: text });

export const INTELLIGIBILITY_TEMPLATES: Omit<GoalTemplate, 'id' | 'createdAt' | 'userId'>[] = [
  {
    name: 'Speak intelligibly in conversation with familiar listeners',
    type: 'INTELLIGIBILITY', isDefault: true, sessionTargetValue: 80,
    ...statement(`By [date], the student will produce utterances in conversation that are understood by a familiar listener (e.g., teacher, family member) in 80% of utterances across 3 consecutive sessions, ${BY}.`),
  },
  {
    name: 'Speak intelligibly in conversation with unfamiliar listeners',
    type: 'INTELLIGIBILITY', isDefault: true, sessionTargetValue: 70,
    ...statement(`By [date], the student will produce utterances in conversation that are understood by an unfamiliar listener in 70% of utterances across 3 consecutive sessions, ${BY}.`),
  },
  {
    name: 'Speak intelligibly in sentences',
    type: 'INTELLIGIBILITY', isDefault: true, sessionTargetValue: 80,
    ...statement(`By [date], the student will produce sentences during structured activities (e.g., describing pictures, retelling) that are understood by a familiar listener in 80% of utterances across 3 consecutive sessions, ${BY}.`),
  },
  {
    name: 'Produce intelligible single words',
    type: 'INTELLIGIBILITY', isDefault: true, sessionTargetValue: 90,
    ...statement(`By [date], the student will produce single words during picture naming that are understood by a familiar listener with 90% of words understood across 3 consecutive sessions, ${BY}.`),
  },
  {
    name: 'Increase words understood in connected speech (unfamiliar listener)',
    type: 'INTELLIGIBILITY', isDefault: true, sessionTargetValue: 75,
    ...statement(`By [date], the student will speak in conversation with 75% of words understood by an unfamiliar listener across 3 consecutive sessions, ${BY}.`),
  },
];
