import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers';

// Moving a device from the names stored before 5.9.4 (ascended_…, the ascended-datatool database) to the current ones
// (storage-name-migration.ts). Each "launch" loads fresh copies of the modules, as a reload does. The app only runs on
// the current names now, so a 5.9.3 device is made by storing data and then renaming it all back to the old names. The
// in-memory IndexedDB is carried across launches by snapshot.

let storage: ReturnType<typeof memoryStorage>;
let names: typeof import('../storage-names');
let migration: typeof import('../storage-name-migration');
let store: typeof import('../secure-store');
let dataStore: typeof import('../data-store');
let groups: typeof import('../student-groups');
let idb: typeof import('../indexed-db-store');

const alone = async () => true;
const notAlone = async () => false;

async function launch() {
  const snapshot = idb?.snapshotMemoryDatabases();
  vi.resetModules();
  idb = await import('../indexed-db-store');
  idb.useMemoryIndexedDb();
  idb.resetMemoryIndexedDb();
  if (snapshot) idb.restoreMemoryDatabases(snapshot);
  names = await import('../storage-names');
  migration = await import('../storage-name-migration');
  store = await import('../secure-store');
  dataStore = await import('../data-store');
  groups = await import('../student-groups');
}

const students = [
  { id: 's1', name: 'Ava', goals: [], createdAt: '2026-01-01', userId: 'u', isArchived: false },
  { id: 's2', name: 'Ben', goals: [], createdAt: '2026-01-01', userId: 'u', isArchived: false },
];
const sessions = [{ sessionId: 'x1', studentId: 's1', studentName: 'Ava', date: '2026-10-05', time: '09:00', goals: [] }];
const groupList = [{ id: 'g1', name: 'Room 12', studentIds: ['s1', 's2'] }];

/** Stores data the way a device on 5.9.3 has it: lists in the ascended-datatool database, the rest in localStorage. */
async function legacyDevice(passcode?: string) {
  await launch();
  expect(names.KEY_PREFIX).toBe('tallymetrics_');
  const keys = dataStore.storageKeys('u');
  storage.setItem(keys.students!, JSON.stringify(students));
  storage.setItem(keys.sessions!, JSON.stringify(sessions));
  await dataStore.hydrateLists(keys);
  groups.saveStudentGroups('u', groupList);
  storage.setItem('tallymetrics_theme', 'light');
  if (passcode) await store.enablePasscode(passcode);
  await store.flushWrites();

  // Back to the old names. Encrypted values are bound to the old names already, so they move as stored.
  for (const key of allKeys()) {
    if (!names.isAppStorageKey(key) && !key.startsWith('__tallymetrics_')) continue;
    let value = storage.getItem(key)!;
    storage.removeItem(key);
    if (key === names.NAMES_FLAG_KEY) continue;
    if (key === 'tallymetrics_idb_migrated_v1') {
      value = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(value)).map(([k, v]) => [names.legacyStorageName(k), v])));
    }
    storage.setItem(names.legacyStorageName(key), value);
  }
  const snapshot = idb.snapshotMemoryDatabases();
  const rename = (key: string) => (key === 'tallymetrics' ? 'ascended-datatool' : key.replace(/^tallymetrics\//, 'ascended-datatool/'));
  idb.restoreMemoryDatabases({
    stores: new Map([...snapshot.stores].map(([key, rows]) => [rename(key), rows])),
    metas: new Map([...snapshot.metas].map(([key, meta]) => [rename(key), meta])),
  });
  await launch();
  expect(keysStartingWith('tallymetrics_')).toEqual([]);
  expect(idb.snapshotMemoryDatabases().stores.get('ascended-datatool/students')?.size).toBe(2);
}

const allKeys = () => [...storage.store.keys()];
const keysStartingWith = (prefix: string) => allKeys().filter(key => key.startsWith(prefix));

beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} });
  idb = undefined as unknown as typeof idb;
});

