import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers';

// With passcode protection on, each stored value is encrypted together with its place in storage (AES-GCM additional
// data), so a value moved or copied to another row or key doesn't open there. Once nothing is left in the earlier
// forms the device is sealed, and plain text in student-data storage is refused instead of accepted as genuine.
// "Reloads" load the modules again over the same stored rows, as in storage-review-fixes.test.ts.
const S = 'tallymetrics_students_v2_u';
const T = 'tallymetrics_goal_templates_v2_u';
const X = 'tallymetrics_sessions_v2_u';
const G = 'tallymetrics_student_groups_v1_u';
const A = 'tallymetrics_abc_lists';
const CONFIG_KEY = 'tallymetrics_passcode_v1';
const MIGRATION_FLAG_KEY = 'tallymetrics_idb_migrated_v1';
const keys = { students: S, templates: T, sessions: X };
const ITERATIONS = 600_000;

let storage: ReturnType<typeof memoryStorage>;
let idb: typeof import('../indexed-db-store');
let store: typeof import('../secure-store');
let dataStore: typeof import('../data-store');

async function load(rows?: Record<string, import('../indexed-db-store').IdRecord[]>) {
  vi.resetModules();
  idb = await import('../indexed-db-store');
  idb.useMemoryIndexedDb();
  idb.resetMemoryIndexedDb();
  if (rows) for (const [name, list] of Object.entries(rows)) await idb.putRecords(name as never, list);
  store = await import('../secure-store');
  store.setPersistRetryDelaysForTests([0, 0]);
  dataStore = await import('../data-store');
}

async function allRows() {
  return { students: await idb.getAllRecords('students'), sessions: await idb.getAllRecords('sessions') };
}

/** Opened again later and unlocked, with the lists loaded: what the app would show. */
async function reopen(rows: Record<string, import('../indexed-db-store').IdRecord[]>) {
  await load(rows);
  storage.setItem(MIGRATION_FLAG_KEY, JSON.stringify({ [S]: true, [X]: true }));
  expect(await store.unlock('passcode1')).toBe(true);
  await dataStore.hydrateLists(keys);
}

const isSealedConfig = () => (JSON.parse(storage.getItem(CONFIG_KEY)!).check as string).startsWith('enc2:');

beforeEach(async () => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', globalThis);
  await load();
});

