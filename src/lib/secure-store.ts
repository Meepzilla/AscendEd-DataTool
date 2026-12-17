// Passcode protection: student data (students, sessions and unsaved Data Entry work) is stored encrypted on the
// device, readable only after the passcode is entered.
//
// - The passcode is never stored. A key is derived from it (PBKDF2-SHA-256, 600,000 rounds, random salt),
//   and that key wraps a random data key (AES-256-GCM) that encrypts the data. Only the salt, the wrapped
//   data key, and a small encrypted check value are kept, to tell a right passcode from a wrong one.
//   Changing the passcode re-wraps the data key instead of re-encrypting the data. A recovery key,
//   shown once at setup, wraps the same data key a second time, so it can unlock the data when the
//   passcode is forgotten. Neither the passcode nor the recovery key is stored anywhere on the device.
// - After unlocking, the decrypted data is held in memory for the app (which reads and writes storage
//   synchronously); each write is encrypted and stored, in order. Locking reloads the page,
//   which clears the memory and the key.
// - Without protection, everything works as before (plain storage).
//
// Durability: a write is not reported as saved until it has landed. setItemAsync resolves only after the
// value is in durable storage and read back, and flushWrites throws when a background write failed, so
// callers can roll back instead of showing success for data that never reached disk. A background write
// that fails transiently is retried (up to PERSIST_MAX_ATTEMPTS); a quota failure is not retried, since
// waiting cannot free space. The synchronous
// setItem is kept for fire-and-forget writes (the Data Entry draft) only; committed data uses setItemAsync.
//
// Storage backend: the three main lists (students, goal templates, sessions) live as per-record rows in
// IndexedDB (see indexed-db-store.ts), one row per record, each record encrypted the same way as before
// when protection is on. Student groups and custom ABC lists are single localStorage values, encrypted
// the same way. Other keys, and lists that have not migrated yet (a corrupt localStorage blob is never
// migrated), stay in localStorage. The in-memory cache is still the synchronous read path: it is filled
// from IndexedDB by hydrateLists (data-store.ts) when the app loads, before anything reads a list.
//
// A forgotten passcode can be recovered with the recovery key (see unlockWithRecoveryKey). Without
// either, the data can only be erased and restored from a backup.
//
// Integrity: each value is encrypted (`enc2:`) with its place in storage as AES-GCM additional data: the
// localStorage key, or the IndexedDB store and record id. A value moved to another key or row, or copied
// from one, no longer opens there, and is treated as damaged. Values written by earlier versions (`enc1:`,
// no additional data) and plain text left from before protection was on are re-encrypted at unlock. Once
// nothing in the older forms is left, the device is "sealed": the passcode check value itself is stored in
// the new form (so it can't be put back without the data key), and from then on plain text in student-data
// storage is refused as damaged instead of being accepted as genuine. `enc1:` values are then accepted only under
// the data key (not the old passcode key): a tab still running an earlier version may write them until it reloads,
// and without the data key nobody else can make one. They are rewritten bound on the next save or unlock.

import { getLockoutRemainingMs, isLockedOut, recordAttempt } from './attempt-lockout';
import * as idb from './indexed-db-store';
import { activateWaitingUpdateBeforeReload } from './service-worker-update';
import { isQuotaError } from './storage-failure';

const CONFIG_KEY = 'ascended_passcode_v1';
const ITERATIONS = 600_000;
/**
 * The most PBKDF2 iterations opening a password-protected backup may run. The app writes ITERATIONS
 * today; the ceiling is a clear multiple of that with headroom for future increases. A backup naming
 * more is treated as damaged rather than derived, because the count comes from the file and derivation
 * runs it as stated, so a crafted count in the hundreds of millions would hang the tab.
 */
export const MAX_BACKUP_ITERATIONS = 5_000_000;
/** The most PBKDF2 iterations a stored passcode or recovery setting may name: the same ceiling as a backup's. */
export const MAX_KDF_ITERATIONS = MAX_BACKUP_ITERATIONS;

/** The passcode settings stored on this device can't be used (damaged, or changed by hand). */
export class DamagedPasscodeSettingsError extends Error {
  constructor() {
    super('The passcode settings on this device are damaged, so the data can\'t be unlocked with the passcode. Use "Forgot passcode?" to unlock with the recovery key, or to start over and restore a backup.');
    this.name = 'DamagedPasscodeSettingsError';
  }
}
/** Values (and wrapped keys) written by earlier versions, and password-protected backups: AES-GCM, no additional data. */
const PREFIX = 'enc1:';
/** Values bound to their place in storage: AES-GCM with the storage key or row as additional data. */
const BOUND_PREFIX = 'enc2:';
/** Additional data for the passcode check value once the device is sealed (see the header). */
const CHECK_CONTEXT = 'ascended/check';
/** Known plaintext encrypted under the data key, to tell a right passcode or recovery key from a wrong one. Not a secret. */
export const CHECK_TEXT = 'ascended-passcode-check';
const SPACE_CHECK_KEY = '__ascended_space_check';
/** LocalStorage flag: an IndexedDB scan found no rows still encrypted under the old passcode key. */
const DEK_IDB_FLAG_KEY = 'ascended_dek_idb_migrated_v1';
/** localStorage key holding { [storageKey]: true } for lists already moved to IndexedDB. */
const MIGRATION_FLAG_KEY = 'ascended_idb_migrated_v1';
/** localStorage key set by eraseProtectedData so a reload ignores IndexedDB rows even if it lands first. */
const ERASED_KEY = 'ascended_idb_erased_v1';
export const MIN_PASSCODE_LENGTH = 6;

export const PASSCODE_CONFIG_KEY = CONFIG_KEY;
export const PASSCODE_ERASED_KEY = ERASED_KEY;

/**
 * Keys holding student data, encrypted when passcode protection is on. The goal templates list is
 * included whole, built-ins and all: custom templates share the list with the 903 seeded built-ins,
 * so splitting it per record would need a second store, and a renamed built-in can carry the user's
 * own wording. The built-ins themselves are public content shipped in the app, so encrypting them
 * buys uniformity rather than secrecy — the point is that no custom template can leak through a
 * plaintext list. Student groups (student IDs), custom ABC lists (behavior wording), communication
 * functions, and custom goal types are in too. Display settings stay as they are.
 */
const SENSITIVE = /^ascended_(students_v2|sessions_v2|data_entry_draft_v1|goal_templates_v2|student_groups_v1|abc_lists|comm_functions|custom_goal_types_v1)(_|$)/;
export const isSensitiveKey = (key: string) => SENSITIVE.test(key);

/**
 * Small device preferences that name a student or goal by id (Reports' remembered student and per-student goal,
 * the interval setup last used for each goal, the student whose profile is open). They are not encrypted; instead, while passcode protection is on
 * they are kept in memory for the visit only (src/lib/student-linked-prefs.ts) and never written to plain
 * storage, and any stored copy is removed when protection is turned on.
 */
export const STUDENT_LINKED_PREF_KEYS = ['ascended_report_student', 'ascended_report_goals', 'ascended_interval_setups', 'ascended_open_student'] as const;

/** Removes stored copies of the student-linked preferences (see STUDENT_LINKED_PREF_KEYS). */
export function removeStoredStudentLinkedPrefs() {
  for (const storageKey of STUDENT_LINKED_PREF_KEYS) {
    try { localStorage.removeItem(storageKey); } catch { /* storage unavailable: nothing to remove */ }
  }
}

/** The three main lists, whatever their backend: base key, IndexedDB store, id field. */
const LIST_KEYS = [
  { base: 'ascended_students_v2', store: idb.LIST_STORES.students, idField: 'id' },
  { base: 'ascended_goal_templates_v2', store: idb.LIST_STORES.goalTemplates, idField: 'id' },
  { base: 'ascended_sessions_v2', store: idb.LIST_STORES.sessions, idField: 'sessionId' },
] as const;

export const isListKey = (key: string) => LIST_KEYS.some(({ base }) => key.startsWith(`${base}_`));

function listKeyInfo(key: string) {
  return LIST_KEYS.find(({ base }) => key.startsWith(`${base}_`)) ?? null;
}

export function listStoreName(key: string): idb.ListStoreName | null {
  return listKeyInfo(key)?.store ?? null;
}

/** Which backend each list key writes to (decided once, then kept). */
const listBackends = new Map<string, 'idb' | 'localstorage'>();
/** List keys whose cache has been filled from durable storage by hydrateLists. */
const hydratedLists = new Set<string>();
/** Last persisted size in bytes per list key (for the storage-size estimate). */
const persistedBytes = new Map<string, number>();

