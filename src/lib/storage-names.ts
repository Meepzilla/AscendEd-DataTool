// The names the app stores data under on the device.
//
// Before 5.9.4 every localStorage key started with "ascended_", the IndexedDB database was "ascended-datatool",
// and the cross-tab channels and locks were named "ascended…". From 5.9.4 they are "tallymetrics…". A device
// switches once, as a whole, and NAMES_FLAG_KEY records that it has:
// - A device with nothing stored under the old names (a new install) switches straight away, before the page
//   first paints (STORAGE_NAMES_SCRIPT, inline in the root layout).
// - A device with data moves it in storage-name-migration.ts, only while no other Tallymetrics tab is open, then
//   reloads. Until then it keeps using the old names, so it never mixes the two.
// Which names this page uses is decided once, when this module loads, and never changes while the page is open.
//
// The encryption's additional data (secure-store.ts) still names each value's place in storage by its old key, so
// encrypted values move without being decrypted or re-encrypted: see legacyStorageName.

export const LEGACY_KEY_PREFIX = 'ascended_';
export const CURRENT_KEY_PREFIX = 'tallymetrics_';
/** Set to '1' once the device uses the current names. It is named the same either way. */
export const NAMES_FLAG_KEY = 'tallymetrics_storage_names_v1';

export const LEGACY_DB_NAME = 'ascended-datatool';
export const CURRENT_DB_NAME = 'tallymetrics';

/** Whether this device has switched to the current names (read from storage now, not cached). */
export function deviceUsesCurrentNames(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(NAMES_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

/** Whether this page uses the current names: decided when the page loaded. */
export const USES_CURRENT_NAMES = typeof window !== 'undefined' && deviceUsesCurrentNames();

/** The start of every localStorage key this page uses. */
export const KEY_PREFIX: string = USES_CURRENT_NAMES ? CURRENT_KEY_PREFIX : LEGACY_KEY_PREFIX;
/** The IndexedDB database this page uses. */
export const DB_NAME: string = USES_CURRENT_NAMES ? CURRENT_DB_NAME : LEGACY_DB_NAME;
/** The start of the BroadcastChannel and Web Lock names this page uses (shared with tabs on the same names). */
export const CROSS_TAB_PREFIX: string = USES_CURRENT_NAMES ? 'tallymetrics' : 'ascended';

/** A localStorage key this page uses: KEY_PREFIX + name. */
export const storageKey = (name: string) => `${KEY_PREFIX}${name}`;

/** Whether a localStorage key belongs to the app, under either set of names. */
export const isAppStorageKey = (key: string) =>
  key.startsWith(LEGACY_KEY_PREFIX) || key.startsWith(CURRENT_KEY_PREFIX)
  || key.startsWith(`__${LEGACY_KEY_PREFIX}`) || key.startsWith(`__${CURRENT_KEY_PREFIX}`);

/** A key under the old names, as stored before 5.9.4 (a key already in the old form is returned as it is). */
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

/**
 * Runs inline before the page first paints. A device with nothing stored under the old names switches to the current
 * ones straight away; a device that has data under them keeps them until storage-name-migration.ts moves it.
 * Self-contained (it is serialized into the page), so it repeats the names above.
 */
export function switchNewDeviceToCurrentNames() {
  try {
    const ls = window.localStorage;
    if (ls.getItem('tallymetrics_storage_names_v1') === '1') return;
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (key && (key.indexOf('ascended_') === 0 || key.indexOf('__ascended_') === 0)) return;
    }
    ls.setItem('tallymetrics_storage_names_v1', '1');
  } catch {
    // Storage unavailable: the old names are kept, which is always safe.
  }
}

export const STORAGE_NAMES_SCRIPT = `(${switchNewDeviceToCurrentNames.toString()})()`;
