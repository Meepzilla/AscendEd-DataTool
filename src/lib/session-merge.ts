import { cleanBarriers } from './communication-trials';
import { cleanSupportsPresent } from './comm-views';
import { compareSessionsOldestFirst, parseDateOnly } from './helpers';
import { sessionMinutes, sessionServiceMinutes } from './student-overview';
import { SERVICE_TYPES, type Goal, type ServiceType, type SessionData, type SessionGoalData } from './types';
import { alignTimes, finalizeBehaviorData } from './goal-constants/behavior';
import { STORY_LINKING_WORDS, STORY_PARTS, linkingWordField } from './goal-constants/story-elements';
import { countDataAsTrials } from './count-to-trials';

// Sessions → Merge: records of one student's session that were saved in parts (saved, then more data collected
// and saved again) become one session. Its time runs from the earliest start to the latest end, so service
// minutes count the time once instead of once per save, and the goal data is combined:
// - counts add up (correct/incorrect, prompts, behavior counts, observation minutes, fluency counts...);
// - lists are joined (trials, ABC incidents, duration episodes, occurrence times, intervals);
// - task analysis steps and item mastery items keep each one's latest score; utterances are joined; ratings, settings (interval length, interval method)
//   and other single values keep the latest; story element scores keep the best score given;
// - summaries worked out from the data (% of intervals, average latency, duration totals, ABC counts) are worked out again;
// - notes and activities are joined.
// Only sessions of the same student on the same day that took place (not missed) can be merged.

/** Why these sessions can't be merged, or null when they can. */
export function mergeProblem(sessions: SessionData[]): string | null {
  if (sessions.length < 2) return 'Select at least two sessions.';
  if (sessions.some(s => s.missed)) return 'Missed sessions can\'t be merged.';
  if (new Set(sessions.map(s => s.studentId)).size > 1) return 'Select sessions of one student.';
  // A date that can't be read (every one would read as the same "Invalid Date") can't be shown to be the same day.
  if (sessions.some(s => Number.isNaN(parseDateOnly(s.date).getTime()))) return 'A session has a date that can\'t be read, so it can\'t be merged.';
  if (new Set(sessions.map(s => parseDateOnly(s.date).toDateString())).size > 1) return 'Select sessions on the same day.';
  return null;
}

const joinText = (values: (string | undefined)[], separator: string) =>
  [...new Set(values.map(v => (v ?? '').trim()).filter(Boolean))].join(separator);