function migrationFlags(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(MIGRATION_FLAG_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** Stores the flag and reads it back: false when it didn't stick (localStorage full or unavailable). */
function setMigrationFlag(key: string, migrated: boolean): boolean {
  try {
    const flags = migrationFlags();
    if (migrated) flags[key] = true;
    else delete flags[key];
    localStorage.setItem(MIGRATION_FLAG_KEY, JSON.stringify(flags));
  } catch {
    // Checked below: the stored flag may already say this.
  }
  return !!migrationFlags()[key] === migrated;
}

/**
 * Which backend a list key writes to. A flagged list is in IndexedDB; anything else is still in
 * localStorage until hydrateLists migrates it. Without IndexedDB at all, everything stays local.
 */
export function getListBackend(key: string): 'idb' | 'localstorage' {
  const known = listBackends.get(key);
  if (known) return known;
  let backend: 'idb' | 'localstorage' = 'localstorage';
  if (typeof window !== 'undefined' && idb.isIndexedDbSupported() && migrationFlags()[key]) backend = 'idb';
  listBackends.set(key, backend);
  return backend;
}

/**
 * Sets the backend a list key writes to. With `persist` (the default) the choice is also stored for the next
 * launch; returns false when that didn't stick, so the caller can keep the list where the next launch will
 * look for it. Without `persist` only this session uses it (while a migration is being verified).
 */
export function setListBackend(key: string, backend: 'idb' | 'localstorage', persist = true): boolean {
  listBackends.set(key, backend);
  return persist ? setMigrationFlag(key, backend === 'idb') : true;
}

export function isListHydrated(key: string) {
  return hydratedLists.has(key);
}

export function markListHydrated(key: string) {
  hydratedLists.add(key);
}

/** Whether eraseProtectedData has run since the last load (see hydrateLists). */
export function isEraseMarkerSet(): boolean {
  try {
    return localStorage.getItem(ERASED_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearEraseMarker() {
  try {
    localStorage.removeItem(ERASED_KEY);
  } catch {
    /* nothing stored */
  }
}

/** The cache value for a list key, for hydrateLists to fill after reading durable storage. */
export function setCachedValue(key: string, value: string | null) {
  cache.set(key, value);
}

export function getCachedValue(key: string): string | null | undefined {
  return cache.get(key);
}

/** Marks a list unreadable (a record in it could not be decrypted): it is never written over. */
export function markListUndecryptable(key: string) {
  undecryptable.add(key);
  cache.set(key, '\u0000damaged');
}

/** Lists whose storage could not be read this time (not damaged: reopening the app reads them again). */
const readFailed = new Set<string>();

/**
 * Marks a list that could not be read from storage this time (IndexedDB failed, even after retrying). It is
 * protected like a damaged list (never written over) until the app is opened again, but it is not damaged:
 * the user is told to reopen the app, not to restore a backup (a restore would replace the intact data).
 */
export function markListReadFailed(key: string) {
  markListUndecryptable(key);
  readFailed.add(key);
}

export function isListReadFailed(key: string) {
  return readFailed.has(key);
}

// How many records each IndexedDB list held when it was last saved or read, so code that can't wait for
// IndexedDB (the first-run check, before the app loads) can tell whether a student or session was stored.
const LIST_COUNTS_KEY = 'ascended_idb_counts_v1';

function readListCounts(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(LIST_COUNTS_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, number> : {};
  } catch {
    return {};
  }
}

/** Records how many records a list holds in IndexedDB (a hint for idbMayHoldStudentData). */
export function recordListCount(storageKey: string, count: number) {
  const info = listKeyInfo(storageKey);
  if (!info) return;
  try {
    const counts = readListCounts();
    if (counts[info.store] === count) return;
    counts[info.store] = count;
    localStorage.setItem(LIST_COUNTS_KEY, JSON.stringify(counts));
  } catch {
    // A hint only.
  }
}

/**
 * Whether students or sessions may be stored in IndexedDB, without opening it (synchronous). Uses the record
 * counts; a list moved to IndexedDB before the counts were kept is assumed to hold data.
 */
export function idbMayHoldStudentData(): boolean {
  const counts = readListCounts();
  const flags = migrationFlags();
  for (const info of LIST_KEYS) {
    if (info.store === idb.LIST_STORES.goalTemplates) continue; // seeded on first load: says nothing
    const count = counts[info.store];
    if (count !== undefined) {
      if (count > 0) return true;
      continue;
    }
    if (Object.entries(flags).some(([k, migrated]) => migrated && k.startsWith(`${info.base}_`))) return true;
  }
  return false;
}

/**
 * Forgets that a stored value couldn't be read, so it may be replaced. Only a restore may do this:
 * it is how damaged data is recovered, and ordinary saves must never overwrite damaged data.
 */
export function clearUndecryptable(storageKey: string) {
  undecryptable.delete(storageKey);
  readFailed.delete(storageKey);
  releaseOrphaned(storageKey);
}

/**
 * Re-reads one localStorage-backed sensitive key from durable storage into the cache, so a change
 * made in another tab (which the cache would otherwise not see) shows up. Returns whether the cached
 * value changed. Only for single-value localStorage keys (student groups, ABC lists, the draft):
 * the three main lists refresh through hydrateLists instead. A damaged value stays marked and is
 * never refreshed over.
 */
export async function refreshFromStorage(storageKey: string): Promise<boolean> {
  if (!isSensitiveKey(storageKey) || !isPasscodeEnabled() || !key) return false;
  if (undecryptable.has(storageKey)) return false;
  let raw: string | null;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {
    return false;
  }
  if (raw === null) {
    if (cache.get(storageKey) === undefined || cache.get(storageKey) === null) return false;
    cache.set(storageKey, null);
    return true;
  }
  if (!isEncryptedValue(raw)) return false;
  let plain: string;
  try {
    plain = await decryptStoredValue(storageKey, raw);
  } catch {
    undecryptable.add(storageKey);
    cache.set(storageKey, '\u0000damaged');
    return false;
  }
  if (cache.get(storageKey) === plain) return false;
  cache.set(storageKey, plain);
  return true;
}

/** Bytes this key last persisted (IndexedDB lists) or holds now (localStorage keys). */
export function getCurrentKeyBytes(key: string): number {
  if (isListKey(key) && getListBackend(key) === 'idb') return persistedBytes.get(key) ?? 0;
  try {
    return localStorage.getItem(key)?.length ?? 0;
  } catch {
    return 0;
  }
}

/** Bytes held in IndexedDB list rows (for the storage-size fallback estimate). */
export function getPersistedListBytes(): number {
  return [...persistedBytes.values()].reduce((sum, n) => sum + n, 0);
}

/**
 * Passcode config, versioned. v1 (before the wrapped-key scheme) encrypted the data directly
 * under the passcode-derived key, with the check value encrypted under that same key. v2 keeps
 * a random data key that encrypts the data, wrapped once under the passcode-derived key
 * (wrappedDek) and, when a recovery key was set up, once under the recovery-key-derived key
 * (wrappedDekRecovery). The check value is encrypted under the data key in v2.
 */
interface PasscodeConfigV1 { v: 1; salt: string; iterations: number; check: string; autoLockMinutes?: number }
interface PasscodeConfigV2 {
  v: 2; salt: string; iterations: number; check: string; autoLockMinutes?: number;
  /** The data key, AES-GCM-wrapped under the passcode-derived key (IV-prefixed, base64, `enc1:`). */
  wrappedDek: string;
  /** Salt for the recovery-key-derived key, when a recovery key was set up. */
  recoverySalt?: string;
  recoveryIterations?: number;
  /** The data key, AES-GCM-wrapped under the recovery-key-derived key. */
  wrappedDekRecovery?: string;
}
type PasscodeConfig = PasscodeConfigV1 | PasscodeConfigV2;

/** A stored list that could not be read and was left exactly as stored (damaged, quarantined). */
export interface QuarantinedList { key: string; label: string; }

let key: CryptoKey | null = null;
/**
 * The passcode-derived key for this session, kept only in memory. It opens values an
 * interrupted migration left encrypted under it (see decryptStoredValue), and it is cleared
 * on lock, on erase, and when the passcode is reset with a recovery key. It is never stored.
 */
let legacyKey: CryptoKey | null = null;
/** LocalStorage-backed keys still stored under the old passcode key (their re-encryption failed or is pending). */
const legacyKeys = new Set<string>();
/** IndexedDB stores holding rows still stored under the old passcode key. */
const legacyStores = new Set<idb.ListStoreName>();
const cache = new Map<string, string | null>();
/**
 * For each IndexedDB list store, the rows this session last wrote or read and verified: each row's stored value
 * and the record JSON it holds, under the key it was stored with (null when stored as plain text). A save
 * re-encrypts and rewrites only the records that changed: a row is kept as it is only when the store still holds
 * exactly that stored value, under the current key, for exactly that record, so anything that changed the store
 * meanwhile (another tab, an erase, a passcode change) gets a full rewrite.
 */
const knownRows = new Map<idb.ListStoreName, { key: CryptoKey | null; rows: Map<string, { json: string; v: string }> }>();

/** The key a list's rows are written with now: the data key with protection on, or null for plain text. */
const rowKeyFor = (storageKey: string): CryptoKey | null => (isSensitiveKey(storageKey) && isPasscodeEnabled() ? key : null);

/** Remembers rows read or written under the current key (see knownRows). */
function rememberRows(store: idb.ListStoreName, rowKey: CryptoKey | null, rows: Map<string, { json: string; v: string }>) {
  knownRows.set(store, { key: rowKey, rows });
}
const writing = new Map<string, Promise<void>>();
const dirty = new Set<string>();
/**
 * Set while rewriteIdbRows has read rows it will write back: saves wait for it, so a save can't land between that
 * read and that write and be overwritten with the copy read before it (or a deleted record come back).
 */
let rowsRewrite: Promise<void> | null = null;

const ROWS_LOCK = 'ascended-stored-rows';

/**
 * Runs `fn` holding a lock shared by every tab of the app (Web Locks), so one tab's save can't land in the middle
 * of another tab rewriting every row (turning protection on or off): rowsRewrite only holds back saves in the same
 * tab. Saves check that their key is still current inside the lock, so a save that waited for another tab to turn
 * protection off finds the settings gone and refuses rather than encrypting under a key nothing stores. Not
 * reentrant: nothing that runs inside it may take it again. Without Web Locks (older browsers), runs `fn` as is.
 */
function withRowsLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks?.request) return fn();
  return locks.request(ROWS_LOCK, () => fn()) as Promise<T>;
}
/** Stored student-data values that couldn't be decrypted at unlock (damaged); they are left as stored. */
const undecryptable = new Set<string>();
let onWriteError: ((error: unknown, storageKey?: string) => void) | null = null;

/**
 * How many times a background write is attempted before it is reported as failed. A transient
 * failure (an IndexedDB write interrupted, a locked store) can land on a retry; a full quota
 * cannot clear itself by waiting, so quota failures are not retried (see persist).
 */
export const PERSIST_MAX_ATTEMPTS = 3;
export const PERSIST_RETRY_DELAYS_MS = [250, 1000];
let persistRetryDelays = [...PERSIST_RETRY_DELAYS_MS];
/**
 * Test-only: puts the passcode settings back as an earlier version wrote them (the check value in the earlier,
 * unbound form: not sealed), to test upgrading an install that earlier versions set up. Needs the app unlocked.
 */
export async function unsealForTests() {
  await unseal();
}

/**
 * Takes the seal off (see the header): the check value goes back to the earlier, unbound form, so plain text is
 * accepted again. Needs the data key, so only someone who unlocked can do it. Turning protection off does this first:
 * it writes rows as plain text one list at a time, and if it is interrupted part way, the plain-text rows must still
 * open (as protection is still on) so it can simply be tried again. The next unlock seals the device again.
 */
async function unseal() {
  await withRowsLock(async () => {
    const config = readConfig();
    if (!config || config.v !== 2 || !key) throw new Error('Unlock first');
    if (config.check.startsWith(BOUND_PREFIX)) {
      const unbound = await encryptWith(key, CHECK_TEXT);
      const latest = readConfig();
      if (latest && latest.v === 2 && latest.check.startsWith(BOUND_PREFIX)) {
        rewriteAll([], JSON.stringify({ ...latest, check: unbound }));
      }
    }
    sealedThisSession = false;
  });
}

/** The stored check value this session's data key last opened (see assertKeyCurrent). */
let verifiedCheck: string | null = null;

/**
 * Whether this session's data key is still the one the stored passcode settings use. Another tab can turn
 * protection off and on again, which makes a new data key: this tab's key then opens nothing new, and anything it
 * encrypted would be lost (no stored key could open it). True when there is no key or no settings to compare.
 */
export async function keyStillCurrent(): Promise<boolean> {
  const config = readConfig();
  if (!key) return true;
  // Another tab turned protection off: this tab's key no longer belongs to anything stored.
  if (!config) return false;
  if (config.v !== 2 || typeof config.check !== 'string') return true;
  if (config.check === verifiedCheck) return true;
  try {
    if ((await openCheck(key, config.check)) !== CHECK_TEXT) return false;
  } catch {
    return false;
  }
  verifiedCheck = config.check;
  // The check opens with this tab's key but is no longer in the sealed form: the tab turning protection off took the
  // seal off (see unseal), and its interrupted attempt can leave plain-text rows that must still open here. A copy of
  // an older, unsealed check put back by someone else is no stronger than it is for a tab opened afterwards, which
  // reads the seal from the stored check too.
  if (!config.check.startsWith(BOUND_PREFIX)) sealedThisSession = false;
  return true;
}

/** Refuses to encrypt anything under a data key the stored settings no longer use (see keyStillCurrent). */
async function assertKeyCurrent() {
  if (!(await keyStillCurrent())) {
    throw new Error('Passcode protection was changed in another tab, so this tab has to reload before it can save. Reload the page, then save again.');
  }
}

/** Test-only: shorten the wait between persist retries (module reload restores the defaults). */
export function setPersistRetryDelaysForTests(delays: number[]) {
  persistRetryDelays = delays;
}
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const b64Chunked = (bytes: Uint8Array) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};
const unb64 = (text: string) => {
  if (typeof text !== 'string' || text.length === 0) throw new DamagedPasscodeSettingsError();
  try {
    // A plain loop, not Uint8Array.from(atob(text), fn): unlocking decodes every encrypted record, and the
    // per-character callback made that the slowest part of unlocking a full caseload on an iPad.
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    throw new DamagedPasscodeSettingsError();
  }
};

function readConfig(): PasscodeConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as PasscodeConfig;
  } catch {
    return null;
  }
}

function assertValidConfig(config: PasscodeConfig): void {
  if (
    (config.v !== 1 && config.v !== 2) ||
    typeof config.salt !== 'string' ||
    typeof config.check !== 'string' ||
    (config.v === 2 && typeof config.wrappedDek !== 'string')
  ) {
    throw new DamagedPasscodeSettingsError();
  }
}

export function isPasscodeEnabled(): boolean {
  return typeof window !== 'undefined' && !!readConfig();
}
export function isUnlocked(): boolean {
  return !isPasscodeEnabled() || key !== null;
}
/** The auto-lock choices Settings offers (0 = when the app is hidden). */
export const AUTO_LOCK_OPTIONS: readonly number[] = [0, 5, 15, 30, 60];
/**
 * The auto-lock time. The stored value isn't protected (it sits beside the passcode settings), so only a value
 * Settings offers is used: a huge number or text, written there with the browser's tools, would have turned
 * auto-lock off (the idle check never passed). Anything else reads as the default, 15 minutes.
 */
