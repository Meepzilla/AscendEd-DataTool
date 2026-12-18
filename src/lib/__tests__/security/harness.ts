import { vi } from 'vitest';
import { memoryStorage } from '../helpers';
import type { IdRecord, ListStoreName } from '../../indexed-db-store';
import { legacyStorageName } from '../../storage-names';

// Shared set-up for the security (attack) tests: an in-memory localStorage and IndexedDB, fresh copies of the modules
// ("a reload"), a second tab over the same storage, and the scheme's crypto done independently with raw WebCrypto, so
// a test can play an attacker who reads or writes storage directly (dev tools on the device, a copied browser profile).

export const S = 'tallymetrics_students_v2_u';
export const T = 'tallymetrics_goal_templates_v2_u';
export const X = 'tallymetrics_sessions_v2_u';
export const D = 'tallymetrics_data_entry_draft_v1_u';
export const G = 'tallymetrics_student_groups_v1_u';
export const A = 'tallymetrics_abc_lists';
export const C = 'tallymetrics_comm_functions';
export const CT = 'tallymetrics_custom_goal_types_v1_u';
export const CONFIG_KEY = 'tallymetrics_passcode_v1';
export const MIGRATION_FLAG_KEY = 'tallymetrics_idb_migrated_v1';
export const LIST_KEYS = { students: S, templates: T, sessions: X };
export const STORES: ListStoreName[] = ['students', 'goalTemplates', 'sessions'];

export type MemoryStorage = ReturnType<typeof memoryStorage>;
export type Rows = Partial<Record<ListStoreName, IdRecord[]>>;

export interface StoredConfig {
  v: number;
  salt: string;
  iterations: number;
  check: string;
  wrappedDek: string;
  autoLockMinutes?: number;
  recoverySalt?: string;
  recoveryIterations?: number;
  wrappedDekRecovery?: string;
}

/** One "device": its storage and the modules currently loaded over it. */
export interface Device {
  storage: MemoryStorage;
  idb: typeof import('../../indexed-db-store');
  store: typeof import('../../secure-store');
  dataStore: typeof import('../../data-store');
}

/** A new device with empty storage and freshly loaded modules. */
export async function newDevice(): Promise<Device> {
  const storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  // The node global stands in for window; the app's change events only need to be accepted.
  vi.stubGlobal('window', Object.assign(globalThis, { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} }));
  const device = { storage } as Device;
  await load(device);
  return device;
}

/** Points the globals back at this device's storage (after another device was created). */
export function useDevice(device: Device) {
  vi.stubGlobal('localStorage', device.storage);
}

/** Loads fresh modules over the device's localStorage, with the IndexedDB holding `rows` (empty when not given). */
export async function load(device: Device, rows?: Rows) {
  vi.doUnmock('../../indexed-db-store');
  vi.resetModules();
  device.idb = await import('../../indexed-db-store');
  device.idb.useMemoryIndexedDb();
  device.idb.resetMemoryIndexedDb();
  if (rows) for (const [name, list] of Object.entries(rows)) await device.idb.putRecords(name as ListStoreName, list);
  device.store = await import('../../secure-store');
  device.store.setPersistRetryDelaysForTests([0, 0]);
  device.dataStore = await import('../../data-store');
}

/** Every IndexedDB row, by store. */
export async function allRows(device: Device): Promise<Record<ListStoreName, IdRecord[]>> {
  return {
    students: await device.idb.getAllRecords('students'),
    goalTemplates: await device.idb.getAllRecords('goalTemplates'),
    sessions: await device.idb.getAllRecords('sessions'),
  };
}

/** The app opened again later (a reload): the modules load again over the same localStorage and rows. */
export async function reload(device: Device, rows?: Rows) {
  const current = rows ?? await allRows(device);
  await load(device, current);
}

/** Another tab: its own copy of the modules, over the same IndexedDB and localStorage. */
export async function otherTab(device: Device) {
  const shared = device.idb;
  vi.resetModules();
  vi.doMock('../../indexed-db-store', () => shared);
  const tabStore = await import('../../secure-store');
  tabStore.setPersistRetryDelaysForTests([0, 0]);
  return { store: tabStore, dataStore: await import('../../data-store') };
}

/** Everything at rest on the device: each localStorage entry and each IndexedDB row value, as stored. */
export async function everythingAtRest(device: Device): Promise<{ where: string; value: string }[]> {
  const out: { where: string; value: string }[] = [];
  for (const [k, v] of device.storage.store) out.push({ where: `localStorage:${k}`, value: `${k}=${v}` });
  const rows = await allRows(device);
  for (const [store, list] of Object.entries(rows)) {
    for (const row of list) out.push({ where: `idb:${store}/${row.k}`, value: `${row.k}=${row.v}` });
  }
  return out;
}

export function readConfig(device: Device): StoredConfig {
  return JSON.parse(device.storage.getItem(CONFIG_KEY)!) as StoredConfig;
}

export function writeConfig(device: Device, config: StoredConfig) {
  device.storage.setItem(CONFIG_KEY, JSON.stringify(config));
}

/** A snapshot of all storage, to show an attack changed nothing. */
export async function snapshot(device: Device) {
  return { local: new Map(device.storage.store), rows: await allRows(device) };
}

// ---- The scheme, done independently (as an attacker with the documented format would) ----

const enc = new TextEncoder();
export const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
export const unb64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
export const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

export async function deriveKek(secret: string, saltB64: string, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(saltB64), iterations, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'],
  );
}

