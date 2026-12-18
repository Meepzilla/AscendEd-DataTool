import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers';
import type { DataEntryDraft } from '../data-entry-draft';

// data-entry-draft.ts: a failed draft save is no longer swallowed — saveDataEntryDraft returns
// whether it landed and records the failure, so the Data Entry screen can show the draft did not
// persist and offer a retry.
let storage: ReturnType<typeof memoryStorage>;
let draft: typeof import('../data-entry-draft');
let failures: typeof import('../storage-failure');

const draftValue = (overrides: Partial<DataEntryDraft> = {}): DataEntryDraft => ({
  savedAt: '2026-11-06T10:00:00.000Z',
  sessionTime: '09:00',
  sessionEndTime: '09:30',
  selectedStudentIds: ['s1'],
  focusedStudentSlotIndex: 0,
  focusedGoalIndexByStudentId: {},
  isStudentAccessLocked: false,
  isHeaderCardCollapsed: false,
  students: { s1: { activity: 'Circle time', notes: '', goalData: {} } },
  ...overrides,
});

beforeEach(async () => {
  storage = memoryStorage();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', storage);
  vi.resetModules();
  draft = await import('../data-entry-draft');
  failures = await import('../storage-failure');
});

describe('saveDataEntryDraft', () => {
  it('saves the draft and returns true, and it loads back', () => {
    expect(draft.saveDataEntryDraft('u', draftValue())).toBe(true);
    expect(draft.loadDataEntryDraft('u')).toEqual(draftValue());
    expect(failures.getStorageFailure('draft')).toBe(null);
  });

  it('returns false and records the failure when storage is full', () => {
    const original = storage.setItem;
    storage.setItem = (k: string, v: string) => {
      if (k.startsWith('tallymetrics_data_entry_draft_v1_')) throw new DOMException('Storage is full', 'QuotaExceededError');
      return original(k, v);
    };
    expect(draft.saveDataEntryDraft('u', draftValue())).toBe(false);
    expect(draft.saveDataEntryDraft('u', draftValue())).toBe(false);
    expect(failures.getStorageFailure('draft')).toMatchObject({ source: 'draft', quota: true });
    expect(draft.loadDataEntryDraft('u')).toBe(null);
    storage.setItem = original;
    // A later save landing clears the failure, so the indicator goes away.
    expect(draft.saveDataEntryDraft('u', draftValue())).toBe(true);
    expect(failures.getStorageFailure('draft')).toBe(null);
  });

  it('returns true without a user (nothing to save it for)', () => {
    expect(draft.saveDataEntryDraft(undefined, draftValue())).toBe(true);
    expect(failures.getStorageFailures()).toHaveLength(0);
  });
});

describe('in-flight draft entry saves (keyed by save id)', () => {
  const entry = (activity: string) => ({ activity, notes: '', goalData: { g1: { correct: 1 } } });

  it('tracks multiple concurrent saves for the same student independently and restores an older failed save', () => {
    const owner1 = {};
    const owner2 = {};
    const s1 = entry('First');
    const s2 = entry('Second');
    draft.saveDataEntryDraft('u', draftValue({ students: { s1: s2 } }));

    const id1 = draft.beginDraftEntrySave('u', 's1', s1, owner1);
    const id2 = draft.beginDraftEntrySave('u', 's1', s2, owner2);
    expect(id1).not.toBe(id2);
    expect(draft.draftEntriesSaving('u', 's1').map(s => s.id)).toEqual([id1, id2]);

    // Newer save succeeds first (replaces s2 in draft with still-in-flight s1 so closing now doesn't lose s1),
    // then older save fails (keeps s1 in draft).
    draft.endDraftEntrySave(id2, true);
    expect(draft.loadDataEntryDraft('u')?.students.s1?.activity).toBe('First');
    expect(draft.draftEntriesSaving('u', 's1').map(s => s.id)).toEqual([id1]);

    draft.endDraftEntrySave(id1, false);
    expect(draft.loadDataEntryDraft('u')?.students.s1?.activity).toBe('First');
    expect(draft.getEndedDraftSave(id1)?.saved).toBe(false);
    expect(draft.draftEntriesSaving('u', 's1')).toEqual([]);
  });

  it('does not overwrite newer unsaved work in the draft when an older save fails', () => {
    const s1 = entry('First');
    const unsavedNewer = entry('Newer typed work');
    draft.saveDataEntryDraft('u', draftValue({ students: { s1: unsavedNewer } }));

    const id1 = draft.beginDraftEntrySave('u', 's1', s1, {});
    draft.endDraftEntrySave(id1, false);
    expect(draft.loadDataEntryDraft('u')?.students.s1?.activity).toBe('Newer typed work');
  });

  it('reconstructs a minimal draft and restores selectedStudentIds when a save fails with no draft or student removed', () => {
    const s1 = entry('Lost draft');
    // Case A: no draft in storage at all.
    const id1 = draft.beginDraftEntrySave('u', 's1', s1, {});
    draft.endDraftEntrySave(id1, false);
    expect(draft.loadDataEntryDraft('u')?.selectedStudentIds).toEqual(['s1']);
    expect(draft.loadDataEntryDraft('u')?.students.s1?.activity).toBe('Lost draft');

    // Case B: draft exists, but s1 was removed from selectedStudentIds while saving.
    draft.saveDataEntryDraft('u', draftValue({ selectedStudentIds: ['s2'], students: {} }));
    const id2 = draft.beginDraftEntrySave('u', 's1', s1, {});
    draft.endDraftEntrySave(id2, false);
    expect(draft.loadDataEntryDraft('u')?.selectedStudentIds).toEqual(['s2', 's1']);
    expect(draft.loadDataEntryDraft('u')?.students.s1?.activity).toBe('Lost draft');
  });
});