export function getAutoLockMinutes(): number {
  const minutes = readConfig()?.autoLockMinutes;
  return typeof minutes === 'number' && AUTO_LOCK_OPTIONS.includes(minutes) ? minutes : 15;
}
export function setAutoLockMinutes(minutes: number) {
  const config = readConfig();
  if (config) localStorage.setItem(CONFIG_KEY, JSON.stringify({ ...config, autoLockMinutes: minutes }));
}
/** Called when a background write fails (e.g. storage full), so the app can say so. The key is passed so the app knows what failed to save (the Data Entry draft, the student groups, a list). */
export function setWriteErrorHandler(handler: ((error: unknown, storageKey?: string) => void) | null) {
  onWriteError = handler;
}

async function deriveKey(passcode: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  // The count is read from the stored settings. PBKDF2 runs it as given, so a damaged or tampered value in the
  // billions would hang every unlock: it is checked here, where every passcode and recovery key is derived.
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_KDF_ITERATIONS) throw new DamagedPasscodeSettingsError();
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']);
}

async function encryptWith(k: CryptoKey, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(text)));
  const all = new Uint8Array(iv.length + data.length);
  all.set(iv);
  all.set(data, iv.length);
  return PREFIX + b64Chunked(all);
}

async function decryptWith(k: CryptoKey, stored: string): Promise<string> {
  if (!stored.startsWith(PREFIX)) throw new Error('Not encrypted');
  const all = unb64(stored.slice(PREFIX.length));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, k, all.subarray(12));
  return new TextDecoder().decode(plain);
}

/** Encrypts `text` bound to `context` (its place in storage): it opens only with the same context. */
async function encryptBound(k: CryptoKey, text: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(context);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, k, new TextEncoder().encode(text)));
  const all = new Uint8Array(iv.length + data.length);
  all.set(iv);
  all.set(data, iv.length);
  return BOUND_PREFIX + b64Chunked(all);
}

/** Opens a value encryptBound wrote for `context`; throws for any other context, key or a changed value. */
async function decryptBound(k: CryptoKey, stored: string, context: string): Promise<string> {
  if (!stored.startsWith(BOUND_PREFIX)) throw new Error('Not encrypted');
  const all = unb64(stored.slice(BOUND_PREFIX.length));
  const additionalData = new TextEncoder().encode(context);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData }, k, all.subarray(12));
  return new TextDecoder().decode(plain);
}

/** Whether a stored value is encrypted, in either form. */
const isEncryptedValue = (stored: string) => stored.startsWith(PREFIX) || stored.startsWith(BOUND_PREFIX);
/** Additional data for a localStorage value: its key. */
const valueContext = (storageKey: string) => `ascended/value/${storageKey}`;
/** Additional data for an IndexedDB list row: its store and record id. */
const rowContext = (store: string, id: string) => `ascended/row/${store}/${id}`;
/** The context of a stored value: a list row when `rowId` is given, else the localStorage value. */
function contextFor(storageKey: string, rowId?: string): string {
  if (rowId === undefined) return valueContext(storageKey);
  const info = listKeyInfo(storageKey);
  if (!info) throw new Error(`Not a list key: ${storageKey}`);
  return rowContext(info.store, rowId);
}

/** The passcode check value: bound (`enc2:`) once the device is sealed, else as earlier versions wrote it. */
async function openCheck(dek: CryptoKey, check: string): Promise<string> {
  return check.startsWith(BOUND_PREFIX) ? decryptBound(dek, check, CHECK_CONTEXT) : decryptWith(dek, check);
}

/**
 * Whether the device is sealed (see the header): set when this session unlocked a sealed config or sealed it, and
 * read from the stored check value too, so a tab sees a seal another tab made. Only ever turned off by turning
 * protection off or erasing.
 */
let sealedThisSession = false;
function isSealed(): boolean {
  if (sealedThisSession) return true;
  const check = readConfig()?.check;
  return typeof check === 'string' && check.startsWith(BOUND_PREFIX);
}

/** A value in a form a sealed device refuses: plain text, or encrypted without its place in storage. */
const isUnboundValue = (stored: string) => !stored.startsWith(BOUND_PREFIX);

/**
 * Encrypts one stored string with the current key, exactly as the whole-blob path did: sensitive keys
 * (students, sessions, goal templates, student groups, ABC lists, the Data Entry draft) are encrypted
 * when protection is on, everything else is stored as it is.
 */
export async function encryptStoredValue(storageKey: string, text: string, rowId?: string): Promise<string> {
  if (isSensitiveKey(storageKey) && isPasscodeEnabled()) {
    if (!key) throw new Error('Locked');
    return encryptBound(key, text, contextFor(storageKey, rowId));
  }
  return text;
}

/**
 * Decrypts one stored string: a localStorage value, or with `rowId` an IndexedDB list row. Throws when it is
 * encrypted and doesn't open (damaged, or moved from another key or row), and, once the device is sealed, when it
 * is plain text or in the earlier encrypted form.
 */
export async function decryptStoredValue(storageKey: string, stored: string, rowId?: string): Promise<string> {
  return (await decryptStoredValueWithKey(storageKey, stored, rowId)).plain;
}

/** decryptStoredValue, also saying whether it is stored as a save would store it now (bound, under the data key). */
async function decryptStoredValueWithKey(storageKey: string, stored: string, rowId?: string): Promise<{ plain: string; current: boolean }> {
  const protectedOn = isSensitiveKey(storageKey) && isPasscodeEnabled();
  if (!isEncryptedValue(stored)) {
    if (protectedOn && isSealed()) throw new Error('Not encrypted: refused on a sealed device');
    return { plain: stored, current: false };
  }
  if (!isSensitiveKey(storageKey) || !key) throw new Error('Locked');
  if (stored.startsWith(BOUND_PREFIX)) return { plain: await decryptBound(key, stored, contextFor(storageKey, rowId)), current: true };
  try {
    // The earlier form under the data key: not bound to its place, so rewritten on the next save (current false).
    return { plain: await decryptWith(key, stored), current: false };
  } catch (error) {
    // Still stored under the old passcode key (an interrupted migration): readable this session. Not on a sealed
    // device, which has nothing left under the old passcode key.
    if (legacyKey && !(protectedOn && isSealed())) {
      try {
        return { plain: await decryptWith(legacyKey, stored), current: false };
      } catch {
        /* fall through to the original error */
      }
    }
    throw error;
  }
}

/** JSON with object keys sorted, so the same value always compares equal whatever its key order. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (typeof (value as { toJSON?: unknown }).toJSON === 'function') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter(k => record[k] !== undefined).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(record[k])}`).join(',')}}`;
}

/** The stored length of a value once encrypted (prefix + base64 of IV, ciphertext and tag). */
const encryptedLength = (text: string) => BOUND_PREFIX.length + Math.ceil((12 + new TextEncoder().encode(text).length + 16) / 3) * 4;

/** Whether replacing `key`'s stored value with one `newLength` long fits in storage (checked synchronously). */
function fits(storageKey: string, newLength: number): boolean {
  const extra = newLength - (localStorage.getItem(storageKey)?.length ?? 0);
  if (extra <= 0) return true;
  try {
    localStorage.setItem(SPACE_CHECK_KEY, 'x'.repeat(extra));
    localStorage.removeItem(SPACE_CHECK_KEY);
    return true;
  } catch {
    try { localStorage.removeItem(SPACE_CHECK_KEY); } catch { /* nothing stored */ }
    return false;
  }
}

/**
 * Writes one list's cached JSON to IndexedDB as per-record rows (encrypting each record the same way the
 * blob was encrypted), deletes rows for records that are gone, and reads the rows back to verify the
 * write landed as written. Throws on any failure, including a verification mismatch. A null cached
 * value clears the store.
 */
function persistListRecords(storageKey: string): Promise<void> {
  return withRowsLock(() => writeListRecords(storageKey));
}

async function writeListRecords(storageKey: string): Promise<void> {
  const info = listKeyInfo(storageKey);
  if (!info) throw new Error(`Not a list key: ${storageKey}`);
  // A damaged value put back as it was stored (restoreItem) is left alone.
  if (undecryptable.has(storageKey)) return;
  const value = cache.get(storageKey);
  if (value === null || value === undefined) {
    knownRows.delete(info.store);
    await idb.clearStore(info.store);
    persistedBytes.delete(storageKey);
    recordListCount(storageKey, 0);
    return;
  }
  let records: unknown;
  try {
    records = JSON.parse(value);
  } catch {
    throw new Error('Cannot save: the stored data is not valid JSON.');
  }
  if (!Array.isArray(records)) throw new Error('Cannot save: the stored data is not a list.');
  if (isSensitiveKey(storageKey) && isPasscodeEnabled() && !key) throw new Error('Locked');
  const rowKey = rowKeyFor(storageKey);
  if (rowKey) await assertKeyCurrent();
  // Rows still under the old passcode key are always rewritten, so the old key can be retired.
  const known = !legacyStores.has(info.store) && knownRows.get(info.store)?.key === rowKey ? knownRows.get(info.store)!.rows : undefined;
  const existing = new Map<string, idb.IdRecord>();
  for (const row of await idb.getAllRecords(info.store)) existing.set(row.k, row);
  const ids = new Set<string>();
  const jsonById = new Map<string, string>();
  const order: string[] = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i] as Record<string, unknown>;
    const id = typeof record === 'object' && record !== null ? record[info.idField] : undefined;
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error('Cannot save: a record without an id cannot be stored.');
    }
    ids.add(id);
    order.push(id);
    jsonById.set(id, JSON.stringify(record));
  }
  // Positions in the list: records keep theirs where the order allows, so adding one record rewrites one row.
  const positions = idb.listPositions(order.map(id => existing.get(id)?.o));
  const rows: idb.IdRecord[] = []; // every record's row, in list order
  const changed: idb.IdRecord[] = []; // the rows to write
  const written = new Set<string>(); // ids whose value was encrypted afresh, verified by decrypting below
  let bytes = 0;
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const json = jsonById.get(id)!;
    const was = known?.get(id);
    const stored = existing.get(id);
    let row: idb.IdRecord;
    if (was && was.json === json && stored && stored.v === was.v) {
      // Unchanged and still stored as last verified: kept, and rewritten only if its place in the list moved.
      row = { k: id, v: was.v, o: positions[i] };
      if (stored.o !== positions[i]) changed.push(row);
    } else {
      row = { k: id, v: await encryptStoredValue(storageKey, json, id), o: positions[i] };
      changed.push(row);
      written.add(id);
    }
    bytes += row.v.length + id.length;
    rows.push(row);
  }
  const stale = [...existing.keys()].filter(id => !ids.has(id));
  if (changed.length || stale.length) await idb.updateStoreRecords(info.store, changed, stale);
  // Verify: read the rows back and check each against what was written. A row written now is decrypted and
  // compared with its record; a row kept as it was must still hold exactly the stored value verified before.
  const back = await idb.getAllRecords(info.store);
  if (back.length !== records.length) throw new Error('Save verification failed: the stored records do not match.');
  for (let i = 0; i < back.length; i++) {
    const expected = rows[i];
    if (back[i].k !== expected.k) throw new Error('Save verification failed: a stored record does not match.');
    if (written.has(expected.k)) {
      const readBack = await decryptStoredValue(storageKey, back[i].v, back[i].k);
      if (readBack !== jsonById.get(expected.k)) throw new Error('Save verification failed: a stored record does not match.');
    } else if (back[i].v !== expected.v) {
      throw new Error('Save verification failed: a stored record does not match.');
    }
  }
  rememberRows(info.store, rowKey, new Map(rows.map(row => [row.k, { json: jsonById.get(row.k)!, v: row.v }])));
  persistedBytes.set(storageKey, bytes);
  recordListCount(storageKey, records.length);
  // The rows are now under the data key (or plaintext when protection is off), not the old passcode key.
  if (isPasscodeEnabled()) legacyStores.delete(info.store);
}

/**
 * verifyStoredList for an IndexedDB list, without decrypting rows this session already verified: a row that still
 * holds exactly the stored value remembered for it (knownRows), for exactly the expected record's JSON, matches;
 * every other row is decrypted and compared. Undefined when this check doesn't apply (the caller then reads and
 * compares the whole list).
 */
