import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  A, C, CONFIG_KEY, CT, D, G, LIST_KEYS, MIGRATION_FLAG_KEY, PASSCODE, S, SECRETS, T, X,
  allRows, b64, decryptBoundRaw, deriveKek, encryptBoundRaw, encryptEnc1Raw, everythingAtRest, flipBit, hex, importDek,
  newDevice, otherTab, protectedDevice, readConfig, reload, reloadUnlocked, rowContext, sharedLocks, snapshot, unwrapRawDek, useDevice,
  valueContext,
  type Device, type StoredConfig,
} from './harness';

// Attacks on student data at rest, by someone who can read and write the browser's storage directly (dev tools on the
// device while the app is locked, or a copy of the browser profile), with passcode protection on. They must never read
// student data, and nothing they put in storage may be accepted as genuine data or cause the app to write over the
// real data.

const PROTECTED_LOCAL_KEYS = [G, A, C, CT, D];

afterEach(() => { vi.unstubAllGlobals(); });

async function rawDataKey(device: Device): Promise<Uint8Array> {
  const config = readConfig(device);
  return unwrapRawDek(config.wrappedDek, await deriveKek(PASSCODE, config.salt, config.iterations));
}

describe('what is stored at rest with protection on', () => {
  it('holds no student data, passcode, recovery key or data key in readable form, anywhere', async () => {
    const { device, recoveryKey } = await protectedDevice();
    const atRest = await everythingAtRest(device);
    const rawDek = await rawDataKey(device);
    const forbidden = [
      ...Object.values(SECRETS),
      'Ben Second', // a second student, without notes
      PASSCODE,
      recoveryKey!, recoveryKey!.replace(/-/g, ''), recoveryKey!.toLowerCase(),
      b64(rawDek), b64(rawDek).replace(/=+$/, ''), hex(rawDek), String.fromCharCode(...rawDek),
      b64(rawDek).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
    ];
    for (const secret of forbidden) {
      for (const { where, value } of atRest) expect(value.includes(secret), `${JSON.stringify(secret.slice(0, 24))} in ${where}`).toBe(false);
    }
  }, 60000);

  it('stores every student-data value and row encrypted and bound to its place, and the student-linked preferences not at all', async () => {
    const { device } = await protectedDevice();
    for (const key of PROTECTED_LOCAL_KEYS) expect(device.storage.getItem(key)!.startsWith('enc2:'), key).toBe(true);
    const rows = await allRows(device);
    expect(rows.students).toHaveLength(2);
    expect(rows.sessions).toHaveLength(2);
    for (const row of [...rows.students, ...rows.sessions, ...rows.goalTemplates]) expect(row.v.startsWith('enc2:'), row.k).toBe(true);
    // The old blobs were moved into IndexedDB and are gone from localStorage.
    for (const key of [S, T, X]) expect(device.storage.getItem(key)).toBeNull();
    expect(device.storage.getItem('tallymetrics_report_student')).toBeNull();
    expect(device.storage.getItem('tallymetrics_open_student')).toBeNull();
    // Every value is AES-GCM under the data key with its place as additional data (checked independently).
    const dek = await importDek(await rawDataKey(device));
    expect(await decryptBoundRaw(dek, rows.students[0].v, rowContext('students', rows.students[0].k))).toContain(SECRETS.studentName);
    expect(await decryptBoundRaw(dek, device.storage.getItem(D)!, valueContext(D))).toContain(SECRETS.draftNote);
  }, 60000);

  it('stores only the salt, iteration count, wrapped keys and check value in the passcode settings', async () => {
    const { device } = await protectedDevice();
    const config = readConfig(device);
    expect(Object.keys(config).sort()).toEqual(
      ['autoLockMinutes', 'check', 'iterations', 'recoveryIterations', 'recoverySalt', 'salt', 'v', 'wrappedDek', 'wrappedDekRecovery'].sort(),
    );
    expect(config.check.startsWith('enc2:')).toBe(true); // sealed
    expect(config.wrappedDek.startsWith('enc1:')).toBe(true);
    // A wrapped 256-bit key: 12-byte IV + 32-byte key + 16-byte tag, nothing else.
    expect((atob(config.wrappedDek.slice(5))).length).toBe(60);
    expect((atob(config.wrappedDekRecovery!.slice(5))).length).toBe(60);
  }, 60000);

  it('while locked, the app itself reads nothing and writes nothing', async () => {
    const { device } = await protectedDevice();
    await reload(device);
    const before = await snapshot(device);
    expect(device.store.isUnlocked()).toBe(false);
    for (const key of [S, T, X, ...PROTECTED_LOCAL_KEYS]) expect(device.store.getItem(key), key).toBeNull();
    expect(() => device.store.setItem(G, '[]')).toThrow('Locked');
    expect(() => device.store.removeItem(D)).toThrow('Locked');
    await expect(device.store.setItemAsync(S, '[]')).rejects.toThrow('Locked');
    await expect(device.store.encryptStoredValue(S, '{}', 's1')).rejects.toThrow('Locked');
    await expect(device.store.decryptStoredValue(D, device.storage.getItem(D)!)).rejects.toThrow();
    await expect(device.store.readDurableList(S)).resolves.toBeUndefined();
    expect(device.store.isUnlocked()).toBe(false);
    expect(await snapshot(device)).toEqual(before);
  }, 60000);
});