describe('moving to the current storage names', () => {
  it('moves every key and the database, then the next launch reads the same data under the new names', async () => {
    await legacyDevice();
    const before = keysStartingWith('ascended_');
    expect(before.length).toBeGreaterThan(3);

    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
    expect(keysStartingWith('ascended_')).toEqual([]);
    expect(storage.getItem(names.NAMES_FLAG_KEY)).toBe('1');
    for (const key of before) expect(storage.getItem(names.currentStorageName(key)), key).not.toBeNull();
    // The list of which lists live in IndexedDB names its keys: they are renamed inside it too.
    expect(Object.keys(JSON.parse(storage.getItem('tallymetrics_idb_migrated_v1')!)).every(k => k.startsWith('tallymetrics_'))).toBe(true);
    const dbs = idb.snapshotMemoryDatabases().stores;
    expect(dbs.get('tallymetrics/students')?.size).toBe(2);
    expect([...dbs.keys()].some(key => key.startsWith('ascended-datatool/'))).toBe(false);

    await launch();
    expect(names.KEY_PREFIX).toBe('tallymetrics_');
    expect(names.DB_NAME).toBe('tallymetrics');
    const keys = dataStore.storageKeys('u');
    expect(keys.students).toBe('tallymetrics_students_v2_u');
    const results = await dataStore.hydrateLists(keys);
    expect(results.map(r => r.status)).toEqual(['already', 'already', 'already']);
    expect(dataStore.readList(keys.students)).toMatchObject([{ id: 's1' }, { id: 's2' }]);
    expect(dataStore.readList(keys.sessions)).toMatchObject([{ sessionId: 'x1' }]);
    expect(groups.getStudentGroups('u')).toEqual(groupList);
    expect(await migration.moveToCurrentNames(alone)).toBe('current');
  }, 30000);

  it('moves a passcode-protected device while it is locked, and the passcode still opens everything', async () => {
    await legacyDevice('passcode1');
    expect(storage.getItem('ascended_student_groups_v1_u')!.startsWith('enc2:')).toBe(true);

    // Nothing is decrypted during the move: the passcode is never asked for.
    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
    // Moved as stored, not re-encrypted.
    expect(storage.getItem('tallymetrics_student_groups_v1_u')!.startsWith('enc2:')).toBe(true);

    await launch();
    expect(store.isPasscodeEnabled()).toBe(true);
    expect(await store.unlock('wrong-passcode')).toBe(false);
    expect(await store.unlock('passcode1')).toBe(true);
    const keys = dataStore.storageKeys('u');
    await dataStore.hydrateLists(keys);
    expect(dataStore.readList(keys.students)).toMatchObject([{ id: 's1' }, { id: 's2' }]);
    expect(dataStore.readList(keys.sessions)).toMatchObject([{ sessionId: 'x1' }]);
    expect(groups.getStudentGroups('u')).toEqual(groupList);
    expect(store.getQuarantinedLists()).toEqual([]);
  }, 60000);

  it('keeps each encrypted value bound to its own key: moved to another key it no longer opens', async () => {
    await legacyDevice('passcode1');
    await launch();
    await migration.moveToCurrentNames(alone);
    // A student group value copied over another user's groups must not open there.
    storage.setItem('tallymetrics_student_groups_v1_other', storage.getItem('tallymetrics_student_groups_v1_u')!);
    await launch();
    expect(await store.unlock('passcode1')).toBe(true);
    expect(groups.getStudentGroups('u')).toEqual(groupList);
    expect(groups.getStudentGroups('other')).toEqual([]);
    expect(store.isUndecryptable('tallymetrics_student_groups_v1_other')).toBe(true);
  }, 60000);

  it('does nothing while another tab may be open, and leaves the old names exactly as they were', async () => {
    await legacyDevice();
    const before = new Map(allKeys().map(key => [key, storage.getItem(key)]));
    expect(await migration.moveToCurrentNames(notAlone)).toBe('not-alone');
    expect(new Map(allKeys().map(key => [key, storage.getItem(key)]))).toEqual(before);
    expect(idb.snapshotMemoryDatabases().stores.get('ascended-datatool/students')?.size).toBe(2);
    // Once alone, it moves.
    await launch();
    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
  }, 30000);

  it('undoes a move that fails partway (storage unavailable) and leaves the old names exactly as they were', async () => {
    await legacyDevice();
    const before = new Map(allKeys().map(key => [key, storage.getItem(key)]));
    let writes = 0;
    const setItem = storage.setItem.bind(storage);
    storage.setItem = (key: string, value: string) => {
      if (key.startsWith('tallymetrics_') && ++writes === 4) throw new DOMException('denied', 'SecurityError');
      setItem(key, value);
    };
    expect(await migration.moveToCurrentNames(alone)).toBe('failed');
    storage.setItem = setItem;
    expect(new Map(allKeys().map(key => [key, storage.getItem(key)]))).toEqual(before);
    const dbs = idb.snapshotMemoryDatabases().stores;
    expect([...dbs.keys()].some(key => key.startsWith('tallymetrics/'))).toBe(false);
    expect(dbs.get('ascended-datatool/students')?.size).toBe(2);

    // The next launch tries again and succeeds.
    await launch();
    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
    await launch();
    const keys = dataStore.storageKeys('u');
    await dataStore.hydrateLists(keys);
    expect(dataStore.readList(keys.students)).toMatchObject([{ id: 's1' }, { id: 's2' }]);
  }, 30000);

  it('undoes the move when the database copy fails, and keeps the old database', async () => {
    await legacyDevice();
    const before = new Map(allKeys().map(key => [key, storage.getItem(key)]));
    idb.setIndexedDbWriteFailure(true);
    expect(await migration.moveToCurrentNames(alone)).toBe('failed');
    idb.setIndexedDbWriteFailure(false);
    expect(new Map(allKeys().map(key => [key, storage.getItem(key)]))).toEqual(before);
    expect(idb.snapshotMemoryDatabases().stores.get('ascended-datatool/students')?.size).toBe(2);
  }, 30000);

  it('finishes a move interrupted after the switch was recorded, keeping values already under the new names', async () => {
    await legacyDevice();
    await launch();
    await migration.moveToCurrentNames(alone);
    // An older tab (or an interrupted move) leaves values under the old names afterwards.
    storage.setItem('ascended_theme', 'contrast'); // the current copy exists: it is kept
    storage.setItem('ascended_report_tab', 'goals'); // only under the old name: moved
    await launch();
    expect(await migration.moveToCurrentNames(notAlone)).toBe('current');
    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
    expect(keysStartingWith('ascended_')).toEqual([]);
    expect(storage.getItem('tallymetrics_theme')).toBe('light');
    expect(storage.getItem('tallymetrics_report_tab')).toBe('goals');
    expect(await migration.moveToCurrentNames(alone)).toBe('current');
  }, 30000);

  it('starts a new device (nothing under the old names) on the current names without asking about other tabs', async () => {
    await launch();
    const isAlone = vi.fn(alone);
    expect(await migration.moveToCurrentNames(isAlone)).toBe('current');
    expect(storage.getItem(names.NAMES_FLAG_KEY)).toBe('1');
    expect(isAlone).not.toHaveBeenCalled();
    expect(await migration.moveToCurrentNames(isAlone)).toBe('current');
    expect(isAlone).not.toHaveBeenCalled();
  });

  it('lets a moved device start while other tabs are open; leftovers wait for a launch alone', async () => {
    await legacyDevice();
    await migration.moveToCurrentNames(alone);
    storage.setItem('ascended_report_tab', 'goals');
    await launch();
    expect(await migration.moveToCurrentNames(notAlone)).toBe('current');
    expect(storage.getItem('ascended_report_tab')).toBe('goals');
    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
    expect(storage.getItem('tallymetrics_report_tab')).toBe('goals');
  }, 30000);

  it('starts a moved device even when checking for the old database fails (IndexedDB briefly unavailable)', async () => {
    await legacyDevice();
    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
    await launch();
    const spy = vi.spyOn(idb, 'databaseExists').mockRejectedValue(new Error('Connection to Indexed Database server lost'));
    const isAlone = vi.fn(alone);
    expect(await migration.moveToCurrentNames(isAlone)).toBe('current');
    expect(isAlone).not.toHaveBeenCalled();
    spy.mockRestore();
  }, 30000);

  it('moves a device too full to hold two copies of its data, one value at a time', async () => {
    await legacyDevice();
    storage.setItem('ascended_drafts_u', 'x'.repeat(3000));
    storage.setItem('ascended_notes_u', 'y'.repeat(3000));
    const before = new Map(allKeys().map(key => [key, storage.getItem(key)]));
    const used = () => [...storage.store].reduce((n, [k, v]) => n + k.length + v.length, 0);
    // Room for one more large value, but not for a second copy of everything.
    const limit = used() + 3500;
    const setItem = storage.setItem.bind(storage);
    storage.setItem = (key: string, value: string) => {
      const current = storage.getItem(key);
      const after = used() - (current === null ? 0 : key.length + current.length) + key.length + value.length;
      if (after > limit) throw new DOMException('full', 'QuotaExceededError');
      setItem(key, value);
    };
    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
    storage.setItem = setItem;
    expect(keysStartingWith('ascended_')).toEqual([]);
    expect(storage.getItem(names.NAMES_FLAG_KEY)).toBe('1');
    for (const [key, value] of before) {
      if (key === 'ascended_idb_migrated_v1') continue;
      expect(storage.getItem(names.currentStorageName(key)), key).toBe(value);
    }
    await launch();
    const keys = dataStore.storageKeys('u');
    await dataStore.hydrateLists(keys);
    expect(dataStore.readList(keys.students)).toMatchObject([{ id: 's1' }, { id: 's2' }]);
  }, 30000);

  it('puts every value back under its old name when moving one at a time fails too', async () => {
    await legacyDevice();
    const before = new Map(allKeys().map(key => [key, storage.getItem(key)]));
    const setItem = storage.setItem.bind(storage);
    let writes = 0;
    storage.setItem = (key: string, value: string) => {
      // Full on the 2nd copy of the first pass, and again on the 4th value moved one at a time.
      if (key.startsWith('tallymetrics_') && [2, 6].includes(++writes)) throw new DOMException('full', 'QuotaExceededError');
      setItem(key, value);
    };
    expect(await migration.moveToCurrentNames(alone)).toBe('failed');
    storage.setItem = setItem;
    expect(new Map(allKeys().map(key => [key, storage.getItem(key)]))).toEqual(before);
    expect([...idb.snapshotMemoryDatabases().stores.keys()].some(key => key.startsWith('tallymetrics/'))).toBe(false);
  }, 30000);

  it('moves the smallest values first when moving one at a time', async () => {
    await legacyDevice();
    storage.setItem('ascended_drafts_u', 'x'.repeat(3000));
    const order: string[] = [];
    const setItem = storage.setItem.bind(storage);
    let first = true;
    storage.setItem = (key: string, value: string) => {
      // Full on the first pass's first copy, so the move goes one value at a time.
      if (first && key.startsWith('tallymetrics_')) { first = false; throw new DOMException('full', 'QuotaExceededError'); }
      if (key.startsWith('tallymetrics_') && key !== names.NAMES_FLAG_KEY) order.push(key);
      setItem(key, value);
    };
    expect(await migration.moveToCurrentNames(alone)).toBe('moved');
    storage.setItem = setItem;
    const sizes = order.map(key => storage.getItem(key)!.length);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(order[order.length - 1]).toBe('tallymetrics_drafts_u');
  }, 30000);

  it('saves a copy of the old-name values exactly as stored when the move fails', async () => {
    await legacyDevice('correct horse');
    const before = Object.fromEntries(keysStartingWith('ascended_').map(key => [key, storage.getItem(key)]));
    const copy = migration.legacyDataCopy(new Date(2026, 11, 18));
    expect(copy.fileName).toBe('Tallymetrics-device-copy_2026-12-18.json');
    const parsed = JSON.parse(copy.text);
    expect(parsed.format).toBe('tallymetrics-device-copy');
    expect(parsed.localStorage).toEqual(before);
    // Nothing on the device changed.
    expect(Object.fromEntries(keysStartingWith('ascended_').map(key => [key, storage.getItem(key)]))).toEqual(before);
  }, 30000);

  it('Delete All Data removes a leftover old database too, so the next launch never moves its records back', async () => {
    await legacyDevice();
    await migration.moveToCurrentNames(alone);
    // An earlier move couldn't delete the old database (another tab held it open): it is still there.
    const leftover = idb.snapshotMemoryDatabases();
    await legacyDevice();
    const old = idb.snapshotMemoryDatabases();
    idb.restoreMemoryDatabases({
      stores: new Map([...leftover.stores, ...[...old.stores].filter(([k]) => k.startsWith('ascended-datatool/'))]),
      metas: new Map([...leftover.metas, ...[...old.metas].filter(([k]) => k.startsWith('ascended-datatool'))]),
    });
    for (const key of keysStartingWith('ascended_')) storage.removeItem(key);
    storage.setItem(names.NAMES_FLAG_KEY, '1');
    expect(idb.snapshotMemoryDatabases().stores.get('ascended-datatool/students')?.size).toBe(2);

    await store.deleteAllListData();
    const dbs = idb.snapshotMemoryDatabases().stores;
    expect([...dbs.keys()].some(key => key.startsWith('ascended-datatool/'))).toBe(false);
    expect([...dbs].filter(([k]) => k.startsWith('tallymetrics/')).every(([, rows]) => rows.size === 0)).toBe(true);

    // Even with the names flag removed along with everything else, nothing comes back.
    storage.clear();
    await launch();
    expect(await migration.moveToCurrentNames(alone)).toBe('current');
    const keys = dataStore.storageKeys('u');
    await dataStore.hydrateLists(keys);
    expect(dataStore.readList(keys.students)).toEqual([]);
  }, 30000);

  it('erasing protected data (forgotten passcode) removes a leftover old database too', async () => {
    await legacyDevice('passcode1');
    await launch();
    storage.setItem(names.NAMES_FLAG_KEY, '1');
    expect(idb.snapshotMemoryDatabases().stores.get('ascended-datatool/students')?.size).toBe(2);
    store.eraseProtectedData();
    await vi.waitFor(() => {
      expect([...idb.snapshotMemoryDatabases().stores.keys()].some(key => key.startsWith('ascended-datatool/'))).toBe(false);
    });
  }, 60000);

  it('maps names both ways', async () => {
    await launch();
    expect(names.currentStorageName('ascended_students_v2_u')).toBe('tallymetrics_students_v2_u');
    expect(names.currentStorageName('__ascended_space_check')).toBe('__tallymetrics_space_check');
    expect(names.legacyStorageName('tallymetrics_abc_lists')).toBe('ascended_abc_lists');
    expect(names.legacyStorageName('__tallymetrics_space_check')).toBe('__ascended_space_check');
    expect(names.legacyStorageName('ascended_abc_lists')).toBe('ascended_abc_lists');
    expect(names.legacyStorageName('sidebar_enabled')).toBe('sidebar_enabled');
  });
});