async function verifyKnownRows(storageKey: string, expected: unknown): Promise<boolean | undefined> {
  if (!Array.isArray(expected) || !isListKey(storageKey) || getListBackend(storageKey) !== 'idb') return undefined;
  const info = listKeyInfo(storageKey)!;
  const known = knownRows.get(info.store);
  if (!known || known.key !== rowKeyFor(storageKey) || legacyStores.has(info.store)) return undefined;
  let rows: idb.IdRecord[];
  try {
    rows = await idb.getAllRecords(info.store);
  } catch {
    return undefined;
  }
  if (rows.length !== expected.length) return false;
  for (let i = 0; i < rows.length; i++) {
    const was = known.rows.get(rows[i].k);
    if (was && was.v === rows[i].v && was.json === JSON.stringify(expected[i])) continue;
    try {
      const plain = await decryptStoredValue(storageKey, rows[i].v, rows[i].k);
      if (stableStringify(JSON.parse(plain)) !== stableStringify(expected[i])) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Waits until no write is pending for the key (including one re-queued while waiting). Throws if it failed. */
async function awaitPersisted(storageKey: string): Promise<void> {
  while (writing.has(storageKey)) {
    await writing.get(storageKey)!;
  }
}

/** One attempt to write a key's cached value to durable storage. Throws on any failure. */
async function persistOnce(storageKey: string): Promise<void> {
  if (isListKey(storageKey) && getListBackend(storageKey) === 'idb') {
    await persistListRecords(storageKey);
  } else {
    await withRowsLock(async () => {
      const value = cache.get(storageKey);
      if (!key) {
        // Protection was turned off in this tab while this save waited (see disablePasscode):
        // disablePasscode already wrote or removed the pending value in rewriteAll, so don't write an older copy back.
        if (isPasscodeEnabled()) throw new Error('Locked');
        cache.delete(storageKey);
        return;
      }
      if (value !== null && value !== undefined) await assertKeyCurrent();
      const stored = value === null || value === undefined ? null : await encryptBound(key, value, valueContext(storageKey));
      // A damaged value put back as it was stored (restoreItem) is left alone.
      if (undecryptable.has(storageKey)) return;
      if (stored === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, stored);
    });
  }
  // The stored value is now under the data key, not the old passcode key.
  legacyKeys.delete(storageKey);
}

function persist(storageKey: string) {
  if (writing.has(storageKey)) { dirty.add(storageKey); return; }
  const run = (async () => {
    // A failed write is retried (a transient IndexedDB failure can land on a retry), except a
    // quota failure, which waiting cannot fix. Only when the attempts are used up is the failure
    // reported — once, not once per attempt — and the write promise rejects, so flushWrites
    // throws on it and setItemAsync (which awaits the same write) rejects: no caller can report
    // success for it. The cache keeps the unsaved value, so the next save of this key tries
    // again from where it left off instead of silently dropping the change.
    let lastError: unknown;
    for (let attempt = 0; attempt < PERSIST_MAX_ATTEMPTS; attempt++) {
      try {
        while (rowsRewrite) await rowsRewrite;
        await persistOnce(storageKey);
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        if (isQuotaError(error)) break;
        if (attempt < PERSIST_MAX_ATTEMPTS - 1) await delay(persistRetryDelays[attempt] ?? 1000);
      }
    }
    if (lastError !== undefined) {
      onWriteError?.(lastError, storageKey);
      throw lastError;
    }
  })().finally(() => {
    writing.delete(storageKey);
    if (dirty.delete(storageKey)) persist(storageKey);
  });
  writing.set(storageKey, run);
  // A queued background write nobody awaits must not surface as an unhandled rejection; callers that
  // do await it (setItemAsync, flushWrites) still see the failure.
  void run.catch(() => {});
}

// ---- Storage access used by the app (same shape as localStorage) ----

/**
 * An encrypted value under a student-data key while protection is off: left by passcode settings that were
 * removed or damaged (someone with the browser's tools could delete them to get past the lock screen). It can't
 * be read without them, and it must never be written over with plain text, so it reads as damaged.
 */
function isOrphanedCiphertext(storageKey: string): boolean {
  if (!isSensitiveKey(storageKey) || isPasscodeEnabled()) return false;
  if (isListKey(storageKey) && getListBackend(storageKey) === 'idb') return false; // rows are checked at hydrate
  const raw = localStorage.getItem(storageKey);
  return raw !== null && (raw.startsWith(PREFIX) || raw.startsWith(BOUND_PREFIX));
}
/**
 * Drops an orphaned encrypted value (see isOrphanedCiphertext) so a restore can write over it: a restore is how the
 * user recovers from it, as ORPHANED_MESSAGE says. Take a snapshot first (snapshotItem keeps it as stored) to be able
 * to put it back. Returns whether anything was dropped.
 */
export function releaseOrphaned(storageKey: string): boolean {
  if (!isOrphanedCiphertext(storageKey)) return false;
  localStorage.removeItem(storageKey);
  return true;
}
const ORPHANED_MESSAGE = 'This data is encrypted, but the passcode settings that open it are missing, so it can\'t be read or saved over. Restore a backup, or erase the data on this device in Settings.';

/** Reads a stored value. Student data comes from memory (decrypted at unlock) when protection is on. */
export function getItem(storageKey: string): string | null {
  if (isOrphanedCiphertext(storageKey)) return null;
  if (isListKey(storageKey) && getListBackend(storageKey) === 'idb') {
    // IndexedDB lists have no localStorage blob to read: the cache (filled by hydrateLists) is the read path.
    if (isSensitiveKey(storageKey) && isPasscodeEnabled() && !key) return null;
    return cache.get(storageKey) ?? null;
  }
  if (isSensitiveKey(storageKey) && isPasscodeEnabled()) {
    if (!key) return null;
    return cache.get(storageKey) ?? null;
  }
  return localStorage.getItem(storageKey);
}

/**
 * Stores a value. With protection on, student data is kept in memory and encrypted into storage in the
 * background; whether it fits is checked first, so a full storage throws here as localStorage would.
 * This is fire-and-forget: it returns before the write lands. Committed data must use setItemAsync.
 */
export function setItem(storageKey: string, value: string) {
  if (isOrphanedCiphertext(storageKey)) throw new Error(ORPHANED_MESSAGE);
  if (isSensitiveKey(storageKey) && isPasscodeEnabled()) {
    if (!key) throw new Error('Locked');
    if (!(isListKey(storageKey) && getListBackend(storageKey) === 'idb') && !fits(storageKey, encryptedLength(value))) {
      throw new DOMException('Storage is full', 'QuotaExceededError');
    }
    undecryptable.delete(storageKey); // replaced with readable data
    cache.set(storageKey, value);
    persist(storageKey);
    return;
  }
  if (isListKey(storageKey) && getListBackend(storageKey) === 'idb') {
    undecryptable.delete(storageKey);
    cache.set(storageKey, value);
    persist(storageKey);
    return;
  }
  localStorage.setItem(storageKey, value);
}

/**
 * Stores a value and resolves only after it has landed in durable storage and read back. Throws
 * (QuotaExceededError when storage is full, or the verification error) when it did not land, so the
 * caller must not update state or report success.
 */
export async function setItemAsync(storageKey: string, value: string): Promise<void> {
  if (isOrphanedCiphertext(storageKey)) throw new Error(ORPHANED_MESSAGE);
  if (isSensitiveKey(storageKey) && isPasscodeEnabled()) {
    if (!key) throw new Error('Locked');
    if (!(isListKey(storageKey) && getListBackend(storageKey) === 'idb') && !fits(storageKey, encryptedLength(value))) {
      throw new DOMException('Storage is full', 'QuotaExceededError');
    }
    const hadCache = cache.has(storageKey);
    const prevCache = cache.get(storageKey);
    const wasUndecryptable = undecryptable.has(storageKey);
    undecryptable.delete(storageKey);
    cache.set(storageKey, value);
    persist(storageKey);
    try {
      await awaitPersisted(storageKey);
    } catch (err) {
      if (wasUndecryptable) undecryptable.add(storageKey);
      if (hadCache) cache.set(storageKey, prevCache ?? null);
      else cache.delete(storageKey);
      throw err;
    }
    return;
  }
  if (isListKey(storageKey) && getListBackend(storageKey) === 'idb') {
    const hadCache = cache.has(storageKey);
    const prevCache = cache.get(storageKey);
    const wasUndecryptable = undecryptable.has(storageKey);
    undecryptable.delete(storageKey);
    cache.set(storageKey, value);
    persist(storageKey);
    try {
      await awaitPersisted(storageKey);
    } catch (err) {
      if (wasUndecryptable) undecryptable.add(storageKey);
      if (hadCache) cache.set(storageKey, prevCache ?? null);
      else cache.delete(storageKey);
      throw err;
    }
    return;
  }
  localStorage.setItem(storageKey, value);
}

export function removeItem(storageKey: string) {
  if (isOrphanedCiphertext(storageKey)) throw new Error(ORPHANED_MESSAGE);
  if (isSensitiveKey(storageKey) && isPasscodeEnabled()) {
    if (!key) throw new Error('Locked');
    undecryptable.delete(storageKey);
    cache.set(storageKey, null);
    persist(storageKey);
    return;
  }
  if (isListKey(storageKey) && getListBackend(storageKey) === 'idb') {
    cache.set(storageKey, null);
    persist(storageKey);
    return;
  }
  localStorage.removeItem(storageKey);
}

/** Removes a value and resolves only after the removal has landed. */
export async function removeItemAsync(storageKey: string): Promise<void> {
  if (isOrphanedCiphertext(storageKey)) throw new Error(ORPHANED_MESSAGE);
  if ((isSensitiveKey(storageKey) && isPasscodeEnabled()) || (isListKey(storageKey) && getListBackend(storageKey) === 'idb')) {
    if (isSensitiveKey(storageKey) && isPasscodeEnabled() && !key) throw new Error('Locked');
    const hadCache = cache.has(storageKey);
    const prevCache = cache.get(storageKey);
    const wasUndecryptable = undecryptable.has(storageKey);
    undecryptable.delete(storageKey);
    cache.set(storageKey, null);
    persist(storageKey);
    try {
      await awaitPersisted(storageKey);
    } catch (err) {
      if (wasUndecryptable) undecryptable.add(storageKey);
      if (hadCache) cache.set(storageKey, prevCache ?? null);
      else cache.delete(storageKey);
      throw err;
    }
    return;
  }
  localStorage.removeItem(storageKey);
}

export function isUndecryptable(storageKey: string) {
  return undecryptable.has(storageKey) || isOrphanedCiphertext(storageKey);
}

/** A human-readable name for a stored list, for telling the user which list could not be read. */
export function labelForStorageKey(storageKey: string): string {
  if (storageKey.startsWith('ascended_students_v2_')) return 'Students';
  if (storageKey.startsWith('ascended_sessions_v2_')) return 'Sessions';
  if (storageKey.startsWith('ascended_goal_templates_v2_')) return 'Goal templates';
  if (storageKey.startsWith('ascended_data_entry_draft_v1_')) return 'Data Entry draft';
  if (storageKey.startsWith('ascended_student_groups_v1_')) return 'Student groups';
  if (storageKey === 'ascended_abc_lists') return 'ABC lists';
  if (storageKey === 'ascended_comm_functions') return 'Communication functions';
  if (storageKey.startsWith('ascended_custom_goal_types_v1_')) return 'Custom goal types';
  return storageKey;
}

/** Lists that could not be read and were left exactly as stored (damaged, quarantined). */
export function getQuarantinedLists(): QuarantinedList[] {
  return [...undecryptable].map(storageKey => ({ key: storageKey, label: labelForStorageKey(storageKey) }));
}

/** A stored value as it is, to put back with restoreItem (damaged values exactly as stored, not as read). */
export type ItemSnapshot = {
  damaged: boolean;
  value: string | null;
  /** A damaged list kept in IndexedDB: its rows exactly as stored (it has no localStorage value to put back). */
  records?: idb.IdRecord[];
};
export function snapshotItem(storageKey: string): ItemSnapshot {
  // Orphaned ciphertext reads as empty, so keep its bytes as stored: a rolled-back restore puts them back.
  if (isOrphanedCiphertext(storageKey) || (isSensitiveKey(storageKey) && isPasscodeEnabled() && undecryptable.has(storageKey))) {
    return { damaged: true, value: localStorage.getItem(storageKey) };
  }
  return { damaged: false, value: getItem(storageKey) };
}
/**
 * Like snapshotItem, and for a damaged list kept in IndexedDB it also copies the rows as stored, so a failed
 * transaction can put them back (its localStorage value is always empty, so restoring that alone lost the rows).
 */
export async function snapshotItemAsync(storageKey: string): Promise<ItemSnapshot> {
  const store = listStoreName(storageKey);
  // A list with a row that can't be read is kept as stored with or without a passcode (markListUndecryptable).
  if (store && getListBackend(storageKey) === 'idb' && undecryptable.has(storageKey)) {
    return { damaged: true, value: localStorage.getItem(storageKey), records: await idb.getAllRecords(store) };
  }
  return snapshotItem(storageKey);
}

/** Puts back a value taken with snapshotItem. */
export function restoreItem(storageKey: string, snapshot: ItemSnapshot) {
  if (snapshot.damaged) {
    // Back to the damaged value as stored: pending writes of the newer value skip it (see persist).
    undecryptable.add(storageKey);
    cache.set(storageKey, '\u0000damaged');
    if (snapshot.value === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, snapshot.value);
    return;
  }
  if (snapshot.value === null) removeItem(storageKey);
  else setItem(storageKey, snapshot.value);
}

/** Puts back a value taken with snapshotItem, resolving only after it has landed. */
export async function restoreItemAsync(storageKey: string, snapshot: ItemSnapshot): Promise<void> {
  if (snapshot.damaged) {
    const store = listStoreName(storageKey);
    if (snapshot.records && store) {
      // The damaged rows exactly as they were, restored atomically in a single transaction.
      await idb.replaceStoreRecords(store, snapshot.records);
    }
    restoreItem(storageKey, snapshot);
    return;
  }
  if (snapshot.value === null) await removeItemAsync(storageKey);
  else await setItemAsync(storageKey, snapshot.value);
}

/**
 * Reads one list back from durable storage (IndexedDB rows, or the localStorage blob), bypassing the
 * in-memory cache, so verification sees what is actually stored. Undefined when it cannot be read.
 */
export async function readDurableList(storageKey: string): Promise<unknown[] | undefined> {
  const result = await readDurableListResult(storageKey);
  return result.ok ? result.values : undefined;
}

/**
 * Like readDurableList, but says why a list couldn't be read: 'read-failed' when storage itself could not be
 * read (IndexedDB failed even after retrying, e.g. iPad Safari's "connection to Indexed Database server lost",
 * which a reload fixes), 'unreadable' when it was read but a record can't be decrypted or parsed (damaged).
 */
export async function readDurableListResult(storageKey: string): Promise<{ ok: true; values: unknown[] } | { ok: false; reason: 'read-failed' | 'unreadable' }> {
  if (isListKey(storageKey) && getListBackend(storageKey) === 'idb') {
    const info = listKeyInfo(storageKey)!;
    let rows: idb.IdRecord[] | null = null;
    for (let attempt = 0; attempt < PERSIST_MAX_ATTEMPTS && rows === null; attempt++) {
      try {
        rows = await idb.getAllRecords(info.store);
      } catch {
        if (attempt < PERSIST_MAX_ATTEMPTS - 1) await delay(persistRetryDelays[attempt] ?? 1000);
      }
    }
    if (rows === null) return { ok: false, reason: 'read-failed' };
    try {
      const values: unknown[] = [];
      // Rows stored the way a save would store them now are remembered (knownRows), so the next save rewrites only
      // what changed: with protection on, rows the data key opened; with it off, plain-text rows. A row the old
      // passcode key opened, or plain text while protection is on, is left out and rewritten by the next save.
      const protectedOn = isSensitiveKey(storageKey) && isPasscodeEnabled();
      const seen = new Map<string, { json: string; v: string }>();
      for (const row of rows) {
        const { plain, current } = await decryptStoredValueWithKey(storageKey, row.v, row.k);
        values.push(JSON.parse(plain));
        if (protectedOn ? current : !isEncryptedValue(row.v)) seen.set(row.k, { json: plain, v: row.v });
      }
      if (!protectedOn || key) rememberRows(info.store, protectedOn ? key : null, seen);
      return { ok: true, values };
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
  }
  const values = await readLocalStorageList(storageKey);
  return values === undefined ? { ok: false, reason: 'unreadable' } : { ok: true, values };
}

/** A list stored as one localStorage blob, decrypted when protection is on. Undefined when it cannot be read. */
async function readLocalStorageList(storageKey: string): Promise<unknown[] | undefined> {
  try {
    let item: string | null;
    if (isSensitiveKey(storageKey) && isPasscodeEnabled()) {
      const raw = localStorage.getItem(storageKey);
      if (raw === null) return [];
      item = await decryptStoredValue(storageKey, raw);
    } else {
      item = localStorage.getItem(storageKey);
    }
    if (item === null) return [];
    const parsed: unknown = JSON.parse(item);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a list's durable storage holds exactly the expected records (order-insensitive by key order). */
export async function verifyStoredList(storageKey: string, expected: unknown): Promise<boolean> {
  const quick = await verifyKnownRows(storageKey, expected);
  if (quick !== undefined) return quick;
  const durable = await readDurableList(storageKey);
  if (durable === undefined) return false;
  return stableStringify(durable) === stableStringify(expected);
}

/**
 * Runs `onStored` once the key's latest value is stored: straight away when nothing is pending (protection off
 * writes synchronously), else after its background write. Not run if that write fails (the failure is reported).
 */
export function afterStored(storageKey: string, onStored: () => void) {
  if (!writing.has(storageKey)) {
    onStored();
    return;
  }
  awaitPersisted(storageKey).then(onStored, () => { /* reported by the write error handler */ });
}

/** Waits until every background write has been stored. Throws when any of them failed. */
export async function flushWrites() {
  while (writing.size) {
    const settled = await Promise.allSettled([...writing.values()]);
    const failed = settled.find(r => r.status === 'rejected');
    if (failed) throw (failed as PromiseRejectedResult).reason;
  }
}

/** Clears all three IndexedDB list stores and the migration flag (Delete All Data). */
export async function deleteAllListData(): Promise<void> {
  await idb.clearAllListStores();
  try {
    localStorage.removeItem(MIGRATION_FLAG_KEY);
    localStorage.removeItem(LIST_COUNTS_KEY);
  } catch {
    /* nothing stored */
  }
  listBackends.clear();
  hydratedLists.clear();
  persistedBytes.clear();
}

const sensitiveKeysInStorage = () => {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && isSensitiveKey(k)) keys.push(k);
  }
  return keys;
};

// ---- Passcode ----

// The data key is a random AES-256-GCM key, generated once and wrapped (AES-GCM key wrap)
// under each credential that may open it: the passcode-derived key and, when one was set up,
// the recovery-key-derived key. The wrapped keys are stored; the data key itself is never
// stored. Changing the passcode re-wraps the data key, so the data is not re-encrypted.

/** Wraps the data key under a credential-derived key; IV-prefixed, base64, `enc1:`. */
async function wrapDek(dek: CryptoKey, kek: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv }));
  const all = new Uint8Array(12 + wrapped.length);
  all.set(iv);
  all.set(wrapped, 12);
  return PREFIX + b64Chunked(all);
}

/** Unwraps a data key wrapped with wrapDek; throws when the credential key is wrong. */
async function unwrapDek(wrapped: string, kek: CryptoKey): Promise<CryptoKey> {
  if (!wrapped.startsWith(PREFIX)) throw new Error('Not a wrapped key');
  const all = unb64(wrapped.slice(PREFIX.length));
  return crypto.subtle.unwrapKey(
    'raw', all.subarray(12), kek, { name: 'AES-GCM', iv: all.subarray(0, 12) },
    { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'],
  );
}

/** A fresh random data key. Extractable, so it can be wrapped under a credential key. */
async function newDataKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

// ---- Recovery key ----

// A recovery key is 20 random bytes (160 bits) shown as 32 Crockford base32 characters in
// 8 groups of 4 (e.g. `7K3Q-9X2M-...`). Crockford leaves out I, L, O and U, so what the user
// types back is unambiguous; typing still accepts lowercase, dashes, spaces, and I/L as 1
// and O as 0. The key itself is never stored: only a wrapped copy of the data key, under a
// key derived from it with the same PBKDF2 parameters as the passcode.

const RECOVERY_KEY_BYTES = 20;
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Generates a recovery key to show the user once, in `XXXX-XXXX-...` form. */
export function generateRecoveryKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(RECOVERY_KEY_BYTES));
  const chars: string[] = [];
  // 5 bits at a time; the buffer is masked down after each character, so it never grows past 12 bits.
  let value = 0;
  let bits = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      chars.push(CROCKFORD_ALPHABET[(value >> bits) & 31]);
      value &= (1 << bits) - 1;
    }
  }
  if (bits > 0) chars.push(CROCKFORD_ALPHABET[(value << (5 - bits)) & 31]);
  return [0, 1, 2, 3, 4, 5, 6, 7].map(g => chars.slice(g * 4, g * 4 + 4).join('')).join('-');
}

