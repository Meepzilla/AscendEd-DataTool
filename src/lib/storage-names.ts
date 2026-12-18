// The names the app stores data under on the device: localStorage keys start with "tallymetrics_", the IndexedDB
// database is "tallymetrics", and the cross-tab channels and locks are named "tallymetrics…".
//
// Before 5.9.4 they were "ascended_", "ascended-datatool" and "ascended…". 5.9.4 to 5.10.2 used either set, a
// device switching once when its data moved. From 5.11.0 the app only uses the current names: a device still
// holding data under the old ones has it moved before the app starts (storage-name-migration.ts and
// StorageNamesGate), and the app waits for that move rather than running on the old names.
//
// The encryption's additional data (secure-store.ts) still names each value's place in storage by its old key, so
// encrypted values moved without being decrypted or re-encrypted, and keep opening: see legacyStorageName.

export const LEGACY_KEY_PREFIX = 'ascended_';
export const CURRENT_KEY_PREFIX = 'tallymetrics_';
/** Set to '1' once the device's data is under the current names (or it never had any under the old ones). */
export const NAMES_FLAG_KEY = 'tallymetrics_storage_names_v1';

export const LEGACY_DB_NAME = 'ascended-datatool';
export const CURRENT_DB_NAME = 'tallymetrics';

/** Whether this device's data is recorded as moved to the current names (read from storage now, not cached). */
export function deviceUsesCurrentNames(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(NAMES_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

/** The start of every localStorage key the app uses. */
export const KEY_PREFIX: string = CURRENT_KEY_PREFIX;
/** The IndexedDB database the app uses. */
export const DB_NAME: string = CURRENT_DB_NAME;
/** The start of the BroadcastChannel and Web Lock names the app uses. */
export const CROSS_TAB_PREFIX: string = 'tallymetrics';

/** A localStorage key the app uses: KEY_PREFIX + name. */
export const storageKey = (name: string) => `${KEY_PREFIX}${name}`;

/**
 * Whether a localStorage key belongs to the app. Keys under the old names count too, so Delete All Data also removes
 * any a device still holds.
 */
export const isAppStorageKey = (key: string) =>
  key.startsWith(LEGACY_KEY_PREFIX) || key.startsWith(CURRENT_KEY_PREFIX)
  || key.startsWith(`__${LEGACY_KEY_PREFIX}`) || key.startsWith(`__${CURRENT_KEY_PREFIX}`);

/**
 * A key under the old names, as stored before 5.9.4 (a key already in the old form is returned as it is). The
 * encryption binds each value to this name, so it must never change.
 */
export function legacyStorageName(key: string): string {
  if (key.startsWith(CURRENT_KEY_PREFIX)) return LEGACY_KEY_PREFIX + key.slice(CURRENT_KEY_PREFIX.length);
  if (key.startsWith(`__${CURRENT_KEY_PREFIX}`)) return `__${LEGACY_KEY_PREFIX}` + key.slice(CURRENT_KEY_PREFIX.length + 2);
  return key;
}

/** A key under the current names (a key already in the current form is returned as it is). */
export function currentStorageName(key: string): string {
  if (key.startsWith(LEGACY_KEY_PREFIX)) return CURRENT_KEY_PREFIX + key.slice(LEGACY_KEY_PREFIX.length);
  if (key.startsWith(`__${LEGACY_KEY_PREFIX}`)) return `__${CURRENT_KEY_PREFIX}` + key.slice(LEGACY_KEY_PREFIX.length + 2);
  return key;
}