const toMinutes = (t?: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? '');
  if (!m) return null;
  const hours = Number(m[1]), minutes = Number(m[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
};

/** Appending a list without counting the same entry twice: records (objects, e.g. ABC incidents) dedup by
 * content, so the same incident saved in two parts counts once; plain values (trials, intervals, latencies,
 * duration episodes) dedup only when the whole list is the same one saved again, since two parts genuinely
 * hold different intervals or trials with the same values. */
const appendList = (current: unknown[], value: unknown[]): unknown[] => {
  if (value.some(v => v !== null && typeof v === 'object')) {
    const seen = new Set(current.map(v => JSON.stringify(v)));
    return [...current, ...value.filter(v => { const k = JSON.stringify(v); if (seen.has(k)) return false; seen.add(k); return true; })];
  }
  return JSON.stringify(value) === JSON.stringify(current) ? current : [...current, ...value];
};

// Numbers that are settings, times or summaries rather than counts: they keep the latest value (summaries are
// worked out again afterwards).
const NOT_ADDED = new Set([
  'rating', 'gasLevel', 'numberOfTrials', 'trialsPerAttempt', 'runningSince',
  'intervalSeconds', 'intervalCount', 'scoredCount', 'percentIntervals',
  'averageSeconds', 'trialCount', 'totalSeconds', 'episodeCount', 'incidentCount',
  'timerStartedAt', 'cueGivenAt',
]);
const STORY_PART_KEYS = new Set<string>(STORY_PARTS.map(p => p.key));
const STORY_LINKING_KEYS = STORY_LINKING_WORDS.map(linkingWordField);
const JOINED_TEXT_KEYS = new Set(['notes', 'details', 'observationNotes', 'secondaryBehaviors', 'nextStep']);
const PAIRED_LIST_KEYS = new Set(['episodeSeconds', 'episodeStarts', 'latencies', 'trialTimes']);

const isBlank = (v: unknown) => v === null || (typeof v === 'string' && v.trim() === '');

/** Whether a STORY_ELEMENTS part only holds untouched initial defaults (all 0s, no linking words/notes, not marked recorded). */
const isUntouchedStoryPart = (part: Record<string, any> | undefined): boolean => {
  if (!part || part.recorded === true) return false;
  const hasStoryKey = Object.keys(part).some(k => STORY_PART_KEYS.has(k));
  if (!hasStoryKey) return false;
  for (const key of STORY_PART_KEYS) {
    if (part[key] !== undefined && Number(part[key]) !== 0) return false;
  }
  for (const key of STORY_LINKING_KEYS) {
    if (part[key] !== undefined && Number(part[key]) !== 0) return false;
  }
  if (part.notes !== undefined && !isBlank(part.notes)) return false;
  return true;
};

// Single values a goal starts with before it is worked on (a rating starts at 3, a GAS level is unset): a later
// part that didn't work on the goal still saves them, so they replace an earlier part's value only when the
// later part recorded the goal (or neither part did, as in sessions saved before the recorded mark).
const STARTING_VALUES = new Set(['rating']);

/** Observation minutes, stored as typed text ("15") or a number; null when not entered. */
const minutesValue = (v: unknown): number | null => {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Combines one goal's data from several sessions, oldest first. */
export function mergeGoalData(parts: Record<string, any>[]): Record<string, any> {
  const result: Record<string, any> = {};
  const hasTouchedStoryPart = parts.some(p => Object.keys(p ?? {}).some(k => STORY_PART_KEYS.has(k)) && !isUntouchedStoryPart(p));
  let lastIntervalsStartedAt: unknown = undefined;

  for (const part of parts) {
    const skipStoryPartDefaults = hasTouchedStoryPart && isUntouchedStoryPart(part);

    // Pair duration episodes with their start timestamps so equal durations at different times are both kept
    // and array lengths stay aligned.
    if (Array.isArray(part?.episodeSeconds)) {
      const partSecs = part.episodeSeconds;
      const hasStarts = Array.isArray(part.episodeStarts);
      const partStarts = alignTimes(part.episodeStarts, partSecs.length);
      if (!Array.isArray(result.episodeSeconds)) {
        result.episodeSeconds = [...partSecs];
        if (hasStarts) result.episodeStarts = partStarts;
      } else {
        const curStarts = alignTimes(result.episodeStarts, result.episodeSeconds.length);
        const same =
          JSON.stringify(partSecs) === JSON.stringify(result.episodeSeconds) &&
          JSON.stringify(partStarts) === JSON.stringify(curStarts);
        if (!same) {
          result.episodeSeconds = [...result.episodeSeconds, ...partSecs];
          if (hasStarts || Array.isArray(result.episodeStarts)) {
            result.episodeStarts = [...curStarts, ...partStarts];
          }
        }
      }
    }

    // Pair latency trials with their cue timestamps so equal latencies at different times are both kept
    // and array lengths stay aligned.
    if (Array.isArray(part?.latencies)) {
      const partLat = part.latencies;
      const hasTimes = Array.isArray(part.trialTimes);
      const partTimes = alignTimes(part.trialTimes, partLat.length);
      if (!Array.isArray(result.latencies)) {
        result.latencies = [...partLat];
        if (hasTimes) result.trialTimes = partTimes;
      } else {
        const curTimes = alignTimes(result.trialTimes, result.latencies.length);
        const same =
          JSON.stringify(partLat) === JSON.stringify(result.latencies) &&
          JSON.stringify(partTimes) === JSON.stringify(curTimes);
        if (!same) {
          result.latencies = [...result.latencies, ...partLat];
          if (hasTimes || Array.isArray(result.trialTimes)) {
            result.trialTimes = [...curTimes, ...partTimes];
          }
        }
      }
    }

    for (const [key, value] of Object.entries(part ?? {})) {
      // Absent, not cleared: a part that never recorded a field (e.g. an untouched GAS goal whose
      // gasLevel is undefined) must not wipe the level an earlier part recorded.
      if (value === undefined) continue;
      if (PAIRED_LIST_KEYS.has(key) && (Array.isArray(part?.episodeSeconds) && (key === 'episodeSeconds' || key === 'episodeStarts') || Array.isArray(part?.latencies) && (key === 'latencies' || key === 'trialTimes'))) {
        continue;
      }
      if (skipStoryPartDefaults && STORY_PART_KEYS.has(key)) continue;

      const current = result[key];
      if (current === undefined) {
        result[key] = Array.isArray(value) ? [...value] : value;
        if (key === 'intervals') lastIntervalsStartedAt = part?.startedAt;
        continue;
      }
      if (key === 'observationMinutes') {
        // Observation time adds up across the parts (the app stores it as the text typed, e.g. "15").
        const a = minutesValue(current), b = minutesValue(value);
        if (a !== null || b !== null) result.observationMinutes = (a ?? 0) + (b ?? 0);
        continue;
      }
      if (STARTING_VALUES.has(key) && part?.recorded !== true && result.recorded === true) continue;
      if (key === 'steps' && Array.isArray(current) && Array.isArray(value)) {
        // Task analysis stores { level } objects; custom checklist goals store booleans per step.
        const length = Math.max(current.length, value.length);
        if (current.some(v => typeof v === 'boolean') || value.some(v => typeof v === 'boolean')) {
          result.steps = Array.from({ length }, (_, i) => Boolean(current[i]) || Boolean(value[i]));
        } else {
          result.steps = Array.from({ length }, (_, i) => (value[i]?.level ? value[i] : current[i] ?? value[i]));
        }
      } else if (key === 'items' && Array.isArray(current) && Array.isArray(value)) {
        // Item mastery: one entry per item (by name); a later part's mark replaces an earlier one, and an item
        // left unmarked in a later part keeps the earlier mark.
        const merged = new Map<string, { label: string; result: string }>();
        for (const entry of [...current, ...value] as { label?: unknown; result?: unknown }[]) {
          if (!entry || typeof entry.label !== 'string') continue;
          const k = entry.label.trim().toLowerCase();
          const result = typeof entry.result === 'string' ? entry.result : '';
          const prev = merged.get(k);
          if (!prev || result) merged.set(k, { label: entry.label, result: result || prev?.result || '' });
        }
        result.items = [...merged.values()];
      } else if (key === 'words' && Array.isArray(current) && Array.isArray(value)) {
        // Vocabulary growth: deduplicate words case-insensitively across merged session parts;
        // unprompted use supersedes prompted use in the same session.
        const merged = new Map<string, { word: string; category: string; prompted?: boolean }>();
        for (const entry of [...current, ...value] as { word?: unknown; category?: unknown; prompted?: unknown }[]) {
          if (!entry || typeof entry.word !== 'string') continue;
          const clean = entry.word.trim().replace(/\s+/g, ' ');
          if (!clean) continue;
          const k = clean.toLowerCase();
          const category = typeof entry.category === 'string' && entry.category ? entry.category : 'other';
          const prompted = Boolean(entry.prompted);
          const prev = merged.get(k);
          if (!prev) {
            merged.set(k, prompted ? { word: clean, category, prompted: true } : { word: clean, category });
          } else if (prev.prompted && !prompted) {
            merged.set(k, { word: prev.word, category: category !== 'other' ? category : prev.category });
          }
        }
        result.words = [...merged.values()];
      } else if (key === 'trials' && Array.isArray(current) && Array.isArray(value)) {
        // Trial grids: every scored trial (unscored ones don't count toward anything). The same grid saved
        // in two parts counts once, except trials converted from counts: those are all alike (every one correct),
        // so two parts with the same count are different sessions' trials, not one grid saved twice.
        const converted = part?.countConverted !== undefined || result.countConverted !== undefined;
        const grids = !converted && JSON.stringify(value) === JSON.stringify(current) ? current : [...current, ...value];
        const scored = grids.filter(t => t !== 'untouched');
        result.trials = scored.length ? scored : [...value];
      } else if (key === 'supportsPresent' && Array.isArray(current) && Array.isArray(value)) {
        // Communication duration: the supports present in either part, once each.
        result.supportsPresent = cleanSupportsPresent([...current, ...value]);
      } else if (key === 'intervals' && Array.isArray(current) && Array.isArray(value)) {
        const sameObservation =
          JSON.stringify(value) === JSON.stringify(current) &&
          (part?.startedAt ?? null) === (lastIntervalsStartedAt ?? null);
        if (!sameObservation) {
          result.intervals = [...current, ...value];
          lastIntervalsStartedAt = part?.startedAt;
        }
      } else if (Array.isArray(current) && Array.isArray(value)) {
        result[key] = appendList(current, value);
      } else if (key === 'startedAt' && current) {
        // Interval recording: keeps when the first part's intervals began.
      } else if (typeof current === 'number' && typeof value === 'number' && STORY_PART_KEYS.has(key)) {
        result[key] = Math.max(current, value); // the same story part scored again: its best score
      } else if (typeof current === 'number' && typeof value === 'number' && !NOT_ADDED.has(key)) {
        result[key] = current + value;
      } else if (typeof current === 'boolean' && typeof value === 'boolean') {
        result[key] = current || value;
      } else if (JOINED_TEXT_KEYS.has(key) && typeof current === 'string' && typeof value === 'string') {
        result[key] = joinText([current, value], '; ');
      } else if (isBlank(value) && !isBlank(current)) {
        // Empty in a later part (Data Entry resets a card's text fields after saving, and saves them empty):
        // that part didn't record it, so the earlier value (target sound, word list, food...) stays.
      } else {
        // The latest single value (rating, target sound, food...).
        result[key] = value;
      }
    }
  }
  if (Array.isArray(result.trials)) result.numberOfTrials = result.trials.length;
  // Work the summaries out again from the combined data.
  if (Array.isArray(result.episodeSeconds)) Object.assign(result, finalizeBehaviorData('BEHAVIOR_DURATION', result));
  if (Array.isArray(result.incidents)) Object.assign(result, finalizeBehaviorData('BEHAVIOR_ABC', result));
  if (Array.isArray(result.intervals)) {
    if (result.intervals.length > 0) result.intervalCount = result.intervals.length;
    Object.assign(result, finalizeBehaviorData('BEHAVIOR_INTERVAL', result));
  }
  if (Array.isArray(result.latencies)) Object.assign(result, finalizeBehaviorData('BEHAVIOR_LATENCY', result));
  return result;
}

/** The merged session (keeping the earliest one's id), from sessions that passed mergeProblem. */
export function mergeSessions(sessions: SessionData[]): SessionData {
  const ordered = [...sessions].sort(compareSessionsOldestFirst);
  const first = ordered[0];
  const latest = ordered[ordered.length - 1];
  const starts = ordered.map(s => toMinutes(s.time)).filter((m): m is number => m !== null);
  // Only an end time counts as an end: a part with no end time must not contribute its start as its end.
  const ends = ordered.map(s => toMinutes(s.endTime)).filter((m): m is number => m !== null);
  const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

  // Union goal headers across all parts so goals recorded in earlier parts remain editable and reportable.
  const headerById = new Map<string, Goal>();
  for (const part of ordered) {
    for (const header of part.originalGoalHeaders ?? []) headerById.set(header.id, header);
  }

  const convertedHeaders = new Map<string, Goal>();
  const goalIds = [...new Set(ordered.flatMap(s => (s.goals ?? []).map(g => g.goalId)))];
  const goals: SessionGoalData[] = goalIds.map(goalId => {
    const entries = ordered.map(s => s.goals?.find(g => g.goalId === goalId)).filter((g): g is SessionGoalData => !!g);
    const last = entries[entries.length - 1];
    // A part whose count was converted to trials merged with one still a count: the count is converted too (as the
    // goal converts it), so its times become trials instead of being added to a count no trial reflects.
    // The goal as the latest converted part recorded it (a part still a count was recorded as a count goal).
    const convertedIn = [...ordered].reverse().find(s => s.goals?.some(g => g.goalId === goalId && g.data?.countConverted !== undefined));
    const header = convertedIn?.originalGoalHeaders?.find(h => h.id === goalId);
    if (header) convertedHeaders.set(goalId, header);
    const parts = header ? entries.map(e => countDataAsTrials(e.data, header)) : entries.map(e => e.data);
    return { ...last, data: mergeGoalData(parts) };
  });

  const time = starts.length ? fmt(Math.min(...starts)) : first.time;
  const endTime = ends.length ? fmt(Math.max(...ends)) : first.endTime;
  // Behavior observation time adds up across the parts, but can't be longer than the merged session. The cap
  // uses the merged span itself (not sessionMinutes, which returns null past 600 minutes), so a long merged
  // session still caps it.
  const span = starts.length && ends.length ? Math.max(...ends) - Math.min(...starts) : null;
  if (span !== null && span > 0) goals.forEach(g => {
    const observed = minutesValue(g.data.observationMinutes);
    if (observed !== null) g.data.observationMinutes = Math.min(observed, span);
  });

  // The split of minutes across service types: each part's split (a part without one counts all its minutes
  // as Related Service, as it did on its own), added up. Without any split the merged span counts as Related, as
  // before. When the parts overlap the total can exceed the merged span, so it is scaled down to fit.
  let serviceMinutes: SessionData['serviceMinutes'] = undefined;
  if (ordered.some(s => s.serviceMinutes)) {
    const totals: Partial<Record<ServiceType, number>> = {};
    for (const part of ordered) {
      const split = sessionServiceMinutes(part);
      for (const type of SERVICE_TYPES) if (split[type]) totals[type] = (totals[type] ?? 0) + split[type]!;
    }
    const total = SERVICE_TYPES.reduce((sum, type) => sum + (totals[type] ?? 0), 0);
    if (total > 0) {
      const scale = span !== null && span > 0 && total > span ? span / total : 1;
      // Rounded together, so the parts add up to the rounded total (rounding each on its own could pass it by a minute).
      const types = SERVICE_TYPES.filter(t => totals[t]);
      const target = Math.round(total * scale);
      const floors = types.map(t => Math.floor(totals[t]! * scale));
      let short = target - floors.reduce((a, b) => a + b, 0);
      // The remaining minutes go to the types with the largest fractional parts.
      const order = types.map((t, i) => i).sort((a, b) => (totals[types[b]]! * scale - floors[b]) - (totals[types[a]]! * scale - floors[a]));
      for (const i of order) { if (short <= 0) break; floors[i]++; short--; }
      serviceMinutes = Object.fromEntries(types.map((t, i) => [t, floors[i]]).filter(([, minutes]) => (minutes as number) > 0));
    }
  }

  const latestHeaderIds = new Set((latest.originalGoalHeaders ?? []).map(h => h.id));
  const originalGoalHeaders: Goal[] = [
    ...(latest.originalGoalHeaders ?? []).map(h => headerById.get(h.id) ?? h),
    ...[...headerById.values()].filter(h => !latestHeaderIds.has(h.id)),
  ].map(h => convertedHeaders.get(h.id) ?? h);

  return {
    ...first,
    time,
    endTime,
    activity: joinText(ordered.map(s => s.activity), '; '),
    notes: joinText(ordered.map(s => s.notes), '\n'),
    goals,
    originalGoalHeaders,
    serviceMinutes,
    // A barrier seen in any part was seen in the session. Session-level only: never part of a score.
    accessBarriers: ordered.some(s => s.accessBarriers?.length) ? cleanBarriers(ordered.flatMap(s => s.accessBarriers ?? [])) : undefined,
  };
}

/** Minutes before and after merging (the sum of each record's minutes, and the merged span). */
export function mergedMinutes(sessions: SessionData[]): { before: number; after: number } {
  return { before: sessions.reduce((sum, s) => sum + (sessionMinutes(s) ?? 0), 0), after: sessionMinutes(mergeSessions(sessions)) ?? 0 };
}