/** The canonical form of a typed recovery key, or null when it cannot be one. */
export function normalizeRecoveryKey(input: string): string | null {
  const cleaned = input.toUpperCase().replace(/[\s-]/g, '').replace(/I/g, '1').replace(/L/g, '1').replace(/O/g, '0');
  if (cleaned.length !== RECOVERY_KEY_BYTES * 8 / 5) return null;
  if ([...cleaned].some(c => !CROCKFORD_ALPHABET.includes(c))) return null;
  return cleaned;
}

/** The data key for the passcode, or null if it is wrong. For a v1 config the passcode-derived key itself. */
async function keyFor(passcode: string, config: PasscodeConfig): Promise<CryptoKey | null> {
  assertValidConfig(config);
  const kek = await deriveKey(passcode, unb64(config.salt), config.iterations);
  if (config.v === 1) {
    try {
      return (await decryptWith(kek, config.check)) === CHECK_TEXT ? kek : null;
    } catch {
      return null;
    }
  }
  try {
    const dek = await unwrapDek(config.wrappedDek, kek);
    return (await openCheck(dek, config.check)) === CHECK_TEXT ? dek : null;
  } catch {
    return null;
  }
}

/** The data key for a recovery key, or null when it is wrong or none is set up. */
async function dekFromRecoveryKey(input: string, config: PasscodeConfig): Promise<CryptoKey | null> {
  if (config.v !== 2 || !config.wrappedDekRecovery || !config.recoverySalt) return null;
  const normalized = normalizeRecoveryKey(input);
  if (!normalized) return null;
  try {
    const rkek = await deriveKey(normalized, unb64(config.recoverySalt), config.recoveryIterations ?? ITERATIONS);
    const dek = await unwrapDek(config.wrappedDekRecovery, rkek);
    return (await openCheck(dek, config.check)) === CHECK_TEXT ? dek : null;
  } catch {
    return null;
  }
}

function clearDekIdbFlag() {
  try {
    localStorage.removeItem(DEK_IDB_FLAG_KEY);
  } catch {
    /* the flag is a hint */
  }
}

/**
 * Moves a v1 install (data encrypted directly under the passcode key) to the wrapped-key
 * scheme. The new config is written first: from that point the data key is recoverable from
 * storage, so a migration interrupted after this line still leaves every value readable on
 * the next unlock, through the legacy-key fallback. Returns the new data key.
 */
async function migrateV1ToWrappedKey(kek: CryptoKey, config: PasscodeConfigV1): Promise<CryptoKey> {
  const dek = await newDataKey();
  const nextConfig: PasscodeConfigV2 = {
    v: 2, salt: config.salt, iterations: config.iterations,
    check: await encryptWith(dek, CHECK_TEXT), wrappedDek: await wrapDek(dek, kek),
    autoLockMinutes: config.autoLockMinutes,
  };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
  key = dek;
  return dek;
}

/**
 * Reads every sensitive localStorage value into the cache, decrypting with the data key and
 * falling back to the old passcode key for values an interrupted migration left behind.
 * Values still under the old key are re-encrypted under the data key; values that decrypt
 * under neither key stay exactly as stored, marked unreadable. With fillCache false the
 * in-memory cache is left alone (a change or disable on an already-unlocked app).
 */