/** Applies `tamper` to the stored data, reloads and unlocks with the right passcode, and returns the device. */
async function afterTamper(tamper: (device: Device) => Promise<void> | void) {
  const { device } = await protectedDevice();
  await tamper(device);
  const before = await snapshot(device);
  await reloadUnlocked(device);
  return { device, before };
}

describe('tampering with encrypted student data', () => {
  const rowCases: [string, (device: Device) => Promise<void>][] = [
    ['a bit flipped in the ciphertext', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...row, v: flipBit(row.v) }]);
    }],
    ['a bit flipped in the authentication tag', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...row, v: flipBit(row.v, 1) }]);
    }],
    ['a bit flipped in the IV', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...row, v: flipBit(row.v, atob(row.v.slice(5)).length) }]);
    }],
    ['the value cut short', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...row, v: row.v.slice(0, 30) }]);
    }],
    ['the value not base64 at all', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...row, v: 'enc2:!!not base64!!' }]);
    }],
    ['the row renamed to another id', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.updateStoreRecords('students', [{ ...row, k: 's9' }], [row.k]);
    }],
    ['another student\'s row value copied over it', async device => {
      const [first, second] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...second, v: first.v }]);
    }],
    ['a student row with the same id moved into the sessions store', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('sessions', [{ ...row, k: 's1' }]);
      // The sessions store now has a row whose id is a student's: the context (store) differs, so it doesn't open.
    }],
    ['an encrypted localStorage value (the draft) put in place of a row', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...row, v: device.storage.getItem(D)! }]);
    }],
    ['the earlier unbound form, made under the passcode-derived key (a downgrade only the passcode could make)', async device => {
      const config = readConfig(device);
      const kek = await deriveKek(PASSCODE, config.salt, config.iterations);
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...row, v: await encryptEnc1Raw(kek, '{"id":"s1","name":"Forged"}') }]);
    }],
    ['plain text put in place of the row (a downgrade to no encryption)', async device => {
      const [row] = await device.idb.getAllRecords('students');
      await device.idb.putRecords('students', [{ ...row, v: '{"id":"s1","name":"Forged"}' }]);
    }],
  ];

  it.each(rowCases)('a list row with %s is refused, left exactly as stored, and never written over', async (_name, tamper) => {
    const { device, before } = await afterTamper(tamper);
    const damagedStore = (await allRows(device)).sessions.some(r => r.k === 's1') ? X : S;
    expect(device.store.isUndecryptable(damagedStore)).toBe(true);
    expect(device.dataStore.readList(damagedStore)).toBeUndefined();
    expect(device.store.getItem(damagedStore) ?? '').not.toContain('Forged');
    // Unlocking (which upgrades and seals) and loading the lists changed nothing stored.
    expect(await snapshot(device)).toEqual(before);
    // Turning protection off is refused rather than removing the only key to the intact rows.
    await expect(device.store.disablePasscode(PASSCODE)).rejects.toThrow(/can't be read/);
    expect(await snapshot(device)).toEqual(before);
    // Only the damaged list is affected.
    const other = damagedStore === S ? X : S;
    expect(device.dataStore.readList(other)).toBeDefined();
  }, 60000);

  const localCases: [string, (device: Device) => Promise<void> | void][] = [
    ['a bit flipped', device => { device.storage.setItem(G, flipBit(device.storage.getItem(G)!)); }],
    ['the ABC lists value copied over it', device => { device.storage.setItem(G, device.storage.getItem(A)!); }],
    ['a list row copied over it', async device => { device.storage.setItem(G, (await device.idb.getAllRecords('students'))[0].v); }],
    ['plain text put in its place', device => { device.storage.setItem(G, JSON.stringify([{ id: 'g9', name: 'Forged', studentIds: [] }])); }],
    ['the earlier unbound form with random bytes', device => { device.storage.setItem(G, `enc1:${b64(crypto.getRandomValues(new Uint8Array(60)))}`); }],
  ];

  it.each(localCases)('the student groups value with %s is refused, shown as none, and not written over by a save', async (_name, tamper) => {
    const { device, before } = await afterTamper(tamper);
    const groups = await import('../../student-groups');
    expect(device.store.isUndecryptable(G)).toBe(true);
    expect(groups.isStudentGroupsDamaged('u')).toBe(true);
    expect(groups.getStudentGroups('u')).toEqual([]);
    expect(() => groups.saveStudentGroups('u', [{ id: 'g2', name: 'New', studentIds: [] }])).toThrow(/could not be read/);
    await device.store.flushWrites();
    expect(await snapshot(device)).toEqual(before);
    // The other protected values still open.
    expect(device.store.getItem(A)).toContain(SECRETS.abcText);
  }, 60000);

  it('a row encrypted for another place cannot be made to open by renaming it back in another store', async () => {
    // An attacker who moves every row of one list into another store with the same ids gets nothing that opens.
    const { device, before } = await afterTamper(async d => {
      const sessions = await d.idb.getAllRecords('sessions');
      await d.idb.clearStore('sessions');
      await d.idb.putRecords('goalTemplates', sessions);
    });
    expect(device.store.isUndecryptable(T)).toBe(true);
    expect(device.store.getItem(T)).not.toContain(SECRETS.sessionNote);
    // The rows are as stored (only the record-count hint follows the now-empty sessions store).
    expect(await allRows(device)).toEqual(before.rows);
  }, 60000);

  it('a value forged with a guessed key, bound to the right place, is refused', async () => {
    const { device, before } = await afterTamper(async d => {
      const guess = await importDek(crypto.getRandomValues(new Uint8Array(32)));
      const [row] = await d.idb.getAllRecords('students');
      await d.idb.putRecords('students', [{ ...row, v: await encryptBoundRaw(guess, '{"id":"s1","name":"Forged"}', rowContext('students', row.k)) }]);
      d.storage.setItem(D, await encryptBoundRaw(guess, '{"students":{}}', valueContext(D)));
    });
    expect(device.store.isUndecryptable(S)).toBe(true);
    expect(device.store.isUndecryptable(D)).toBe(true);
    expect(await snapshot(device)).toEqual(before);
  }, 60000);
});

