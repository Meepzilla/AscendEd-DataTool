// Moves a device's stored data from the names used before 5.9.4 ("ascended_…" keys, the "ascended-datatool"
// database) to the current ones ("tallymetrics_…", "tallymetrics"). See storage-names.ts.
//
// It runs before the app starts (StorageNamesGate), and only while no other Tallymetrics tab or window is open: a tab
// still on an earlier version keeps writing under the old names until it reloads, and its writes would be lost if the
// data moved under it. Every value is copied as it is stored (encrypted values are never decrypted, so a device locked
// with a passcode moves too) and read back. Only once everything is copied is the move recorded; then the old copies
// are removed and the page reloads. If anything fails, everything copied so far is removed again and the data stays
// under the old names, untouched, to try again. The app doesn't start on the current names until the move is done.
//
// Copying every value before removing any doubles what localStorage holds for a moment, which a device near its quota
// can't fit. When that copy runs out of room it is undone and the values move one at a time instead (each copied, read
// back, then its old copy removed), so the device never needs more than one extra value's room. If that fails too,
// every value moved is put back under its old name.

import * as idb from './indexed-db-store';
import { isQuotaError } from './storage-failure';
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

  if (deviceUsesCurrentNames()) {
    // Already moved: the old database can only be a leftover, so failing to check for it (IndexedDB briefly
    // unavailable) must never stop the app; it is looked for again next launch.
    const hasDatabase = await legacyDatabaseExists().catch(() => false);
    if (!keys.length && !hasDatabase) return 'current';
    // The data is already under the current names: leftovers wait for a launch with no other tab open.
    if (!(await isAlone())) return 'current';
    return moveLeftovers(keys, hasDatabase);
  }

  const hasDatabase = await legacyDatabaseExists();

  // Nothing under the old names: a new device, or one cleared. Recorded, so later launches skip the database check.
  if (!keys.length && !hasDatabase) {
    try { localStorage.setItem(NAMES_FLAG_KEY, '1'); } catch { /* checked again next time */ }
    return 'current';
  }

  if (!(await isAlone())) return 'not-alone';
  if (hasDatabase) {
    try {
      await idb.copyDatabase(LEGACY_DB_NAME, CURRENT_DB_NAME);
    } catch {
      await idb.deleteDatabase(CURRENT_DB_NAME);
      return 'failed';
    }
  }

  let moved: boolean;
  try {
    copyAllKeys(keys);
    moved = true;
  } catch (error) {
    moved = isQuotaError(error) && moveKeysOneByOne(keys);
  }
  if (!moved) {
    if (hasDatabase) await idb.deleteDatabase(CURRENT_DB_NAME);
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
 * Copies every value to its current name and records the move, keeping the old copies. Throws if any copy fails,
 * after removing every copy it made (the old names are left exactly as they were).
 */
function copyAllKeys(keys: string[]) {
  const written: string[] = [];
  try {
    for (const key of keys) {
      const value = localStorage.getItem(key);
      if (value === null) continue;
      const target = currentStorageName(key);
      writeVerified(target, valueForCurrentName(key, value));
      written.push(target);
    }
    writeVerified(NAMES_FLAG_KEY, '1');
  } catch (error) {
    for (const key of written) {
      try { localStorage.removeItem(key); } catch { /* best effort */ }
    }
    try { localStorage.removeItem(NAMES_FLAG_KEY); } catch { /* best effort */ }
    throw error;
  }
}

/**
 * For a device too full to hold two copies: moves each value in turn (copied, read back, then the old copy removed),
 * then records the move. Returns false, with every value moved put back under its old name, if any step fails. A
 * launch interrupted partway leaves each value under one name or the other, never neither: without the move recorded
 * the app doesn't start, and the next launch moves the rest.
 */
function moveKeysOneByOne(keys: string[]): boolean {
  const moved: { key: string; value: string; target: string }[] = [];
  // Smallest values first: the settings and flags move before the large list values, so a value too large to fit
  // is reached last (and everything is put back).
  const size = (key: string) => localStorage.getItem(key)?.length ?? 0;
  const bySize = [...keys].sort((a, b) => size(a) - size(b));
  try {
    for (const key of bySize) {
      const value = localStorage.getItem(key);
      if (value === null) continue;
      const target = currentStorageName(key);
      writeVerified(target, valueForCurrentName(key, value));
      moved.push({ key, value, target });
      localStorage.removeItem(key);
    }
    writeVerified(NAMES_FLAG_KEY, '1');
    return true;
  } catch {
    try { localStorage.removeItem(NAMES_FLAG_KEY); } catch { /* best effort */ }
    // Back in reverse order, each old copy restored before its new one is removed.
    for (const { key, value, target } of moved.reverse()) {
      try {
        writeVerified(key, value);
        localStorage.removeItem(target);
      } catch { /* left under its current name (never neither); the next launch keeps it there */ }
    }
    return false;
  }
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

/**
 * The values under the old names, exactly as stored (encrypted ones stay encrypted), as a file the person can keep
 * when the move can't finish (storage full): a copy of their data off the device before they free space. Nothing is
 * read through the app or written back.
 */
export function legacyDataCopy(now = new Date()): { fileName: string; text: string } {
  const values: Record<string, string> = {};
  for (const key of legacyStorageKeys()) {
    const value = localStorage.getItem(key);
    if (value !== null) values[key] = value;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return {
    fileName: `Tallymetrics-device-copy_${stamp}.json`,
    text: JSON.stringify({ format: 'tallymetrics-device-copy', version: 1, savedAt: now.toISOString(), localStorage: values }),
  };
}
