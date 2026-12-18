import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers';

// Settings that couldn't be read (custom goal types, ABC lists, communication functions, student groups) read as
// "none". A backup used to save them as none, and a Replace restore of it then cleared the unreadable data.
const TYPES = 'tallymetrics_custom_goal_types_v1_u';
const GROUPS = 'tallymetrics_student_groups_v1_u';
const ABC = 'tallymetrics_abc_lists';

let storage: ReturnType<typeof memoryStorage>;
let store: typeof import('../secure-store');
let backupMod: typeof import('../backup');
let restoreMod: typeof import('../restore');
let groupsMod: typeof import('../student-groups');
let typesMod: typeof import('../custom-goal-types');
let abc: typeof import('../abc-lists');

async function freshModules() {
  vi.resetModules();
  const idb = await import('../indexed-db-store');
  idb.useMemoryIndexedDb();
  idb.resetMemoryIndexedDb();
  store = await import('../secure-store');
  backupMod = await import('../backup');
  restoreMod = await import('../restore');
  groupsMod = await import('../student-groups');
  typesMod = await import('../custom-goal-types');
  abc = await import('../abc-lists');
}

const type = {
  id: 'ct1', version: 1, name: 'Rating thing', color: '#123456', kind: 'rating' as const,
  rating: { min: 1, max: 5, levelLabels: [] }, direction: 'increase' as const, extras: { promptLevel: false, notes: true }, createdAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(async () => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} });
  await freshModules();
});

async function damageSettings() {
  typesMod.saveCustomGoalTypes('u', [type]);
  groupsMod.saveStudentGroups('u', [{ id: 'g1', name: 'Room 12', studentIds: [] }]);
  abc.saveAbcLists({ antecedents: ['Asked to wait'], behaviors: [], consequences: [] });
  await store.enablePasscode('passcode1');
  await store.flushWrites();
  storage.setItem(TYPES, 'enc1:damaged-data');
  storage.setItem(GROUPS, 'enc1:damaged-data');
  storage.setItem(ABC, 'enc1:damaged-data');
  await freshModules();
  expect(await store.unlock('passcode1')).toBe(true);
}

describe('backing up settings that cannot be read', () => {
  it('leaves them out, names them, and reports the backup incomplete', async () => {
    await damageSettings();
    const { backup, incomplete } = await backupMod.buildBackupFromStorage('u');
    expect(incomplete).toBe(true);
    expect(backup.settings?.customGoalTypes).toBeUndefined();
    expect(backup.settings?.studentGroups).toBeUndefined();
    expect(backup.settings?.abcLists).toBeUndefined();
    expect(backup.settings?.notBackedUp).toEqual(['abcLists', 'studentGroups', 'customGoalTypes']);
    // The marker survives the file, checksum included.
    const parsed = backupMod.parseBackup(await backupMod.backupFileText(backup));
    expect(parsed.settings?.notBackedUp).toEqual(['abcLists', 'studentGroups', 'customGoalTypes']);
  }, 30000);

  it('a readable device makes a complete backup with no marker', async () => {
    typesMod.saveCustomGoalTypes('u', [type]);
    const { backup, incomplete } = await backupMod.buildBackupFromStorage('u');
    expect(incomplete).toBe(false);
    expect(backup.settings?.notBackedUp).toBeUndefined();
    expect(backup.settings?.customGoalTypes).toEqual([type]);
  });

  it('Replace leaves alone the settings the backup names as not backed up', async () => {
    await damageSettings();
    const { backup } = await backupMod.buildBackupFromStorage('u');
    const errors: unknown[] = [];
    expect(restoreMod.restoreBackupSettings(backup, 'replace', 'u', e => errors.push(e))).toEqual([]);
    expect(errors).toEqual([]);
    await store.flushWrites();
    expect(storage.getItem(TYPES)).toBe('enc1:damaged-data');
    expect(storage.getItem(GROUPS)).toBe('enc1:damaged-data');
    expect(storage.getItem(ABC)).toBe('enc1:damaged-data');
  }, 30000);
});