describe('tampering with the passcode settings', () => {
  type Mutation = (config: StoredConfig, device: Device) => Promise<StoredConfig | string> | StoredConfig | string;
  const cases: [string, Mutation][] = [
    ['the iteration count lowered to 1', c => ({ ...c, iterations: 1 })],
    ['the iteration count lowered by one', c => ({ ...c, iterations: c.iterations - 1 })],
    ['the iteration count raised to the ceiling', c => ({ ...c, iterations: 5_000_000 })],
    ['the iteration count zero', c => ({ ...c, iterations: 0 })],
    ['the iteration count negative', c => ({ ...c, iterations: -600_000 })],
    ['the iteration count huge', c => ({ ...c, iterations: 1e12 })],
    ['the iteration count a string', c => ({ ...c, iterations: '600000' as unknown as number })],
    ['the iteration count fractional', c => ({ ...c, iterations: 600_000.5 })],
    ['the salt replaced', c => ({ ...c, salt: b64(crypto.getRandomValues(new Uint8Array(16))) })],
    ['the salt emptied', c => ({ ...c, salt: '' })],
    ['the salt not base64', c => ({ ...c, salt: '%%%' })],
    ['the wrapped data key with a bit flipped', c => ({ ...c, wrappedDek: flipBit(c.wrappedDek) })],
    ['the wrapped data key replaced by the recovery-wrapped one', c => ({ ...c, wrappedDek: c.wrappedDekRecovery! })],
    ['the wrapped data key missing', c => { const { wrappedDek: _gone, ...rest } = c; void _gone; return rest as StoredConfig; }],
    ['the check value missing', c => { const { check: _gone, ...rest } = c; void _gone; return rest as StoredConfig; }],
    ['the check value with a bit flipped', c => ({ ...c, check: flipBit(c.check) })],
    ['the check value downgraded to the earlier unbound form', c => ({ ...c, check: `enc1:${c.check.slice(5)}` })],
    ['the version changed to 1 (the old scheme)', c => ({ ...c, v: 1 })],
    ['the version changed to 3', c => ({ ...c, v: 3 })],
    ['every field emptied', () => ({}) as StoredConfig],
  ];

  it.each(cases)('with %s, the right passcode opens nothing, and nothing stored changes', async (_name, mutate) => {
    const { device } = await protectedDevice();
    const original = device.storage.getItem(CONFIG_KEY)!;
    const mutated = await mutate(readConfig(device), device);
    device.storage.setItem(CONFIG_KEY, typeof mutated === 'string' ? mutated : JSON.stringify(mutated));
    await reload(device);
    const before = await snapshot(device);
    const opened = await device.store.unlock(PASSCODE).catch((error: Error) => {
      expect(error.name).toBe('DamagedPasscodeSettingsError');
      return false;
    });
    expect(opened).toBe(false);
    expect(device.store.isUnlocked()).toBe(false);
    for (const key of [G, D]) expect(device.store.getItem(key)).toBeNull();
    // Nothing written: not the data, not the settings (only the failed-attempt count may change).
    const after = await snapshot(device);
    after.local.delete('tallymetrics_attempt_lockout_v1_passcode');
    before.local.delete('tallymetrics_attempt_lockout_v1_passcode');
    expect(after).toEqual(before);
    // Put back as it was, the passcode opens everything again: nothing was lost.
    device.storage.setItem(CONFIG_KEY, original);
    device.storage.removeItem('tallymetrics_attempt_lockout_v1_passcode');
    await reloadUnlocked(device);
    expect(device.store.getQuarantinedLists()).toEqual([]);
    expect(device.store.getItem(S)).toContain(SECRETS.studentName);
  }, 60000);

  it('a passcode setup copied from another device (the attacker knows its passcode) opens the app but none of the data, and changes nothing', async () => {
    const { device } = await protectedDevice();
    const original = device.storage.getItem(CONFIG_KEY)!;
    // The attacker sets protection up on a device of their own and copies its settings over the victim's.
    const theirs = await newDevice();
    await theirs.dataStore.hydrateLists(LIST_KEYS);
    await theirs.store.enablePasscode('attacker-passcode');
    const forged = theirs.storage.getItem(CONFIG_KEY)!;
    const victimRows = await allRows(device);
    useDevice(device); // back on the victim's device
    device.storage.setItem(CONFIG_KEY, forged);
    await reload(device, victimRows);
    const before = await snapshot(device);

    expect(await device.store.unlock('attacker-passcode')).toBe(true);
    const results = await device.dataStore.hydrateLists(LIST_KEYS);
    expect(results.filter(r => r.status === 'skipped-corrupt').map(r => r.key).sort()).toEqual([S, T, X].sort());
    for (const key of [S, T, X]) expect(device.dataStore.readList(key)).toBeUndefined();
    for (const key of PROTECTED_LOCAL_KEYS) expect(device.store.isUndecryptable(key), key).toBe(true);
    // Unlock + load wrote nothing over the victim's data.
    expect(await snapshot(device)).toEqual(before);
    // Turning protection off (which would write plain text) is refused: there is data its key can't open.
    await expect(device.store.disablePasscode('attacker-passcode')).rejects.toThrow(/can't be read/);
    expect(await snapshot(device)).toEqual(before);
    // The victim's own settings put back still open everything.
    device.storage.setItem(CONFIG_KEY, original);
    await reloadUnlocked(device);
    expect(device.store.getQuarantinedLists()).toEqual([]);
    expect(device.store.getItem(S)).toContain(SECRETS.studentName);
    expect(device.store.getItem(D)).toContain(SECRETS.draftNote);
  }, 60000);
});

describe('making the app think it is unlocked or unprotected', () => {
  it('flags and decisions in localStorage do not unlock anything', async () => {
    const { device } = await protectedDevice();
    device.storage.setItem('tallymetrics_passcode_decision_v1', JSON.stringify({ v: 1, choice: 'opted-out', at: new Date().toISOString() }));
    device.storage.setItem('tallymetrics_dek_idb_migrated_v1', '1');
    device.storage.setItem(MIGRATION_FLAG_KEY, JSON.stringify({ [S]: true, [T]: true, [X]: true }));
    device.storage.setItem('tallymetrics_attempt_lockout_v1_passcode', JSON.stringify({ failures: 0, lastFailureAt: 0 }));
    device.storage.setItem('tallymetrics_unlocked', 'true');
    await reload(device);
    const { passcodeGateStatus, needsFirstRunPrompt, needsPasscodeOffer } = await import('../../passcode-onboarding');
    expect(device.store.isPasscodeEnabled()).toBe(true);
    expect(device.store.isUnlocked()).toBe(false);
    expect(passcodeGateStatus({
      passcodeOn: device.store.isPasscodeEnabled(), unlocked: device.store.isUnlocked(),
      firstRun: needsFirstRunPrompt(), offer: needsPasscodeOffer(), offerPutOff: true,
    })).toBe('locked');
    expect(device.store.getItem(S)).toBeNull();
    expect(device.dataStore.readList(S)).toBeUndefined();
  }, 60000);

  const removals: [string, (device: Device) => void][] = [
    ['removed', device => device.storage.removeItem(CONFIG_KEY)],
    ['replaced with "null"', device => device.storage.setItem(CONFIG_KEY, 'null')],
    ['replaced with text that is not JSON', device => device.storage.setItem(CONFIG_KEY, '{not json')],
  ];

  it.each(removals)('with the passcode settings %s, the encrypted data stays unreadable and the lists are not written over', async (_name, remove) => {
    const { device } = await protectedDevice();
    remove(device);
    await reload(device);
    expect(device.store.isPasscodeEnabled()).toBe(false);
    const rowsBefore = await allRows(device);
    const results = await device.dataStore.hydrateLists(LIST_KEYS);
    // Every list holding rows is refused as unreadable (no key opens them), never read as plain text.
    expect(results.filter(r => r.status === 'skipped-corrupt').map(r => r.key).sort()).toEqual([S, T, X].sort());
    for (const key of [S, T, X]) expect(device.dataStore.readList(key)).toBeUndefined();
    // localStorage values stay encrypted where they are, read as damaged (nothing), and can't be saved or
    // removed over (5.3.3: they used to read back as ciphertext and could be written over with plain text).
    for (const key of PROTECTED_LOCAL_KEYS) {
      expect(device.storage.getItem(key)!.startsWith('enc2:'), key).toBe(true);
      expect(device.store.getItem(key), key).toBeNull();
      expect(device.store.isUndecryptable(key), key).toBe(true);
      expect(() => device.store.setItem(key, '[]'), key).toThrow(/passcode settings/);
      expect(() => device.store.removeItem(key), key).toThrow(/passcode settings/);
    }
    const groups = await import('../../student-groups');
    expect(groups.getStudentGroups('u')).toEqual([]);
    const draft = await import('../../data-entry-draft');
    expect(draft.loadDataEntryDraft('u')).toBeNull();
    expect(await allRows(device)).toEqual(rowsBefore);
    // Nothing anywhere became readable.
    for (const { where, value } of await everythingAtRest(device)) {
      for (const secret of Object.values(SECRETS)) expect(value.includes(secret), `${secret} in ${where}`).toBe(false);
    }
  }, 60000);
});

describe('cross-tab: a tab that was open before protection was turned on', () => {
  it('cannot write plain text after another tab turns protection on, even mid-way through the rewrite', async () => {
    vi.stubGlobal('navigator', { locks: sharedLocks() });
    const device = await newDevice();
    await device.dataStore.hydrateLists(LIST_KEYS);
    await device.store.setItemAsync(S, JSON.stringify([{ id: 's1', name: 'Ava' }]));
    await device.store.setItemAsync(G, JSON.stringify([{ id: 'g1', name: 'Group', studentIds: [] }]));
    const tabB = { store: device.store, dataStore: device.dataStore };
    const tabA = await otherTab(device);
    await tabA.dataStore.hydrateLists(LIST_KEYS);

    // Tab B saves a new student while tab A is part way through encrypting the rows.
    let saveB: Promise<boolean> | undefined;
    device.idb.setAfterNextMemoryRead('students', async () => {
      saveB = tabB.store.setItemAsync(S, JSON.stringify([{ id: 's1', name: 'Ava' }, { id: 's2', name: SECRETS.studentName }]))
        .then(() => true, () => false);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    await tabA.store.enablePasscode(PASSCODE);
    expect(saveB).toBeDefined();
    await saveB;
    // Tab B, with no key, can't save student data at all now; nothing it tries lands as plain text.
    expect(() => tabB.store.setItem(G, JSON.stringify([{ id: 'g2', name: SECRETS.groupName, studentIds: [] }]))).toThrow('Locked');
    await expect(tabB.store.setItemAsync(X, JSON.stringify([{ sessionId: 'x1', studentId: 's1', notes: SECRETS.sessionNote }]))).rejects.toThrow('Locked');
    await tabB.store.flushWrites().catch(() => {});
    await tabA.store.flushWrites();
    const rows = await allRows(device);
    for (const row of [...rows.students, ...rows.sessions]) expect(row.v.startsWith('enc2:'), row.k).toBe(true);
    for (const { where, value } of await everythingAtRest(device)) {
      for (const secret of [SECRETS.studentName, SECRETS.groupName, SECRETS.sessionNote, '"Ava"']) {
        expect(value.includes(secret), `${secret} in ${where}`).toBe(false);
      }
    }
  }, 60000);
});

