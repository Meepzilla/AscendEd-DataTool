import { beforeEach, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers';

// Review of 5.0.0's sealed storage: turning protection off when it is interrupted, another open tab after protection
// was turned off and on again, and resetting the passcode with the recovery key. "Reloads" load the modules again over
// the same stored rows; a second tab is a second copy of the modules over the same storage.
const S = 'ascended_students_v2_u';
const T = 'ascended_goal_templates_v2_u';
const X = 'ascended_sessions_v2_u';
const CONFIG_KEY = 'ascended_passcode_v1';
const MIGRATION_FLAG_KEY = 'ascended_idb_migrated_v1';
const keys = { students: S, templates: T, sessions: X };

let storage: ReturnType<typeof memoryStorage>;
let idb: typeof import('../indexed-db-store');
let store: typeof import('../secure-store');
let dataStore: typeof import('../data-store');

async function load(rows?: Record<string, import('../indexed-db-store').IdRecord[]>) {
  vi.doUnmock('../indexed-db-store');
  vi.resetModules();
  idb = await import('../indexed-db-store');
  idb.useMemoryIndexedDb();
  idb.resetMemoryIndexedDb();
  if (rows) for (const [name, list] of Object.entries(rows)) await idb.putRecords(name as never, list);
  store = await import('../secure-store');
  store.setPersistRetryDelaysForTests([0, 0]);
  dataStore = await import('../data-store');
}

/** Another tab: its own copy of the modules, over the same IndexedDB and localStorage. */
async function otherTab() {
  const shared = idb;
  vi.resetModules();
  vi.doMock('../indexed-db-store', () => shared);
  const tabStore = await import('../secure-store');
  tabStore.setPersistRetryDelaysForTests([0, 0]);
  return { store: tabStore, dataStore: await import('../data-store') };
}

async function allRows() {
  return { students: await idb.getAllRecords('students'), sessions: await idb.getAllRecords('sessions') };
}

/** Opened again later: the modules reload over the same rows. */
async function reopen() {
  const rows = await allRows();
  await load(rows);
  storage.setItem(MIGRATION_FLAG_KEY, JSON.stringify({ [S]: true, [X]: true }));
}

const checkForm = () => (JSON.parse(storage.getItem(CONFIG_KEY)!).check as string).slice(0, 5);

beforeEach(async () => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', globalThis);
  await load();
  await dataStore.hydrateLists(keys);
  await store.setItemAsync(S, JSON.stringify([{ id: 's1', name: 'Ava' }, { id: 's2', name: 'Ben' }]));
  await store.setItemAsync(X, JSON.stringify([{ sessionId: 'x1', studentId: 's1' }]));
});