describe('settings a restore cannot save', () => {
  it('are returned and named in the restore message', async () => {
    await damageSettings();
    const backup = backupMod.parseBackup(await backupMod.backupFileText(backupMod.createBackup(
      { students: [], goalTemplates: [], sessions: [] },
      { customGoalTypes: [type], studentGroups: [{ id: 'g9', name: 'New', studentIds: [] }] },
    )));
    const failures = restoreMod.restoreBackupSettings(backup, 'merge', 'u', () => {});
    expect(failures.map(f => f.name)).toEqual(['studentGroups', 'customGoalTypes']);
    const leftOut = backupMod.describeLeftOut(backup).join('; ');
    expect(leftOut).toMatch(/the student groups settings \(they couldn't be saved on this device: /);
    expect(leftOut).toMatch(/the custom goal types settings/);
  }, 30000);
});

describe('settings damaged in the backup file', () => {
  // A block parseBackup had to leave out (droppedSettings) is not "the backup had none": Replace used to clear the
  // device's own ABC lists, communication functions and student groups for it.
  const damagedBackup = async (settings: unknown) => {
    const json = JSON.parse(await backupMod.backupFileText(backupMod.createBackup({ students: [], goalTemplates: [], sessions: [] })));
    delete json.checksum;
    json.settings = settings;
    return backupMod.parseBackup(JSON.stringify(json));
  };
  const deviceSettings = () => {
    abc.saveAbcLists({ antecedents: ['Asked to wait'], behaviors: [], consequences: [] });
    commMod.saveCommFunctions([{ key: 'mine', label: 'Mine' }]);
    groupsMod.saveStudentGroups('u', [{ id: 'g1', name: 'Room 12', studentIds: [] }]);
  };
  let commMod: typeof import('../comm-functions');
  beforeEach(async () => { commMod = await import('../comm-functions'); });

  it('Replace keeps the device\'s own and the message says so', async () => {
    deviceSettings();
    const backup = await damagedBackup({
      abcLists: { antecedents: 'not-an-array', behaviors: [], consequences: [] },
      commFunctions: 'junk',
      studentGroups: [{ id: 5 }],
    });
    expect(backup.droppedSettings).toEqual(['abcLists', 'commFunctions', 'studentGroups']);
    expect(restoreMod.restoreBackupSettings(backup, 'replace', 'u', () => {})).toEqual([]);
    expect(abc.loadAbcLists().antecedents).toEqual(['Asked to wait']);
    expect(commMod.loadCommFunctions().map(f => f.key)).toContain('mine');
    expect(groupsMod.getStudentGroups('u').map(g => g.id)).toEqual(['g1']);
    const leftOut = backupMod.describeLeftOut(backup);
    expect(leftOut).toEqual([
      "the ABC lists settings (damaged in the backup; this device's own were kept)",
      "the communication functions settings (damaged in the backup; this device's own were kept)",
      "the student groups settings (damaged in the backup; this device's own were kept)",
    ]);
  });

  it('Replace keeps the device\'s own when the whole settings object is damaged', async () => {
    deviceSettings();
    const backup = await damagedBackup('junk');
    expect(backup.droppedSettings).toEqual(['settings']);
    restoreMod.restoreBackupSettings(backup, 'replace', 'u', () => {});
    expect(abc.loadAbcLists().antecedents).toEqual(['Asked to wait']);
    expect(commMod.loadCommFunctions().map(f => f.key)).toContain('mine');
    expect(groupsMod.getStudentGroups('u').map(g => g.id)).toEqual(['g1']);
  });

  it('Replace still restores the readable blocks next to a damaged one', async () => {
    deviceSettings();
    const backup = await damagedBackup({ abcLists: { antecedents: 'not-an-array' }, studentGroups: [{ id: 'g9', name: 'New', studentIds: [] }] });
    restoreMod.restoreBackupSettings(backup, 'replace', 'u', () => {});
    expect(abc.loadAbcLists().antecedents).toEqual(['Asked to wait']);
    expect(groupsMod.getStudentGroups('u').map(g => g.id)).toEqual(['g9']);
    // Not in the backup at all (not damaged): Replace clears it, as before.
    expect(commMod.loadCommFunctions().map(f => f.key)).not.toContain('mine');
  });
});
