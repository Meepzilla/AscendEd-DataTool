// Moves a device's stored data from the names used before 5.9.4 ("ascended_…" keys, the "ascended-datatool"
// database) to the current ones ("tallymetrics_…", "tallymetrics"). See storage-names.ts.
//
// It runs before the app starts (StorageNamesGate), and only while no other Tallymetrics tab or window is open: a tab
// still on an earlier version keeps writing under the old names until it reloads, and its writes would be lost if the
// data moved under it. Every value is copied as it is stored (encrypted values are never decrypted, so a device locked
// with a passcode moves too) and read back. Only once everything is copied is the move recorded; then the old copies
// are removed and the page reloads. If anything fails, everything copied so far is removed again and the data stays
// under the old names, untouched, to try again. The app doesn't start on the current names until the move is done.

import * as idb from './indexed-db-store';
import {
  CURRENT_DB_NAME, LEGACY_DB_NAME, LEGACY_KEY_PREFIX, NAMES_FLAG_KEY, currentStorageName, deviceUsesCurrentNames,
} from './storage-names';

/** The one stored value that holds storage keys inside it: which lists have moved to IndexedDB, by key. */
const LIST_MIGRATION_FLAGS_KEY = `${LEGACY_KEY_PREFIX}idb_migrated_v1`;

export type StorageNamesOutcome =
  /** Already on the current names (or nothing was ever stored under the old ones), with nothing left to move. */
  | 'current'
  /** Moved to the current names (or moved leftovers): the page must reload to use them. */
  | 'moved'
  /** Not moved, because another Tallymetrics tab or window may be open. */
  | 'not-alone'
  /** Not moved, because a copy failed; the data is still under the old names and nothing was lost. */
  | 'failed';

/** The localStorage keys stored under the old names. */
export function legacyStorageKeys(): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith(LEGACY_KEY_PREFIX) || key.startsWith(`__${LEGACY_KEY_PREFIX}`))) keys.push(key);
    }
  } catch {
    // Storage unavailable: there is nothing to move.
  }
  return keys;
}

/** A value as it is stored under its current key: unchanged, except the one value that names other keys. */
function valueForCurrentName(legacyKey: string, value: string): string {
  if (legacyKey !== LIST_MIGRATION_FLAGS_KEY) return value;
  try {
    const flags = JSON.parse(value) as Record<string, unknown>;
    if (!flags || typeof flags !== 'object' || Array.isArray(flags)) return value;
    return JSON.stringify(Object.fromEntries(Object.entries(flags).map(([key, flag]) => [currentStorageName(key), flag])));
  } catch {
    return value;
  }
}

/** Stores a value and reads it back; throws if it didn't stick (storage full or unavailable). */
function writeVerified(key: string, value: string) {
  localStorage.setItem(key, value);
  if (localStorage.getItem(key) !== value) throw new Error(`${key} was not stored`);
}

async function legacyDatabaseExists(): Promise<boolean> {
  return idb.isIndexedDbSupported() && await idb.databaseExists(LEGACY_DB_NAME);
}

/**
 * Moves this device to the current storage names if it isn't on them yet, or moves anything a crash or an older tab
 * left under the old names. `isAlone` must say whether this is the only Tallymetrics tab or window open.
 */
export async function moveToCurrentNames(isAlone: () => Promise<boolean>): Promise<StorageNamesOutcome> {
  const keys = legacyStorageKeys();
  const hasDatabase = await legacyDatabaseExists();

  if (deviceUsesCurrentNames()) {
    if (!keys.length && !hasDatabase) return 'current';
    // The data is already under the current names: leftovers wait for a launch with no other tab open.
    if (!(await isAlone())) return 'current';
    return moveLeftovers(keys, hasDatabase);
  }

  // Nothing under the old names: a new device, or one cleared. Recorded, so later launches skip the database check.
  if (!keys.length && !hasDatabase) {
    try { localStorage.setItem(NAMES_FLAG_KEY, '1'); } catch { /* checked again next time */ }
    return 'current';
  }

  if (!(await isAlone())) return 'not-alone';
  const written: string[] = [];
  let databaseCopied = false;
  try {
    if (hasDatabase) {
      await idb.copyDatabase(LEGACY_DB_NAME, CURRENT_DB_NAME);
      databaseCopied = true;
    }
    for (const key of keys) {
      const value = localStorage.getItem(key);
      if (value === null) continue;
      const target = currentStorageName(key);
      writeVerified(target, valueForCurrentName(key, value));
      written.push(target);
    }
    writeVerified(NAMES_FLAG_KEY, '1');
  } catch {
    for (const key of written) {
      try { localStorage.removeItem(key); } catch { /* best effort */ }
    }
    try { localStorage.removeItem(NAMES_FLAG_KEY); } catch { /* best effort */ }
    if (databaseCopied || hasDatabase) await idb.deleteDatabase(CURRENT_DB_NAME);
    return 'failed';
  }

  // Switched: nothing reads the old copies now.
  for (const key of keys) {
    try { localStorage.removeItem(key); } catch { /* removed next time */ }
  }
  if (hasDatabase) await idb.deleteDatabase(LEGACY_DB_NAME);
  return 'moved';
}

/**
 * On a device already on the current names: a value only under its old name (an older tab saved it after the move, or
 * the move was interrupted before the old copies were removed) is moved; where both exist the current one is kept.
 */
function moveLeftovers(keys: string[], hasDatabase: boolean): Promise<StorageNamesOutcome> {
  let moved = false;
  for (const key of keys) {
    try {
      const value = localStorage.getItem(key);
      const target = currentStorageName(key);
      if (value !== null && localStorage.getItem(target) === null) {
        writeVerified(target, valueForCurrentName(key, value));
        moved = true;
      }
      localStorage.removeItem(key);
    } catch {
      // Left under the old name; tried again next time.
    }
  }
  // The database was copied before the switch was recorded, so the old one is only a leftover.
  const deleted = hasDatabase ? idb.deleteDatabase(LEGACY_DB_NAME) : Promise.resolve(true);
  return deleted.then(() => (moved ? 'moved' : 'current'));
}