async function loadAndMigrateValues(kek: CryptoKey | null, dek: CryptoKey, fillCache: boolean, configJson: string): Promise<void> {
  if (fillCache) {
    cache.clear();
    knownRows.clear();
    undecryptable.clear();
  }
  legacyKeys.clear();
  const sealed = isSealed();
  const toRewrite: [string, string][] = [];
  for (const storageKey of sensitiveKeysInStorage()) {
    const stored = localStorage.getItem(storageKey)!;
    let plain: string | null = null;
    let legacy = false;
    if (stored.startsWith(BOUND_PREFIX)) {
      // Opens only under this key: a value copied here from another key is damaged, not genuine.
      try {
        plain = await decryptBound(dek, stored, valueContext(storageKey));
      } catch {
        plain = null;
      }
    } else if (sealed && !stored.startsWith(PREFIX)) {
      // A sealed device stores no plain text: plain text here was put there from outside the app, and is left
      // exactly as stored, marked unreadable, never accepted as genuine.
      plain = null;
    } else if (!stored.startsWith(PREFIX)) {
      // Stored plaintext (written before protection was on): readable, needs encrypting.
      plain = stored;
      legacy = true;
    } else {
      try {
        plain = await decryptWith(dek, stored);
        // The earlier form, without its place in storage: re-encrypted in the bound form.
        legacy = true;
      } catch {
        if (kek && !sealed) {
          try {
            plain = await decryptWith(kek, stored);
            legacy = true;
          } catch {
            plain = null;
          }
        }
      }
    }
    if (plain === null) {
      undecryptable.add(storageKey);
      if (fillCache) cache.set(storageKey, '\u0000damaged');
      continue;
    }
    if (fillCache) cache.set(storageKey, plain);
    if (legacy) toRewrite.push([storageKey, await encryptBound(dek, plain, valueContext(storageKey))]);
  }
  if (toRewrite.length) {
    try {
      rewriteAll(toRewrite, configJson);
    } catch {
      // rewriteAll puts everything back as it was: the values stay under the old key and are
      // still readable this session (and on the next unlock); the next save migrates them.
      for (const [storageKey] of toRewrite) legacyKeys.add(storageKey);
    }
  }
}

/**
 * Finds IndexedDB rows still encrypted under the old passcode key. Rows are never rewritten
 * here: they stay readable through the legacy-key fallback, migrate when the list is next
 * saved, and are re-encrypted before any passcode change (see reencryptLegacyValues). A row
 * that decrypts under neither key is damaged, not legacy: hydrateLists marks that list
 * unreadable, and it is left exactly as stored. Once a scan finds no legacy rows, the flag
 * is set and later unlocks skip the scan.
 */
async function scanIdbLegacy(kek: CryptoKey | null, dek: CryptoKey): Promise<void> {
  if (!kek || !idb.isIndexedDbSupported()) return;
  try {
    if (localStorage.getItem(DEK_IDB_FLAG_KEY) === '1') return;
  } catch {
    return;
  }
  const candidates = new Set<string>();
  for (const storageKey of cache.keys()) if (isListKey(storageKey)) candidates.add(storageKey);
  for (let i = 0; i < localStorage.length; i++) {
    const storageKey = localStorage.key(i);
    if (storageKey && isListKey(storageKey)) candidates.add(storageKey);
  }
  for (const storageKey of Object.keys(migrationFlags())) if (isListKey(storageKey)) candidates.add(storageKey);
  let anyLegacy = false;
  // A store that couldn't be read, or had a row neither key opens, wasn't fully scanned: the flag that skips this scan
  // from now on is then not set, or a later passcode change could strand rows still under the old key.
  let complete = true;
  for (const storageKey of candidates) {
    if (getListBackend(storageKey) !== 'idb') continue;
    const info = listKeyInfo(storageKey);
    if (!info) continue;
    let rows: idb.IdRecord[];
    try {
      rows = await idb.getAllRecords(info.store);
    } catch {
      complete = false;
      continue;
    }
    let legacy = false;
    let damaged = false;
    for (const row of rows) {
      // Bound rows are under the data key by construction.
      if (row.v.startsWith(BOUND_PREFIX)) continue;
      if (!row.v.startsWith(PREFIX)) {
        legacy = true;
        continue;
      }
      try {
        await decryptWith(dek, row.v);
      } catch {
        try {
          await decryptWith(kek, row.v);
          legacy = true;
        } catch {
          damaged = true;
        }
      }
    }
    if (damaged) complete = false;
    if (legacy) {
      legacyStores.add(info.store);
      anyLegacy = true;
    }
  }
  if (!anyLegacy && complete) {
    try {
      localStorage.setItem(DEK_IDB_FLAG_KEY, '1');
    } catch {
      /* the flag is a hint */
    }
  }
}

/**
 * Re-encrypts every readable value still stored under the old passcode key under the data
 * key, so the data key can then be re-wrapped under a new passcode without stranding it.
 * Throws (before anything is re-wrapped) when a value cannot be written, e.g. storage full.
 * Damaged lists are not touched: they are quarantined by the caller, not re-encrypted.
 */
async function reencryptLegacyValues(): Promise<void> {
  for (const storageKey of [...legacyKeys]) {
    if (isUndecryptable(storageKey)) {
      legacyKeys.delete(storageKey);
      continue;
    }
    const plain = cache.get(storageKey);
    if (plain === undefined || plain === null || plain === '\u0000damaged') {
      legacyKeys.delete(storageKey);
      continue;
    }
    if (isListKey(storageKey) && getListBackend(storageKey) === 'idb') {
      await persistListRecords(storageKey);
    } else {
      await setItemAsync(storageKey, plain);
    }
    legacyKeys.delete(storageKey);
  }
  for (const info of LIST_KEYS) {
    if (!legacyStores.has(info.store)) continue;
    const storageKey = [...cache.keys()].find(k => k.startsWith(`${info.base}_`));
    if (!storageKey) {
      throw new Error('Some saved data is still stored under the old passcode and is not loaded. Lock the app and unlock it again, then try.');
    }
    if (isUndecryptable(storageKey)) {
      legacyStores.delete(info.store);
      continue;
    }
    await persistListRecords(storageKey);
    legacyStores.delete(info.store);
  }
  if (legacyStores.size === 0 && legacyKeys.size === 0) {
    try {
      localStorage.setItem(DEK_IDB_FLAG_KEY, '1');
    } catch {
      /* the flag is a hint */
    }
  }
}

/**
 * Moves a v1 install to the wrapped-key scheme on an already-unlocked app (change or
 * disable). Unlocking already migrates, so this only runs when a v1 config is somehow
 * still present while unlocked; it never clears the in-memory cache.
 */
async function ensureWrappedKey(currentPasscode: string): Promise<void> {
  const config = readConfig();
  if (!config || config.v !== 1) return;
  const kek = await deriveKey(currentPasscode, unb64(config.salt), config.iterations);
  let ok = false;
  try {
    ok = (await decryptWith(kek, config.check)) === CHECK_TEXT;
  } catch {
    ok = false;
  }
  if (!ok) throw new Error('The current passcode is wrong.');
  await migrateV1ToWrappedKey(kek, config);
  legacyKey = kek;
  await loadAndMigrateValues(kek, key!, false, JSON.stringify(readConfig()));
  await scanIdbLegacy(kek, key!);
}

/** Unlocks with the passcode: true if it is right (the data is then decrypted into memory). */
export async function unlock(passcode: string): Promise<boolean> {
  const config = readConfig();
  if (!config) return true;
  // Locked out after repeated wrong passcodes: fail immediately, without recording another failure
  // (a locked-out attempt must not extend the lockout) and without deriving a key.
  if (isLockedOut('passcode')) return false;
  assertValidConfig(config);
  if (config.v === 1) {
    const kek = await deriveKey(passcode, unb64(config.salt), config.iterations);
    let ok = false;
    try {
      ok = (await decryptWith(kek, config.check)) === CHECK_TEXT;
    } catch {
      ok = false;
    }
    if (!ok) {
      recordAttempt('passcode', false);
      return false;
    }
    recordAttempt('passcode', true);
    // Migrate to the wrapped-key scheme on this unlock: the data is re-encrypted under the
    // new data key, and a recovery key can be set up from Settings once migrated.
    const dek = await migrateV1ToWrappedKey(kek, config);
    legacyKey = kek;
    await loadAndMigrateValues(kek, dek, true, JSON.stringify(readConfig()));
    await scanIdbLegacy(kek, dek);
    await upgradeStoredData();
    return true;
  }
  const kek = await deriveKey(passcode, unb64(config.salt), config.iterations);
  let dek: CryptoKey | null = null;
  try {
    dek = await unwrapDek(config.wrappedDek, kek);
    if ((await openCheck(dek, config.check)) !== CHECK_TEXT) dek = null;
  } catch {
    dek = null;
  }
  if (!dek) {
    recordAttempt('passcode', false);
    return false;
  }
  recordAttempt('passcode', true);
  key = dek;
  legacyKey = kek;
  await loadAndMigrateValues(kek, dek, true, JSON.stringify(config));
  await scanIdbLegacy(kek, dek);
  await upgradeStoredData();
  return true;
}

/**
 * A fresh data key wrapped under a new passcode (and, when given, a recovery key).
 * Throws when the recovery key is not a valid one.
 */
async function newWrappedKey(passcode: string, recoveryKey?: string): Promise<{
  dek: CryptoKey; kek: CryptoKey; wrappedDek: string; salt: string;
  recovery?: { salt: string; iterations: number; wrappedDek: string };
}> {
  const dek = await newDataKey();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const kek = await deriveKey(passcode, salt, ITERATIONS);
  const wrappedDek = await wrapDek(dek, kek);
  let recovery: { salt: string; iterations: number; wrappedDek: string } | undefined;
  if (recoveryKey !== undefined) {
    const normalized = normalizeRecoveryKey(recoveryKey);
    if (!normalized) throw new Error('That recovery key is not valid.');
    const recoverySalt = crypto.getRandomValues(new Uint8Array(16));
    const rkek = await deriveKey(normalized, recoverySalt, ITERATIONS);
    recovery = { salt: b64(recoverySalt), iterations: ITERATIONS, wrappedDek: await wrapDek(dek, rkek) };
  }
  return { dek, kek, wrappedDek, salt: b64(salt), recovery };
}

/**
 * Writes (or removes, when null) the given student-data values, all or nothing (synchronously, so no other write can
 * come between): if storage fills part way, what was written is put back as it was.
 */
function rewriteAll(entries: [string, string | null][], configValue: string | null) {
  const previous = new Map<string, string | null>();
  try {
    for (const [storageKey, value] of entries) {
      previous.set(storageKey, localStorage.getItem(storageKey));
      if (value === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, value);
    }
    previous.set(CONFIG_KEY, localStorage.getItem(CONFIG_KEY));
    if (configValue === null) localStorage.removeItem(CONFIG_KEY);
    else localStorage.setItem(CONFIG_KEY, configValue);
  } catch (error) {
    // Two-pass rollback: clear all touched keys first to free any quota space taken by newly written
    // entries before restoring previously stored values (otherwise restoring a removed large key can
    // hit QuotaExceededError while a newly added entry is still stored).
    previous.forEach((_value, storageKey) => {
      try { localStorage.removeItem(storageKey); } catch { /* ignore */ }
    });
    previous.forEach((value, storageKey) => {
      if (value === null) return;
      try { localStorage.setItem(storageKey, value); } catch { /* it fit before */ }
    });
    throw error;
  }
}

/**
 * Encodes every value `read` gives (each key's current value) with `encode`. Encoding waits, and the app can
 * write meanwhile, so values that changed are encoded again until none have; the caller then stores the result
 * straight away (synchronously), so nothing written in between is lost.
 */