describe('a sealed device', () => {
  beforeEach(async () => {
    storage.setItem(S, JSON.stringify([{ id: 's1', name: 'Ava' }, { id: 's2', name: 'Ben' }]));
    storage.setItem(X, JSON.stringify([{ sessionId: 'x1', studentId: 's1' }]));
    storage.setItem(G, JSON.stringify([{ id: 'g1', name: 'Group' }]));
    storage.setItem(A, JSON.stringify({ antecedents: ['a'] }));
    await dataStore.hydrateLists(keys);
    await store.enablePasscode('passcode1');
  });

  it('is sealed as soon as protection is on, and every value is bound to its place', async () => {
    expect(isSealedConfig()).toBe(true);
    const rows = await allRows();
    expect([...rows.students, ...rows.sessions].every(r => r.v.startsWith('enc2:'))).toBe(true);
    expect(storage.getItem(G)!.startsWith('enc2:')).toBe(true);
    await reopen(rows);
    expect(JSON.parse(store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(['Ava', 'Ben']);
    expect(store.getItem(G)).toContain('Group');
    expect(store.isUndecryptable(S)).toBe(false);
  }, 30000);

  it('refuses a row swapped with another row of the same list, and leaves both as stored', async () => {
    const rows = await allRows();
    const [ava, ben] = rows.students;
    const swapped = [{ ...ava, v: ben.v }, { ...ben, v: ava.v }];
    await reopen({ ...rows, students: swapped });
    expect(store.isUndecryptable(S)).toBe(true);
    expect((await idb.getAllRecords('students')).map(r => r.v)).toEqual([ben.v, ava.v]);
  }, 30000);

  it('refuses a row copied from another list', async () => {
    const rows = await allRows();
    const copied = [{ ...rows.students[0], k: 'x1' }];
    await reopen({ ...rows, sessions: copied });
    expect(store.isUndecryptable(X)).toBe(true);
    expect(store.isUndecryptable(S)).toBe(false);
  }, 30000);

  it('refuses plain text put in place of a row, never encrypting it as genuine', async () => {
    const rows = await allRows();
    const forged = '{"sessionId":"x1","studentId":"s1","forged":true}';
    await reopen({ ...rows, sessions: [{ ...rows.sessions[0], v: forged }] });
    expect(store.isUndecryptable(X)).toBe(true);
    expect((await idb.getAllRecords('sessions'))[0].v).toBe(forged);
    expect(store.getItem(X) ?? '').not.toContain('forged');
  }, 30000);

  it('refuses a stored value copied from another key, or replaced with plain text', async () => {
    storage.setItem(G, storage.getItem(A)!);
    await reopen(await allRows());
    expect(store.isUndecryptable(G)).toBe(true);
    expect(store.isUndecryptable(A)).toBe(false);

    storage.setItem(A, JSON.stringify({ antecedents: ['forged'] }));
    await reopen(await allRows());
    expect(store.isUndecryptable(A)).toBe(true);
    expect(storage.getItem(A)).toContain('forged'); // left as stored
  }, 30000);

  it('a save check catches a row value made for another record', async () => {
    await reopen(await allRows());
    const list = JSON.parse(store.getItem(S)!);
    expect(await store.verifyStoredList(S, list)).toBe(true);
    const forOther = await store.encryptStoredValue(S, JSON.stringify(list[1]), 's2');
    await idb.putRecords('students', [{ k: 's1', v: forOther, o: (await idb.getAllRecords('students'))[0].o }]);
    expect(await store.verifyStoredList(S, list)).toBe(false);
  }, 30000);

  it('the seal itself cannot be removed: a check value in the earlier form does not unlock', async () => {
    const config = JSON.parse(storage.getItem(CONFIG_KEY)!);
    storage.setItem(CONFIG_KEY, JSON.stringify({ ...config, check: 'enc1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }));
    await load(await allRows());
    expect(await store.unlock('passcode1')).toBe(false);
  }, 30000);
});

describe('an install set up by an earlier version (values without their place in storage)', () => {
  const enc = new TextEncoder();
  const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  let dek: CryptoKey;

  async function earlierForm(k: CryptoKey, text: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(text)));
    const out = new Uint8Array(12 + data.length);
    out.set(iv);
    out.set(data, 12);
    return `enc1:${b64(out)}`;
  }

  // Built with raw WebCrypto, as the earlier version stored it: a data key wrapped under the passcode key, the
  // check value and every value encrypted with no additional data.
  beforeEach(async () => {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const material = await crypto.subtle.importKey('raw', enc.encode('passcode1'), 'PBKDF2', false, ['deriveKey']);
    const kek = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['wrapKey']);
    dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv }));
    const all = new Uint8Array(12 + wrapped.length);
    all.set(iv);
    all.set(wrapped, 12);
    storage.setItem(CONFIG_KEY, JSON.stringify({
      v: 2, salt: b64(salt), iterations: ITERATIONS, check: await earlierForm(dek, store.CHECK_TEXT), wrappedDek: `enc1:${b64(all)}`,
    }));
    storage.setItem(G, await earlierForm(dek, JSON.stringify([{ id: 'g1', name: 'Group' }])));
  });

  it('opens, is re-encrypted bound to its place, and is then sealed', async () => {
    const students = [
      { k: 's1', v: await earlierForm(dek, '{"id":"s1","name":"Ava"}'), o: 0 },
      { k: 's2', v: '{"id":"s2","name":"Ben"}', o: 1 }, // left plain text by an earlier bug
    ];
    await reopen({ students });
    expect(JSON.parse(store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(['Ava', 'Ben']);
    expect(store.getItem(G)).toContain('Group');
    expect((await idb.getAllRecords('students')).every(r => r.v.startsWith('enc2:'))).toBe(true);
    expect(storage.getItem(G)!.startsWith('enc2:')).toBe(true);
    expect(isSealedConfig()).toBe(true);
    // Sealed from now on: plain text put back is refused.
    await reopen({ students: [{ k: 's1', v: '{"id":"s1","name":"Forged"}', o: 0 }] });
    expect(store.isUndecryptable(S)).toBe(true);
  }, 60000);

  it('is not sealed while a value in the earlier form can\'t be opened, so nothing readable before is refused', async () => {
    const students = [
      { k: 's1', v: await earlierForm(dek, '{"id":"s1","name":"Ava"}'), o: 0 },
      { k: 's2', v: '{"id":"s2","name":"Ben"}', o: 1 },
    ];
    await reopen({ students, sessions: [{ k: 'x1', v: 'enc1:damaged', o: 0 }] });
    expect(isSealedConfig()).toBe(false);
    expect(store.isUndecryptable(X)).toBe(true);
    expect(store.isUndecryptable(S)).toBe(false);
    expect((await idb.getAllRecords('students')).every(r => r.v.startsWith('enc2:'))).toBe(true);
  }, 60000);

  it('once sealed, still opens a row a tab on the earlier version saved under the data key, and upgrades it', async () => {
    await reopen({ students: [{ k: 's1', v: await earlierForm(dek, '{"id":"s1","name":"Ava"}'), o: 0 }] });
    expect(isSealedConfig()).toBe(true);
    // A tab still running the earlier version saves a record the way it always did.
    const rows = await allRows();
    await reopen({ ...rows, students: [rows.students[0], { k: 's2', v: await earlierForm(dek, '{"id":"s2","name":"Ben"}'), o: rows.students[0].o + 1 }] });
    expect(store.isUndecryptable(S)).toBe(false);
    expect(JSON.parse(store.getItem(S)!).map((s: { name: string }) => s.name)).toEqual(['Ava', 'Ben']);
    expect((await idb.getAllRecords('students')).every(r => r.v.startsWith('enc2:'))).toBe(true);
  }, 60000);
});
