import { beforeEach, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers';

// Review of 5.0.0's sealed storage: turning protection off when it is interrupted, another open tab after protection
// was turned off and on again, and resetting the passcode with the recovery key. "Reloads" load the modules again over
// the same stored rows; a second tab is a second copy of the modules over the same storage.
const S = 'tallymetrics_students_v2_u';
const T = 'tallymetrics_goal_templates_v2_u';
const X = 'tallymetrics_sessions_v2_u';
const CONFIG_KEY = 'tallymetrics_passcode_v1';
const MIGRATION_FLAG_KEY = 'tallymetrics_idb_migrated_v1';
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
  tabB.store.setItem('tallymetrics_student_groups_v1_u', '[]');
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

const GROUPS = 'tallymetrics_student_groups_v1_u';
const ABC = 'tallymetrics_abc_lists';
const storedSensitive = () => [GROUPS, ABC, S, X].map(k => [k, storage.getItem(k)] as const).filter(([, v]) => v !== null);

it("settings another tab saves while protection is being turned off are kept, as plain text", async () => {
  vi.stubGlobal('navigator', { locks: sharedLocks() });
  await store.setItemAsync(GROUPS, JSON.stringify([{ id: 'g1', name: 'Old group', studentIds: [] }]));
  await store.enablePasscode('passcode1');
  const tabB = { store, dataStore };
  const tabA = await otherTab();
  expect(await tabA.store.unlock('passcode1')).toBe(true);
  await tabA.dataStore.hydrateLists(keys);
  expect(tabA.store.getItem(GROUPS)).toContain('Old group');

  // Tab B saves an existing setting and a new one after tab A has its own copy, during A's first pass.
  const newGroups = JSON.stringify([{ id: 'g1', name: 'New group', studentIds: ['s1'] }]);
  const newAbc = JSON.stringify({ antecedents: ['Asked to wait'] });
  let saves: Promise<boolean>[] = [];
  idb.setAfterNextMemoryRead('sessions', async () => {
    saves = [GROUPS, ABC].map((k, i) => tabB.store.setItemAsync(k, i ? newAbc : newGroups).then(() => true, (error: Error) => {
      expect(error.message).toMatch(/changed in another tab/);
      return false;
    }));
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
  await tabA.store.disablePasscode('passcode1');
  const [groupsSaved, abcSaved] = await Promise.all(saves);

  // Nothing is left encrypted with the key gone, and a save reported as done is what is stored.
  for (const [k, v] of storedSensitive()) expect(v!.startsWith('enc'), k).toBe(false);
  expect(storage.getItem(GROUPS)).toBe(groupsSaved ? newGroups : JSON.stringify([{ id: 'g1', name: 'Old group', studentIds: [] }]));
  expect(storage.getItem(ABC)).toBe(abcSaved ? newAbc : null);
  expect(groupsSaved || abcSaved).toBe(true); // the race happened: B's saves landed before A's last pass
}, 60000);

it("a save in the same tab during the last step of turning protection off is stored, not deleted", async () => {
  await store.setItemAsync(GROUPS, JSON.stringify([{ id: 'g1', name: 'Old group', studentIds: [] }]));
  await store.enablePasscode('passcode1');
  const newGroups = JSON.stringify([{ id: 'g1', name: 'New group', studentIds: ['s1'] }]);
  let save: Promise<void> | undefined;
  // The first pass reads the sessions store once; the save lands during the second (last) pass.
  idb.setAfterNextMemoryRead('sessions', async () => {
    idb.setAfterNextMemoryRead('sessions', async () => {
      save = store.setItemAsync(GROUPS, newGroups);
      save.catch(() => {});
    });
  });
  await store.disablePasscode('passcode1');
  expect(save).toBeDefined();
  await expect(save!).resolves.toBeUndefined();
  expect(store.isPasscodeEnabled()).toBe(false);
  expect(storage.getItem(GROUPS)).toBe(newGroups);
  expect(store.getItem(GROUPS)).toBe(newGroups);
}, 60000);

it("a removal in the same tab during the last step of turning protection off removes the key instead of bringing it back", async () => {
  await store.setItemAsync(ABC, JSON.stringify({ antecedents: ['Custom trigger'] }));
  await store.enablePasscode('passcode1');
  let remove: Promise<void> | undefined;
  // The first pass reads the sessions store once; the removal lands during the second (last) pass.
  idb.setAfterNextMemoryRead('sessions', async () => {
    idb.setAfterNextMemoryRead('sessions', async () => {
      remove = store.removeItemAsync(ABC);
      remove.catch(() => {});
    });
  });
  await store.disablePasscode('passcode1');
  expect(remove).toBeDefined();
  await expect(remove!).resolves.toBeUndefined();
  expect(store.isPasscodeEnabled()).toBe(false);
  expect(storage.getItem(ABC)).toBeNull();
  expect(store.getItem(ABC)).toBeNull();
}, 60000);

it("a waiting same-tab save from before protection finished turning off does not overwrite a newer plaintext value", async () => {
  const baseLocks = sharedLocks();
  let holdNextLock = false;
  let releaseHeldLock: (() => void) | undefined;
  vi.stubGlobal('navigator', {
    locks: {
      request(name: string, callback: () => Promise<unknown>) {
        if (holdNextLock) {
          holdNextLock = false;
          return new Promise<void>(resolve => { releaseHeldLock = resolve; })
            .then(() => baseLocks.request(name, callback));
        }
        return baseLocks.request(name, callback);
      },
    },
  });
  await store.setItemAsync(GROUPS, JSON.stringify([{ id: 'g1', name: 'Old', studentIds: [] }]));
  await store.enablePasscode('passcode1');
  const midGroups = JSON.stringify([{ id: 'g1', name: 'Mid', studentIds: [] }]);
  const newestGroups = JSON.stringify([{ id: 'g1', name: 'Newest', studentIds: [] }]);
  let save: Promise<void> | undefined;
  idb.setAfterNextMemoryRead('sessions', async () => {
    idb.setAfterNextMemoryRead('sessions', async () => {
      save = store.setItemAsync(GROUPS, midGroups);
      save.catch(() => {});
      holdNextLock = true;
    });
  });
  await store.disablePasscode('passcode1');
  // Protection is now off; save a newer plaintext value before the queued persistOnce enters withRowsLock.
  store.setItem(GROUPS, newestGroups);
  releaseHeldLock?.();
  expect(save).toBeDefined();
  await expect(save!).resolves.toBeUndefined();
  expect(storage.getItem(GROUPS)).toBe(newestGroups);
  expect(store.getItem(GROUPS)).toBe(newestGroups);
}, 60000);

it('turning protection off that fails before any row was made plain text keeps the seal', async () => {
  await store.enablePasscode('passcode1');
  expect(checkForm()).toBe('enc2:');
  idb.setIndexedDbWriteFailure(true);
  await expect(store.disablePasscode('passcode1')).rejects.toThrow();
  idb.setIndexedDbWriteFailure(false);
  expect(store.isPasscodeEnabled()).toBe(true);
  expect(checkForm()).toBe('enc2:'); // sealed again straight away, not only at the next unlock

  // Plain text planted afterwards is refused at the next unlock, not accepted as genuine.
  const rows = await allRows();
  await load({ ...rows, students: [{ k: 'evil', v: JSON.stringify({ id: 'evil', name: 'Planted' }), o: -1 }, ...rows.students] });
  storage.setItem(MIGRATION_FLAG_KEY, JSON.stringify({ [S]: true, [X]: true }));
  expect(await store.unlock('passcode1')).toBe(true);
  await dataStore.hydrateLists(keys);
  expect(store.isUndecryptable(S)).toBe(true);
}, 60000);

it("an open tab still opens the plain-text rows another tab's interrupted turn-off left", async () => {
  await store.enablePasscode('passcode1');
  const tabB = { store, dataStore };
  const tabA = await otherTab();
  expect(await tabA.store.unlock('passcode1')).toBe(true);
  await tabA.dataStore.hydrateLists(keys);
  // Tab A's turn-off makes the rows plain text, then can't remove the settings.
  const removeItem = storage.removeItem.bind(storage);
  storage.removeItem = (k: string) => {
    if (k === CONFIG_KEY) throw new DOMException('interrupted', 'UnknownError');
    removeItem(k);
  };
  await expect(tabA.store.disablePasscode('passcode1')).rejects.toThrow();
  storage.removeItem = removeItem;
  expect((await idb.getAllRecords('students')).every(r => !r.v.startsWith('enc'))).toBe(true);

  // Tab B hears the settings change (PasscodeGate checks the key), then reloads its lists.
  expect(await tabB.store.keyStillCurrent()).toBe(true);
  const results = await tabB.dataStore.hydrateLists(keys);
  expect(results.find(r => r.key === S)?.status).not.toBe('skipped-corrupt');
  expect(tabB.store.getQuarantinedLists()).toEqual([]);
  expect(JSON.parse(tabB.store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(['Ava', 'Ben']);
}, 60000);

it("sealIfComplete runs under the rows lock and does not re-write passcode settings after another tab turns protection off", async () => {
  const baseLocks = sharedLocks();
  const held = new Set<string>();
  let onContended: (() => void) | undefined;
  vi.stubGlobal('navigator', {
    locks: {
      request(name: string, callback: () => Promise<unknown>) {
        if (held.has(name)) onContended?.();
        return baseLocks.request(name, async () => {
          held.add(name);
          try {
            return await callback();
          } finally {
            held.delete(name);
          }
        });
      },
    },
  });

  await store.enablePasscode('passcode1');
  const tabA = await otherTab();
  expect(await tabA.store.unlock('passcode1')).toBe(true);
  await tabA.dataStore.hydrateLists(keys);
  // Leave the config unsealed so another tab's unlock runs sealIfComplete.
  await tabA.store.unsealForTests();
  expect(checkForm()).toBe('enc1:');

  const tabB = await otherTab();
  let disableA: Promise<unknown> | undefined;
  const origEncrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  const encryptSpy = vi.spyOn(crypto.subtle, 'encrypt').mockImplementation(async (algorithm, cryptoKey, data) => {
    const ad = (algorithm as AesGcmParams).additionalData;
    const context = ad ? new TextDecoder().decode(ad as BufferSource) : '';
    if (context === 'ascended/check' && !disableA) {
      const contended = new Promise<void>(resolve => { onContended = resolve; });
      disableA = tabA.store.disablePasscode('passcode1');
      // If sealIfComplete does not hold ROWS_LOCK, disableA runs to completion right here before sealIfComplete writes.
      // If sealIfComplete DOES hold ROWS_LOCK, disableA blocks waiting for ROWS_LOCK and contended resolves.
      await Promise.race([disableA, contended]);
    }
    return origEncrypt(algorithm, cryptoKey, data);
  });

  try {
    expect(await tabB.store.unlock('passcode1')).toBe(true);
    expect(disableA).toBeDefined();
    await disableA;
  } finally {
    encryptSpy.mockRestore();
  }

  // Protection must stay off and every row must be readable plaintext (not sealed config over plaintext rows).
  expect(storage.getItem(CONFIG_KEY)).toBeNull();
  expect(store.isPasscodeEnabled()).toBe(false);
  expect([...(await allRows()).students, ...(await allRows()).sessions].every(r => !r.v.startsWith('enc'))).toBe(true);
  await reopen();
  expect(store.isPasscodeEnabled()).toBe(false);
  const results = await dataStore.hydrateLists(keys);
  expect(results.find(r => r.key === S)?.status).not.toBe('skipped-corrupt');
  expect(JSON.parse(store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(['Ava', 'Ben']);
}, 60000);

it("sealIfComplete does not overwrite a concurrent auto-lock or passcode config change made while encrypting the seal", async () => {
  vi.stubGlobal('navigator', { locks: sharedLocks() });
  await store.enablePasscode('passcode1');
  await store.unsealForTests();
  expect(checkForm()).toBe('enc1:');

  const tabB = await otherTab();
  const origEncrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  let changed = false;
  const encryptSpy = vi.spyOn(crypto.subtle, 'encrypt').mockImplementation(async (algorithm, cryptoKey, data) => {
    const ad = (algorithm as AesGcmParams).additionalData;
    const context = ad ? new TextDecoder().decode(ad as BufferSource) : '';
    if (context === 'ascended/check' && !changed) {
      changed = true;
      // Another tab changes auto-lock minutes while sealIfComplete is awaiting encryptBound.
      store.setAutoLockMinutes(30);
    }
    return origEncrypt(algorithm, cryptoKey, data);
  });

  try {
    expect(await tabB.store.unlock('passcode1')).toBe(true);
  } finally {
    encryptSpy.mockRestore();
  }

  expect(changed).toBe(true);
  expect(checkForm()).toBe('enc2:');
  expect(store.getAutoLockMinutes()).toBe(30);
}, 60000);

it("rewriteAll rollback restores a removed key even when a later entry filled the freed quota space", async () => {
  await store.setItemAsync(ABC, JSON.stringify({ antecedents: ['A'.repeat(200)] }));
  await store.enablePasscode('passcode1');
  const originalAbc = storage.getItem(ABC)!;
  expect(originalAbc).toBeTruthy();

  // Queue a removal of ABC and a new large GROUPS entry during the last pass of disablePasscode,
  // then fail localStorage.setItem with QuotaExceededError once total stored size exceeds a tight budget.
  let removeP: Promise<void> | undefined;
  let saveP: Promise<void> | undefined;
  const origSetItem = storage.setItem.bind(storage);
  const origRemoveItem = storage.removeItem.bind(storage);
  const totalBytes = () => {
    let n = 0;
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)!;
      n += (storage.getItem(k) ?? '').length;
    }
    return n;
  };
  let abcRestoredToOriginal = false;
  let quotaCap = Infinity;
  storage.setItem = (k: string, v: string) => {
    const prevLen = (storage.getItem(k) ?? '').length;
    if (totalBytes() - prevLen + v.length > quotaCap) {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    }
    origSetItem(k, v);
    if (k === ABC && v === originalAbc) abcRestoredToOriginal = true;
  };
  storage.removeItem = (k: string) => origRemoveItem(k);

  idb.setAfterNextMemoryRead('sessions', async () => {
    idb.setAfterNextMemoryRead('sessions', async () => {
      removeP = store.removeItemAsync(ABC);
      removeP.catch(() => {});
      saveP = store.setItemAsync(GROUPS, JSON.stringify([{ id: 'g1', name: 'B'.repeat(originalAbc.length - 40), studentIds: [] }]));
      saveP.catch(() => {});
      // Cap just above current totalBytes so ABC + GROUPS cannot coexist simultaneously:
      // forward-order rollback would fail restoring ABC while GROUPS is still present.
      quotaCap = totalBytes() + 10;
      storage.removeItem = (k: string) => {
        if (k === CONFIG_KEY) throw new DOMException('Quota exceeded', 'QuotaExceededError');
        origRemoveItem(k);
      };
    });
  });

  await expect(store.disablePasscode('passcode1')).rejects.toThrow();
  storage.setItem = origSetItem;
  storage.removeItem = origRemoveItem;
  // rewriteAll's rollback must have restored ABC intact (two-pass rollback frees GROUPS before restoring ABC).
  expect(abcRestoredToOriginal).toBe(true);
  expect(storage.getItem(GROUPS)).toBeNull();
}, 60000);