async function encodeCurrent(read: () => [string, string | null][], encode: (value: string, storageKey: string) => Promise<string>, waitForWrites: boolean) {
  const done = new Map<string, { value: string; out: string }>();
  for (;;) {
    if (waitForWrites) await flushWrites();
    const changed = read().filter(([k, v]) => v !== null && done.get(k)?.value !== v) as [string, string][];
    if (!changed.length) break;
    for (const [k, v] of changed) done.set(k, { value: v, out: await encode(v, k) });
  }
  const current = new Map(read());
  return [...done].filter(([k, d]) => current.get(k) === d.value).map(([k, d]) => [k, d.out] as [string, string]);
}

/**
 * Rewrites IndexedDB list rows straight from storage, whether or not their list is loaded (the lock screen can
 * turn protection on before any list is loaded): `transform` maps a stored value to the value to store, null
 * leaves the row as it is, and throwing refuses. Every row of every list is read and transformed before anything
 * is written, so a refusal changes nothing. Pending writes finish first, and saves made meanwhile wait until the
 * rows are written (see rowsRewrite; other tabs' saves wait through withRowsLock). `whileLocked` runs once the rows
 * are written, before any tab can save again. Throws when a write fails; rows already
 * written stay written, so callers order their steps so that any mix of old and new rows is still readable.
 */
async function rewriteIdbRows(
  transform: (stored: string, context: string) => Promise<string | null>,
  whileLocked?: () => void | Promise<void>,
): Promise<void> {
  if (!idb.isIndexedDbSupported()) { await withRowsLock(async () => { await whileLocked?.(); }); return; }
  // Pending writes finish first (a failed one was already reported; what is stored is what gets rewritten). No
  // await between the last check and taking the gate, so no write starts in between; later ones wait for it.
  while (rowsRewrite || writing.size) {
    if (rowsRewrite) await rowsRewrite;
    else await Promise.allSettled([...writing.values()]);
  }
  let release!: () => void;
  rowsRewrite = new Promise<void>(resolve => { release = resolve; });
  try {
    // Other tabs' saves wait too (see withRowsLock), so nothing changes between the read and the write.
    await withRowsLock(async () => {
      const plan: [idb.ListStoreName, idb.IdRecord[]][] = [];
      for (const store of Object.values(idb.LIST_STORES)) {
        const changed: idb.IdRecord[] = [];
        for (const row of await idb.getAllRecords(store)) {
          const next = await transform(row.v, rowContext(store, row.k));
          if (next !== null && next !== row.v) changed.push({ ...row, v: next });
        }
        plan.push([store, changed]);
      }
      for (const [store, rows] of plan) if (rows.length) await idb.putRecords(store, rows);
      // Still holding the lock: a step that must follow the rewrite before any tab saves again.
      await whileLocked?.();
    });
  } finally {
    rowsRewrite = null;
    release();
  }
}

/**
 * A stored value as plaintext: bound to `context` under the data key, else (not sealed) the earlier form under the
 * data key or the passcode key of an older install, or plain text. Throws if it doesn't open.
 */
async function decryptAny(stored: string, context: string): Promise<string> {
  if (!key) throw new Error('Locked');
  if (stored.startsWith(BOUND_PREFIX)) return decryptBound(key, stored, context);
  const sealed = isSealed();
  if (!stored.startsWith(PREFIX)) {
    if (sealed) throw new Error('Not encrypted: refused on a sealed device');
    return stored;
  }
  try {
    return await decryptWith(key, stored);
  } catch (error) {
    if (legacyKey && !sealed) return decryptWith(legacyKey, stored);
    throw error;
  }
}

/**
 * Brings every IndexedDB row into the bound form under the data key: plain text (an earlier version could turn
 * protection on without encrypting lists that weren't loaded yet), and rows in the earlier encrypted form under the
 * data key or the old passcode key. Rows that open under neither are damaged and left exactly as stored. Returns
 * whether every row is now bound (damaged bound rows count: they are refused either way), which is what sealing
 * needs. On a sealed device only `enc1:` rows under the data key are upgraded (see the header); plain text is left
 * as stored, refused.
 */
async function upgradeRows(dek: CryptoKey): Promise<boolean> {
  let allBound = true;
  await rewriteIdbRows(async (stored, context) => {
    if (stored.startsWith(BOUND_PREFIX)) return null;
    let plain: string;
    try {
      plain = await decryptAny(stored, context);
    } catch {
      allBound = false;
      return null;
    }
    return encryptBound(dek, plain, context);
  });
  return allBound;
}

/**
 * Seals the device (see the header) once nothing in student-data storage is left in the older forms: the check value
 * is rewritten bound, and from then on plain text and `enc1:` values are refused. Only after every row and value was
 * upgraded: a value still in an older form (a write failed, or one neither key opens) leaves it unsealed, tried again
 * on the next unlock. Best effort: a failure leaves everything readable as before.
 */
async function sealIfComplete(dek: CryptoKey, rowsBound: boolean): Promise<void> {
  if (isSealed()) {
    sealedThisSession = true;
    return;
  }
  if (!rowsBound || legacyKeys.size || legacyStores.size) return;
  try {
    await withRowsLock(async () => {
      const config = readConfig();
      if (!config || config.v !== 2 || key !== dek) return;
      if (config.check.startsWith(BOUND_PREFIX)) {
        sealedThisSession = true;
        return;
      }
      if (!(await keyStillCurrent())) return;
      if (sensitiveKeysInStorage().some(storageKey => isUnboundValue(localStorage.getItem(storageKey) ?? ''))) return;
      if (idb.isIndexedDbSupported()) {
        for (const store of Object.values(idb.LIST_STORES)) {
          if ((await idb.getAllRecords(store)).some(row => isUnboundValue(row.v))) return;
        }
      }
      const latestConfig = readConfig();
      if (!latestConfig || latestConfig.v !== 2 || key !== dek) return;
      const check = await encryptBound(dek, CHECK_TEXT, CHECK_CONTEXT);
      const finalConfig = readConfig();
      if (!finalConfig || finalConfig.v !== 2 || key !== dek || finalConfig.check !== latestConfig.check) return;
      const sealedConfig: PasscodeConfigV2 = { ...finalConfig, check };
      // Through rewriteAll, which every other change to the stored settings at unlock uses too.
      rewriteAll([], JSON.stringify(sealedConfig));
      sealedThisSession = true;
      legacyStores.clear();
      try { localStorage.setItem(DEK_IDB_FLAG_KEY, '1'); } catch { /* the flag is a hint */ }
    });
  } catch {
    /* not sealed this time: tried again on the next unlock */
  }
}

/**
 * After unlocking (or setting up protection), before the app loads: upgrades every IndexedDB row to the bound form,
 * then seals the device if nothing is left in the older forms. Best effort, tried again on the next unlock: until
 * sealed, values in the older forms stay readable as before.
 */
async function upgradeStoredData() {
  if (!key) return;
  const dek = key;
  let rowsBound = false;
  try {
    rowsBound = await upgradeRows(dek);
    // Rows under the old passcode key were rewritten under the data key.
    if (rowsBound) legacyStores.clear();
  } catch {
    // Still readable (the older forms pass through decryption until sealed); upgraded on a later unlock.
  }
  await sealIfComplete(dek, rowsBound);
}

/** Turns protection on: encrypts the student data with a new passcode. When a recovery key is given, it is set up too (see generateRecoveryKey). */
export async function enablePasscode(passcode: string, autoLockMinutes = 15, recoveryKey?: string) {
  if (passcode.length < MIN_PASSCODE_LENGTH) throw new Error(`Use at least ${MIN_PASSCODE_LENGTH} characters.`);
  if (isPasscodeEnabled()) throw new Error('Passcode protection is already on.');
  const { dek, kek, wrappedDek, salt, recovery } = await newWrappedKey(passcode, recoveryKey);
  const config: PasscodeConfigV2 = {
    v: 2, salt, iterations: ITERATIONS, check: await encryptWith(dek, CHECK_TEXT), wrappedDek, autoLockMinutes,
    ...(recovery ? { recoverySalt: recovery.salt, recoveryIterations: recovery.iterations, wrappedDekRecovery: recovery.wrappedDek } : {}),
  };
  const readStorage = () => sensitiveKeysInStorage().map(storageKey => [storageKey, localStorage.getItem(storageKey)] as [string, string | null]);
  const encrypted = await encodeCurrent(readStorage, (value, storageKey) => encryptBound(dek, value, valueContext(storageKey)), false);
  const plain = readStorage();
  rewriteAll(encrypted, JSON.stringify(config));
  key = dek;
  legacyKey = kek;
  removeStoredStudentLinkedPrefs();
  // Lists already in IndexedDB have no localStorage blob, so they are not in `plain`: keep their
  // in-memory values and re-encrypt their rows with the new key instead of dropping them.
  const listCache = [...cache].filter(([storageKey]) => isListKey(storageKey) && getListBackend(storageKey) === 'idb');
  cache.clear();
  knownRows.clear();
  plain.forEach(([storageKey, value]) => cache.set(storageKey, value));
  listCache.forEach(([storageKey, value]) => cache.set(storageKey, value));
  // Every IndexedDB row, loaded or not: plaintext rows are encrypted with the new data key. A row that is already
  // encrypted can't be read without the key it was written with, so it is left as it is (it was already unreadable).
  // If this stops part way, the rest stay plaintext and readable, and the next unlock encrypts them. The passcode
  // is on from here (the config is written), so a failure here must not be reported as the passcode not being set.
  let rowsBound = false;
  try {
    rowsBound = await upgradeRows(dek);
  } catch {
    /* the next unlock encrypts the rows left */
  }
  // Sealed straight away when every row and value was encrypted; otherwise on the unlock that finishes the job.
  await sealIfComplete(dek, rowsBound);
}

/** Checks the passcode for change/disable, without reloading the data the app is using. */
async function confirmPasscode(current: string, wrong: string) {
  const config = readConfig();
  if (!config) throw new Error('Passcode protection is off.');
  if (!key) {
    if (!(await unlock(current))) throw new Error(wrong);
  } else {
    if (isLockedOut('passcode')) {
      const remaining = Math.max(1, Math.ceil(getLockoutRemainingMs('passcode') / 1000));
      throw new Error(`Too many wrong attempts. Try again in ${remaining} seconds.`);
    }
    const ok = !!(await keyFor(current, config));
    recordAttempt('passcode', ok);
    if (!ok) throw new Error(wrong);
  }
}


/**
 * Changes the passcode. The data itself is not re-encrypted: the data key is re-wrapped under
 * the new passcode. Needs the current passcode. Lists that cannot be read are quarantined, not
 * a reason to refuse: they stay exactly as stored, stay marked unreadable, and are reported
 * in the return value (restoring a backup is the way to recover them). Readable lists convert.
 */
