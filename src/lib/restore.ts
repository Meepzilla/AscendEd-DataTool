import type { AppBackup, BackupData, ParsedBackup, RestoreMode, RestoreSummary, SettingName } from './backup';
import { mergeBackupData } from './backup';
import { loadAbcLists, mergeAbcLists, saveAbcLists, saveAbcListsForRestore } from './abc-lists';
import { loadCommFunctions, mergeCommFunctions, saveCommFunctions, saveCommFunctionsForRestore } from './comm-functions';
import { getStudentGroups, saveStudentGroups, saveStudentGroupsForRestore } from './student-groups';
import { getCustomGoalTypes, saveCustomGoalTypes, saveCustomGoalTypesForRestore } from './custom-goal-types';
import { byDateDesc, byName } from './data-store';

// Restoring a backup (Settings → Backup & Restore): what the device's lists become, and the backup's settings.

/**
 * The lists after restoring: 'replace' uses the backup's, 'merge' adds the backup's records that aren't
 * already here. The summary counts the records loaded (replace) or added (merge).
 */
/** The items with the first of each id kept: a backup holding one id twice would fail the restore's read-back. */
function firstOfEachId<T>(items: T[], id: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = id(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function planRestore(current: BackupData, backup: AppBackup, mode: RestoreMode): { next: BackupData; summary: RestoreSummary } {
  let next: BackupData = {
    students: firstOfEachId(backup.data.students, s => s.id),
    goalTemplates: firstOfEachId(backup.data.goalTemplates, t => t.id),
    sessions: firstOfEachId(backup.data.sessions, s => s.sessionId),
  };
  let summary: RestoreSummary = { students: next.students.length, goalTemplates: next.goalTemplates.length, sessions: next.sessions.length, goals: 0 };
  if (mode === 'merge') {
    const result = mergeBackupData(current, next);
    next = result.merged;
    summary = result.added;
  }
  return {
    next: { students: [...next.students].sort(byName), goalTemplates: [...next.goalTemplates].sort(byName), sessions: [...next.sessions].sort(byDateDesc) },
    summary,
  };
}

/**
 * Restores the backup's settings: custom ABC lists, the communication functions list, saved student groups and custom goal types. Replace uses the
 * backup's (leaving existing custom goal types intact only when the backup was made before custom types existed, and leaving
 * alone any setting the backup names as not backed up because it couldn't be read, and any it held damaged (droppedSettings),
 * keeping this device's own and noting it in settingsKept); merge adds what this device doesn't have.
 * A failure saving any setting is passed to onError and returned. It is also recorded on the backup (settingsNotRestored),
 * so the restore's message (describeLeftOut) says which settings weren't restored.
 */
export function restoreBackupSettings(backup: AppBackup, mode: RestoreMode, userId: string | undefined, onError: (error: unknown) => void): { name: SettingName; message: string }[] {
  const failures: { name: SettingName; message: string }[] = [];
  const notBackedUp = new Set(backup.settings?.notBackedUp ?? []);
  // Damaged in the backup file, so parseBackup left it out: that isn't "the backup had none".
  const dropped = new Set((backup as Partial<ParsedBackup>).droppedSettings ?? []);
  const kept: string[] = [];
  const attempt = (name: SettingName, restore: () => void) => {
    // Not in the backup because it couldn't be read: Replace keeps this device's, as Merge does.
    if (mode === 'replace' && notBackedUp.has(name)) return;
    // Damaged in the backup (the block, or the whole settings object): Replace keeps this device's too.
    if (mode === 'replace' && (dropped.has(name) || dropped.has('settings'))) {
      if (dropped.has(name)) kept.push(name);
      return;
    }
    try {
      restore();
    } catch (error) {
      onError(error);
      failures.push({ name, message: error instanceof Error ? error.message : String(error) });
    }
  };
  const abcLists = backup.settings?.abcLists;
  attempt('abcLists', () => {
    if (mode === 'replace') saveAbcListsForRestore(abcLists ?? null);
    else if (abcLists) saveAbcLists(mergeAbcLists(loadAbcLists(), abcLists));
  });
  const commFunctions = backup.settings?.commFunctions;
  attempt('commFunctions', () => {
    if (mode === 'replace') saveCommFunctionsForRestore(commFunctions ?? null);
    else if (commFunctions?.length) saveCommFunctions(mergeCommFunctions(loadCommFunctions(), commFunctions));
  });
  const groups = backup.settings?.studentGroups;
  attempt('studentGroups', () => {
    if (mode === 'replace') saveStudentGroupsForRestore(userId, firstOfEachId(groups ?? [], g => g.id));
    else if (groups?.length) {
      const existing = getStudentGroups(userId);
      saveStudentGroups(userId, [...existing, ...groups.filter(g => !existing.some(e => e.id === g.id))]);
    }
  });
  const customTypes = backup.settings?.customGoalTypes;
  attempt('customGoalTypes', () => {
    if (mode === 'replace' && customTypes !== undefined) {
      saveCustomGoalTypesForRestore(userId, firstOfEachId(customTypes, t => t.id));
    } else if (customTypes?.length) {
      const existing = getCustomGoalTypes(userId);
      saveCustomGoalTypes(userId, [...existing, ...customTypes.filter(t => !existing.some(e => e.id === t.id))]);
    }
  });
  if (failures.length) (backup as ParsedBackup).settingsNotRestored = failures;
  if (kept.length || dropped.has('settings')) (backup as ParsedBackup).settingsKept = dropped.has('settings') ? [...kept, 'settings'] : kept;
  return failures;
}