/** The data key as raw bytes, unwrapped from the stored settings with a known passcode-derived key. */
export async function unwrapRawDek(wrapped: string, kek: CryptoKey): Promise<Uint8Array> {
  const all = unb64(wrapped.slice('enc1:'.length));
  const dek = await crypto.subtle.unwrapKey(
    'raw', all.subarray(12), kek, { name: 'AES-GCM', iv: all.subarray(0, 12) },
    { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'],
  );
  return new Uint8Array(await crypto.subtle.exportKey('raw', dek));
}

export async function importDek(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function pack(prefix: string, iv: Uint8Array, data: Uint8Array) {
  const all = new Uint8Array(iv.length + data.length);
  all.set(iv);
  all.set(data, iv.length);
  return prefix + b64(all);
}

export async function encryptBoundRaw(k: CryptoKey, text: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, k, enc.encode(text)));
  return pack('enc2:', iv, data);
}

export async function encryptEnc1Raw(k: CryptoKey, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(text)));
  return pack('enc1:', iv, data);
}

export async function decryptBoundRaw(k: CryptoKey, stored: string, context: string): Promise<string> {
  const all = unb64(stored.slice('enc2:'.length));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: enc.encode(context) }, k, all.subarray(12));
  return new TextDecoder().decode(plain);
}

/** Flips one bit of the ciphertext (past the IV) of an `enc1:`/`enc2:` value. */
export function flipBit(stored: string, byteFromEnd = 20): string {
  const prefix = stored.slice(0, 5);
  const all = unb64(stored.slice(5));
  all[all.length - byteFromEnd] ^= 0x01;
  return prefix + b64(all);
}

export const rowContext = (store: string, id: string) => `ascended/row/${store}/${id}`;
/** The encryption binds a value to its key under the names used before 5.9.4 (storage-names.ts legacyStorageName). */
export const valueContext = (key: string) => `ascended/value/${legacyStorageName(key)}`;

/** Web Locks shared by every "tab" (the real ones are shared by every tab of the site): one holder at a time, in order. */
export function sharedLocks() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request(name: string, callback: () => Promise<unknown>) {
      const run = (tails.get(name) ?? Promise.resolve()).then(() => callback());
      tails.set(name, run.catch(() => {}));
      return run;
    },
  };
}

export const PASSCODE = 'correct horse 42';

/** Distinctive student data, none of which can occur by chance in base64 (each has a character base64 never uses). */
export const SECRETS = {
  studentName: 'Zelda Quixote-Marlowe',
  studentNote: 'Has a peanut allergy; dad is not allowed at pickup',
  iepDate: '2031-04-17',
  goalText: 'Will produce /r/ in 8 of 10 trials',
  sessionNote: 'Cried during the session; talked about home',
  draftNote: 'Unsaved note: bruises on left arm',
  groupName: 'Room 12 – pull-out group',
  abcText: 'Hits peers when asked to wait',
  commText: 'Requests a break with AAC',
  customType: 'Fluency (stuttering) rate',
};

/**
 * A device with student data in every kind of protected storage, then passcode protection turned on (with a recovery
 * key, returned), the app reloaded and unlocked, and a further save made, as in everyday use.
 */
export async function protectedDevice(options: { recovery?: boolean } = {}): Promise<{ device: Device; recoveryKey?: string }> {
  const device = await newDevice();
  const { storage } = device;
  storage.setItem(G, JSON.stringify([{ id: 'g1', name: SECRETS.groupName, studentIds: ['s1'] }]));
  storage.setItem(A, JSON.stringify({ antecedents: [SECRETS.abcText], behaviors: [], consequences: [] }));
  storage.setItem(C, JSON.stringify([{ id: 'c1', label: SECRETS.commText }]));
  storage.setItem(CT, JSON.stringify([{ id: 'ct1', name: SECRETS.customType }]));
  storage.setItem(D, JSON.stringify({ students: { s1: { notes: SECRETS.draftNote } }, selectedStudentIds: ['s1'], isStudentAccessLocked: true }));
  storage.setItem('tallymetrics_report_student', 's1');
  storage.setItem('tallymetrics_open_student', 's1');
  await device.dataStore.hydrateLists(LIST_KEYS);
  await device.store.setItemAsync(S, JSON.stringify([
    { id: 's1', name: SECRETS.studentName, notes: SECRETS.studentNote, iepDate: SECRETS.iepDate },
    { id: 's2', name: 'Ben Second', notes: '' },
  ]));
  await device.store.setItemAsync(T, JSON.stringify([{ id: 't1', name: SECRETS.goalText }]));
  await device.store.setItemAsync(X, JSON.stringify([{ sessionId: 'x1', studentId: 's1', notes: SECRETS.sessionNote }]));
  const recoveryKey = options.recovery === false ? undefined : device.store.generateRecoveryKey();
  await device.store.enablePasscode(PASSCODE, 15, recoveryKey);
  await reloadUnlocked(device);
  // A save after unlocking (a new session), so data written later is covered too.
  await device.store.setItemAsync(X, JSON.stringify([
    { sessionId: 'x2', studentId: 's1', notes: `${SECRETS.sessionNote} (again)` },
    { sessionId: 'x1', studentId: 's1', notes: SECRETS.sessionNote },
  ]));
  await device.store.flushWrites();
  return { device, recoveryKey };
}

/** Reloads the app over the same storage, unlocks it with PASSCODE and loads the lists, as the app does. */
export async function reloadUnlocked(device: Device, rows?: Rows) {
  await reload(device, rows);
  if (!(await device.store.unlock(PASSCODE))) throw new Error('unlock failed');
  return device.dataStore.hydrateLists(LIST_KEYS);
}