export async function changePasscode(current: string, next: string): Promise<{ quarantined: QuarantinedList[] }> {
  if (next.length < MIN_PASSCODE_LENGTH) throw new Error(`Use at least ${MIN_PASSCODE_LENGTH} characters.`);
  await confirmPasscode(current, 'The current passcode is wrong.');
  await ensureWrappedKey(current);
  // Values still stored under the old passcode key must be under the data key before it is
  // re-wrapped, or the new passcode could not open them. Damaged lists are skipped, not touched.
  await reencryptLegacyValues();
  const config = readConfig();
  if (!config || config.v !== 2 || !key) throw new Error('Passcode protection is off.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const newKek = await deriveKey(next, salt, ITERATIONS);
  const wrappedDek = await wrapDek(key, newKek);
  const nextConfig: PasscodeConfigV2 = { ...config, salt: b64(salt), iterations: ITERATIONS, wrappedDek };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
  legacyKey = newKek;
  return { quarantined: getQuarantinedLists() };
}

/**
 * Turns protection off: the student data is stored unencrypted again. Needs the passcode.
 *
 * Refused while any list can't be read: turning protection off deletes the passcode configuration, which holds
 * the only (wrapped) copy of the data key, so a damaged list's intact records could never be opened again.
 * Restoring a backup replaces the damaged list; protection can then be turned off.
 *
 * Order matters: the IndexedDB rows are made plaintext first, while the configuration is still stored. If that
 * stops part way (storage full, the app closed), protection is still on and every row, plaintext or encrypted,
 * still opens, so turning it off can simply be tried again. The configuration is removed only once no row is
 * left encrypted.
 */
export async function disablePasscode(current: string): Promise<{ quarantined: QuarantinedList[] }> {
  await confirmPasscode(current, 'The passcode is wrong.');
  await ensureWrappedKey(current);
  const damaged = getQuarantinedLists();
  if (damaged.length) {
    throw new Error(`Passcode protection can't be turned off while some data can't be read (${damaged.map(q => q.label).join(', ')}): turning it off would remove the only key to it. Restore a backup in Settings first, then turn protection off.`);
  }
  const toPlain = async (stored: string, context: string) => {
    if (!isEncryptedValue(stored)) return null;
    try {
      return await decryptAny(stored, context);
    } catch {
      throw new Error("Passcode protection can't be turned off: some saved data can't be opened with this passcode. Restore a backup in Settings first, then turn protection off.");
    }
  };
  // Unsealed before any row is made plain text: if this stops part way, the plain-text rows still open (protection is
  // still on until the settings are removed below), so turning it off can simply be tried again.
  await unseal();
  try {
    // Until no background write is pending, so none lands encrypted after the rows were made plaintext.
    for (let pass = 0; pass < 5; pass++) {
      // A save started just before this (or during the last pass) is waited for, not raced: without the wait the
      // passes could all finish while that one save was still encrypting, and turning protection off failed with
      // "Data is still being saved" although nothing was wrong. A failed save was already reported where it failed.
      await Promise.allSettled([...writing.values()]);
      await rewriteIdbRows(toPlain);
      if (writing.size === 0) break;
    }
    if (writing.size !== 0) throw new Error('Data is still being saved. Wait a moment, then try again.');
    // A last pass that removes the configuration while still holding the lock every tab's saves take: a save another
    // tab made since the passes above is made plaintext here, and one waiting for the lock then finds protection off
    // and refuses (keyStillCurrent), instead of leaving a row encrypted under a key nothing stores. This tab's own
    // saves made meanwhile are waiting for the rewrite (rowsRewrite) and run after it, with no key: plaintext.
    await rewriteIdbRows(toPlain, async () => {
      // The values in localStorage as they are stored now, not as this tab last read them: another tab may have saved
      // since. Nothing can be left encrypted once the configuration (the only copy of the key) is removed.
      const plain: [string, string][] = [];
      for (const storageKey of sensitiveKeysInStorage()) {
        const stored = localStorage.getItem(storageKey);
        // A value already known to be damaged stays as it is stored, as before: no key opens it.
        if (stored === null || !isEncryptedValue(stored) || undecryptable.has(storageKey)) continue;
        plain.push([storageKey, await toPlain(stored, valueContext(storageKey)) ?? stored]);
      }
      // From here to the end nothing awaits, so no save can start in between. A save or removal this tab made while
      // the rows were being rewritten is waiting (rowsRewrite) and newer than what is stored: its value (or null,
      // to remove it) is written in rewriteAll right here, and persistOnce only clears its cache entry afterwards.
      const pending = [...new Set([...writing.keys(), ...dirty])].filter(storageKey => !(isListKey(storageKey) && getListBackend(storageKey) === 'idb'));
      const values = new Map<string, string | null>(plain);
      for (const storageKey of pending) {
        if (undecryptable.has(storageKey)) continue;
        const value = cache.get(storageKey);
        if (value !== undefined) values.set(storageKey, value);
      }
      rewriteAll([...values], null);
      // cache.clear() below would drop the IndexedDB lists (they have no localStorage value to restore
      // from), so keep them; their rows are already plaintext.
      const listCache = [...cache].filter(([storageKey]) => isListKey(storageKey) && getListBackend(storageKey) === 'idb');
      key = null;
      legacyKey = null;
      sealedThisSession = false;
      legacyKeys.clear();
      legacyStores.clear();
      clearDekIdbFlag();
      cache.clear();
      knownRows.clear();
      listCache.forEach(([storageKey, value]) => cache.set(storageKey, value));
    });
  } catch (error) {
    // Failed before every row was plain text: seal again if none was made plain text yet (a refusal or a failed first
    // write), so the seal isn't left off until the next unlock. With plain-text rows stored it stays off, so they open
    // and turning protection off can be tried again.
    if (key && readConfig()) await sealIfComplete(key, true);
    throw error;
  }
  return { quarantined: [] };
}

/** Forgotten passcode: erases the student data on this device and turns protection off. */
export function eraseProtectedData() {
  sensitiveKeysInStorage().forEach(storageKey => localStorage.removeItem(storageKey));
  localStorage.removeItem(CONFIG_KEY);
  // The IndexedDB rows are cleared in the background; the marker makes the next load ignore them even
  // if the reload lands first (see hydrateLists in data-store.ts).
  try {
    localStorage.setItem(ERASED_KEY, new Date().toISOString());
  } catch {
    /* nothing stored */
  }
  void deleteAllListData().catch(() => {});
  key = null;
  legacyKey = null;
  sealedThisSession = false;
  legacyKeys.clear();
  legacyStores.clear();
  clearDekIdbFlag();
  cache.clear();
  knownRows.clear();
}

/** Whether a recovery key is set up for this device. */
export function hasRecoveryKey(): boolean {
  const config = readConfig();
  return !!config && config.v === 2 && !!config.wrappedDekRecovery;
}

/**
 * Sets up a recovery key for an install that already has a passcode (for example one
 * migrated from the v1 scheme on unlock). Returns the key to show the user once: it is
 * never stored and never displayed again after the setup screen is left.
 */
export async function createRecoveryKey(): Promise<string> {
  if (!isPasscodeEnabled() || !key) throw new Error('Passcode protection is off or the app is locked.');
  const config = readConfig();
  if (!config || config.v !== 2) throw new Error('Passcode protection needs to finish setting up. Lock the app and unlock it again, then try.');
  // The recovery key opens the data key only. Rows still under the passcode key of an older install (upgraded,
  // not saved since) would stay locked behind the passcode, and resetting the passcode with the recovery key
  // would then lose them for good: re-encrypt every such row under the data key first, loaded or not. Rows
  // neither key opens are damaged already and are left as they are.
  const dek = key;
  await upgradeRows(dek);
  legacyStores.clear();
  await reencryptLegacyValues();
  const recoveryKey = generateRecoveryKey();
  const normalized = normalizeRecoveryKey(recoveryKey)!;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const rkek = await deriveKey(normalized, salt, ITERATIONS);
  const nextConfig: PasscodeConfigV2 = {
    ...config, recoverySalt: b64(salt), recoveryIterations: ITERATIONS, wrappedDekRecovery: await wrapDek(dek, rkek),
  };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
  return recoveryKey;
}

/**
 * Unlocks with the recovery key, after the passcode is forgotten: true if the key is right
 * (the data is then decrypted into memory). Wrong recovery keys count against their own
 * lockout, so a forgotten passcode that was guessed at first does not block recovery, and
 * recovery guesses do not weaken the passcode lockout either. Values still stored under
 * the forgotten passcode key cannot be opened with the recovery key: they stay exactly as
 * stored, marked unreadable, until the passcode is remembered or a backup is restored.
 */
export async function unlockWithRecoveryKey(input: string): Promise<boolean> {
  const config = readConfig();
  if (!config) return true;
  if (config.v !== 2 || !config.wrappedDekRecovery || !config.recoverySalt) return false;
  // Locked out after repeated wrong recovery keys: fail immediately, without recording another failure.
  if (isLockedOut('recovery-key')) return false;
  const dek = await dekFromRecoveryKey(input, config);
  if (!dek) {
    recordAttempt('recovery-key', false);
    return false;
  }
  recordAttempt('recovery-key', true);
  recordAttempt('passcode', true);
  key = dek;
  legacyKey = null;
  await loadAndMigrateValues(null, dek, true, JSON.stringify(config));
  // Same as a passcode unlock: rows an earlier version left as plaintext in IndexedDB are
  // encrypted under the data key, so recovery does not leave them readable on disk.
  await upgradeStoredData();
  return true;
}

/**
 * Sets a new passcode with the recovery key, after the passcode is forgotten. The data key
 * does not change, so the data is not re-encrypted and the same recovery key keeps working.
 * Unlocks the app when locked. Lists that cannot be read stay exactly as stored, marked
 * unreadable, and are reported in the return value.
 */
export async function resetPasscodeWithRecoveryKey(recoveryKey: string, next: string): Promise<{ quarantined: QuarantinedList[] }> {
  if (next.length < MIN_PASSCODE_LENGTH) throw new Error(`Use at least ${MIN_PASSCODE_LENGTH} characters.`);
  const config = readConfig();
  if (!config) throw new Error('Passcode protection is off.');
  if (config.v !== 2 || !config.wrappedDekRecovery || !config.recoverySalt) throw new Error('No recovery key is set up for this device.');
  if (isLockedOut('recovery-key')) {
    const minutes = Math.ceil(getLockoutRemainingMs('recovery-key') / 60_000);
    throw new Error(`Too many wrong recovery keys. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`);
  }
  const dek = await dekFromRecoveryKey(recoveryKey, config);
  if (!dek) {
    recordAttempt('recovery-key', false);
    throw new Error('That recovery key is not right.');
  }
  recordAttempt('recovery-key', true);
  recordAttempt('passcode', true);
  // Unlock with the recovered data key when locked, so the app opens and the data is readable.
  if (!key) {
    key = dek;
    legacyKey = null;
    await loadAndMigrateValues(null, dek, true, JSON.stringify(config));
  } else {
    key = dek;
    legacyKey = null;
  }
  // Values still stored under the forgotten passcode key cannot be read without it: they stay
  // as stored (marked unreadable) and are reported, never written over.
  await reencryptLegacyValues();
  // reencryptLegacyValues covers values keyed under the old passcode; rows an earlier version
  // left as plaintext in IndexedDB are not keyed at all, so seal them under the data key too,
  // as a passcode unlock does.
  await upgradeStoredData();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const newKek = await deriveKey(next, salt, ITERATIONS);
  const wrappedDek = await wrapDek(dek, newKek);
  // Read again: upgradeStoredData may have just sealed the device, and writing back the settings read at the start
  // would take the seal off again.
  const latest = readConfig();
  if (!latest || latest.v !== 2) throw new Error('Passcode protection is off.');
  const nextConfig: PasscodeConfigV2 = { ...latest, salt: b64(salt), iterations: ITERATIONS, wrappedDek };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
  legacyKey = newKek;
  return { quarantined: getQuarantinedLists() };
}

let lockingPromise: Promise<void> | null = null;

/** Locks the app: waits for pending writes, then reloads, which clears the data and key from memory. */
export async function lockNow() {
  if (lockingPromise) return lockingPromise;
  lockingPromise = (async () => {
    try {
      await flushWrites();
    } catch {
      // A failed write was already reported; reloading loses nothing more than the failed write did.
    }
    // If a newer Service Worker is waiting and this is the only open tab, promote it before reloading
    // so the lock screen lands directly on the new version without disrupting another tab. The wait
    // is bounded (activateForLock gives up after two attempts and two re-checks), and the reload
    // happens either way, so the data always ends up locked even if the update never takes control.
    await activateWaitingUpdateBeforeReload();
    window.location.reload();
  })();
  try {
    await lockingPromise;
  } finally {
    lockingPromise = null;
  }
}

// ---- Password-protected files (backups) ----

export interface PasswordProtected { v: 1; salt: string; iterations: number; data: string }

/** Encrypts text with a password (same scheme as the passcode: PBKDF2-SHA-256 key, AES-256-GCM). */
export async function encryptWithPassword(text: string, password: string): Promise<PasswordProtected> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await deriveKey(password, salt, ITERATIONS);
  return { v: 1, salt: b64(salt), iterations: ITERATIONS, data: await encryptWith(k, text) };
}

/** Decrypts text encrypted with encryptWithPassword; throws if the password is wrong or the data damaged. */
export async function decryptWithPassword(payload: PasswordProtected, password: string): Promise<string> {
  if (!Number.isInteger(payload.iterations) || payload.iterations < 1 || payload.iterations > MAX_BACKUP_ITERATIONS) {
    throw new Error('This backup file is damaged or was not written by this app.');
  }
  const k = await deriveKey(password, unb64(payload.salt), payload.iterations);
  return decryptWith(k, payload.data);
}