it('turning protection off, interrupted after the rows were made plain text, leaves everything readable and can be tried again', async () => {
  await store.enablePasscode('passcode1');
  expect(checkForm()).toBe('enc2:'); // sealed
  // The settings can't be removed (the last step): the rows are plain text by then, protection is still on.
  const removeItem = storage.removeItem.bind(storage);
  storage.removeItem = (k: string) => {
    if (k === CONFIG_KEY) throw new DOMException('interrupted', 'UnknownError');
    removeItem(k);
  };
  await expect(store.disablePasscode('passcode1')).rejects.toThrow();
  storage.removeItem = removeItem;
  expect(store.isPasscodeEnabled()).toBe(true);
  expect((await idb.getAllRecords('students')).every(r => !r.v.startsWith('enc'))).toBe(true);

  // Opened again: the passcode still unlocks and nothing is refused as damaged.
  await reopen();
  expect(await store.unlock('passcode1')).toBe(true);
  const results = await dataStore.hydrateLists(keys);
  expect(results.find(r => r.key === S)?.status).toBe('already');
  expect(store.getQuarantinedLists()).toEqual([]);
  expect(JSON.parse(store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(['Ava', 'Ben']);
  expect(checkForm()).toBe('enc2:'); // the unlock sealed it again

  // Trying again works.
  await store.disablePasscode('passcode1');
  expect(store.isPasscodeEnabled()).toBe(false);
  await reopen();
  await dataStore.hydrateLists(keys);
  expect(JSON.parse(store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(['Ava', 'Ben']);
}, 60000);

it('a tab still open with the old data key refuses to save once another tab turned protection off and on again', async () => {
  await store.enablePasscode('passcode1');
  const tabB = { store, dataStore };
  expect(await tabB.store.keyStillCurrent()).toBe(true);

  const tabA = await otherTab();
  expect(await tabA.store.unlock('passcode1')).toBe(true);
  await tabA.dataStore.hydrateLists(keys);
  await tabA.store.disablePasscode('passcode1');
  await tabA.store.enablePasscode('passcode2'); // a new data key

  // Tab B notices (PasscodeGate reloads it to the lock screen) and its save is refused, not stored under a dead key.
  expect(await tabB.store.keyStillCurrent()).toBe(false);
  await expect(tabB.store.setItemAsync(S, JSON.stringify([{ id: 's1', name: 'Ava' }, { id: 's2', name: 'Ben' }, { id: 's3', name: 'Cy' }])))
    .rejects.toThrow(/changed in another tab/);
  tabB.store.setItem('ascended_student_groups_v1_u', '[]');
  await expect(tabB.store.flushWrites()).rejects.toThrow(/changed in another tab/);

  // The students are intact under the new passcode.
  await reopen();
  expect(await store.unlock('passcode2')).toBe(true);
  const results = await dataStore.hydrateLists(keys);
  expect(results.find(r => r.key === S)?.status).toBe('already');
  expect(JSON.parse(store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(['Ava', 'Ben']);
}, 60000);

it('a passcode change in another tab keeps the same data key, so an open tab keeps saving', async () => {
  await store.enablePasscode('passcode1');
  const tabB = { store, dataStore };
  const tabA = await otherTab();
  expect(await tabA.store.unlock('passcode1')).toBe(true);
  await tabA.dataStore.hydrateLists(keys);
  await tabA.store.changePasscode('passcode1', 'passcode2');
  expect(await tabB.store.keyStillCurrent()).toBe(true);
  await tabB.store.setItemAsync(S, JSON.stringify([{ id: 's1', name: 'Ava' }, { id: 's2', name: 'Ben' }, { id: 's3', name: 'Cy' }]));
  await reopen();
  expect(await store.unlock('passcode2')).toBe(true);
  await dataStore.hydrateLists(keys);
  expect(JSON.parse(store.getItem(S)!)).toHaveLength(3);
}, 60000);

it('resetting the passcode with the recovery key keeps the seal it just made', async () => {
  const recoveryKey = store.generateRecoveryKey();
  await store.enablePasscode('passcode1', 15, recoveryKey);
  await store.unsealForTests(); // set up by an earlier version: not sealed yet
  expect(checkForm()).toBe('enc1:');
  await reopen();
  await store.resetPasscodeWithRecoveryKey(recoveryKey, 'passcode9');
  expect(checkForm()).toBe('enc2:');

  // Plain text planted afterwards is refused, not accepted as genuine.
  const rows = await allRows();
  await load({ ...rows, students: [{ k: 'evil', v: JSON.stringify({ id: 'evil', name: 'Planted' }), o: -1 }, ...rows.students] });
  storage.setItem(MIGRATION_FLAG_KEY, JSON.stringify({ [S]: true, [X]: true }));
  expect(await store.unlock('passcode9')).toBe(true);
  await dataStore.hydrateLists(keys);
  expect(store.isUndecryptable(S)).toBe(true);
}, 60000);

/** Web Locks shared by both "tabs" (the real ones are shared by every tab of the site): one holder at a time, in order. */
function sharedLocks() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request(name: string, callback: () => Promise<unknown>) {
      const run = (tails.get(name) ?? Promise.resolve()).then(() => callback());
      tails.set(name, run.catch(() => {}));
      return run;
    },
  };
}

it("a save from another tab while protection is being turned off is neither lost under a dead key nor written over", async () => {
  vi.stubGlobal('navigator', { locks: sharedLocks() });
  await store.enablePasscode('passcode1');
  const tabB = { store, dataStore };
  const tabA = await otherTab();
  expect(await tabA.store.unlock('passcode1')).toBe(true);
  await tabA.dataStore.hydrateLists(keys);

  // Tab B saves after tab A's rewrite has read the rows and before it writes them back.
  let saveB: Promise<void> | undefined;
  idb.setAfterNextMemoryRead('sessions', async () => {
    saveB = tabB.store.setItemAsync(S, JSON.stringify([{ id: 's1', name: 'Ava B' }, { id: 's2', name: 'Ben' }, { id: 's3', name: 'Cy' }]));
    saveB.catch(() => {});
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
  await tabA.store.disablePasscode('passcode1');
  expect(saveB).toBeDefined();
  const savedB = await saveB!.then(() => true, (error: Error) => {
    expect(error.message).toMatch(/changed in another tab/); // refused, and said so: not reported as saved
    return false;
  });

  // Every row is plain text and opens; tab B's save is either all there or not there at all.
  expect([...(await allRows()).students, ...(await allRows()).sessions].every(r => !r.v.startsWith('enc'))).toBe(true);
  await reopen();
  expect(store.isPasscodeEnabled()).toBe(false);
  const results = await dataStore.hydrateLists(keys);
  expect(results.find(r => r.key === S)?.status).not.toBe('skipped-corrupt');
  expect(JSON.parse(store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(savedB ? ['Ava B', 'Ben', 'Cy'] : ['Ava', 'Ben']);
}, 60000);
