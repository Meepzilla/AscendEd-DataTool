import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIG_KEY, D, LIST_KEYS, PASSCODE, S, SECRETS,
  b64, deriveKek, everythingAtRest, hex, newDevice, protectedDevice, readConfig, reload, snapshot, unb64,
  unwrapRawDek, useDevice, type Device,
} from './harness';

// Attacks on the passcode and the recovery key: guessing them offline from a copy of storage, guessing them online
// against the lock screen, and abusing the recovery and change paths.

const LOCKOUT_PASSCODE = 'tallymetrics_attempt_lockout_v1_passcode';
const LOCKOUT_RECOVERY = 'tallymetrics_attempt_lockout_v1_recovery-key';
const source = readFileSync(path.resolve(import.meta.dirname, '../../secure-store.ts'), 'utf8');
const cryptoSource = readFileSync(path.resolve(import.meta.dirname, '../../secure-crypto.ts'), 'utf8');

/** The iteration count the app writes (secure-crypto's ITERATIONS constant) and the count secure-store's header documents. */
function documentedIterations() {
  const constant = Number(/const ITERATIONS = ([\d_]+);/.exec(cryptoSource)![1].replace(/_/g, ''));
  const documented = Number(/PBKDF2-SHA-256, ([\d,]+) rounds/.exec(source)![1].replace(/,/g, ''));
  return { constant, documented };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the cost of guessing the passcode offline from a copy of storage', () => {
  it('uses PBKDF2-SHA-256 with at least the documented iteration count, and at least 600,000 (OWASP 2023)', async () => {
    const { constant, documented } = documentedIterations();
    expect(constant).toBe(documented);
    expect(constant).toBeGreaterThanOrEqual(600_000);
    const { device, recoveryKey } = await protectedDevice();
    const config = readConfig(device);
    expect(config.iterations).toBe(constant);
    expect(config.recoveryIterations).toBe(constant);
    // The stored parameters are the ones actually used: the passcode opens the data key with exactly these (SHA-256,
    // this count, this salt), and not with one round fewer.
    const raw = await unwrapRawDek(config.wrappedDek, await deriveKek(PASSCODE, config.salt, config.iterations));
    expect(raw).toHaveLength(32);
    await expect(unwrapRawDek(config.wrappedDek, await deriveKek(PASSCODE, config.salt, config.iterations - 1))).rejects.toThrow();
    const normalized = device.store.normalizeRecoveryKey(recoveryKey!)!;
    const viaRecovery = await unwrapRawDek(config.wrappedDekRecovery!, await deriveKek(normalized, config.recoverySalt!, config.recoveryIterations!));
    expect(hex(viaRecovery)).toBe(hex(raw));
  }, 60000);

  it('uses a fresh random 128-bit salt for every setup, for the recovery key, and on every passcode change', async () => {
    const salts: string[] = [];
    for (let i = 0; i < 2; i++) {
      const device = await newDevice();
      await device.dataStore.hydrateLists(LIST_KEYS);
      await device.store.enablePasscode(PASSCODE, 15, device.store.generateRecoveryKey());
      const config = readConfig(device);
      salts.push(config.salt, config.recoverySalt!);
      await device.store.changePasscode(PASSCODE, 'another passcode');
      salts.push(readConfig(device).salt);
    }
    for (const salt of salts) expect(unb64(salt)).toHaveLength(16);
    expect(new Set(salts).size).toBe(salts.length);
  }, 60000);

  it('gives the same passcode a different wrapped key on every device (no precomputed table helps)', async () => {
    const wrapped: string[] = [];
    for (let i = 0; i < 2; i++) {
      const device = await newDevice();
      await device.store.enablePasscode(PASSCODE);
      wrapped.push(readConfig(device).wrappedDek);
    }
    expect(wrapped[0]).not.toBe(wrapped[1]);
  }, 60000);

  it('refuses passcodes shorter than the minimum on every path that sets one', async () => {
    const { device, recoveryKey } = await protectedDevice();
    const short = 'x'.repeat(device.store.MIN_PASSCODE_LENGTH - 1);
    expect(device.store.MIN_PASSCODE_LENGTH).toBeGreaterThanOrEqual(6);
    await expect(device.store.changePasscode(PASSCODE, short)).rejects.toThrow(/at least/);
    await expect(device.store.resetPasscodeWithRecoveryKey(recoveryKey!, short)).rejects.toThrow(/at least/);
    const fresh = await newDevice();
    await expect(fresh.store.enablePasscode(short)).rejects.toThrow(/at least/);
    expect(fresh.storage.getItem(CONFIG_KEY)).toBeNull();
  }, 60000);

  it('makes recovery keys of 160 random bits that do not repeat', async () => {
    const device = await newDevice();
    const keys = new Set(Array.from({ length: 2000 }, () => device.store.generateRecoveryKey()));
    expect(keys.size).toBe(2000);
    for (const key of [...keys].slice(0, 50)) expect(device.store.normalizeRecoveryKey(key)).toHaveLength(32); // 32 × 5 bits
  });
});

describe('guessing the passcode on the lock screen', () => {
  it('locks out after 5 wrong passcodes: then even the right one is refused (no oracle) until the lockout ends', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { device } = await protectedDevice();
    await reload(device);
    for (let i = 0; i < 5; i++) expect(await device.store.unlock(`wrong-guess-${i}`)).toBe(false);
    expect(await device.store.unlock(PASSCODE)).toBe(false);
    expect(device.store.isUnlocked()).toBe(false);
    // A reload (or another tab) does not clear it: the count is stored.
    await reload(device);
    expect(await device.store.unlock(PASSCODE)).toBe(false);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await device.store.unlock(PASSCODE)).toBe(true);
  }, 60000);

  it('escalates: guesses during a lockout do not count or derive, and later failures lock for longer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { device } = await protectedDevice();
    await reload(device);
    const lockout = await import('../../attempt-lockout');
    for (let i = 0; i < 5; i++) await device.store.unlock(`wrong-${i}`);
    const derive = vi.spyOn(crypto.subtle, 'deriveKey');
    for (let i = 0; i < 50; i++) expect(await device.store.unlock(`wrong-during-${i}`)).toBe(false);
    expect(derive).not.toHaveBeenCalled();
    derive.mockRestore();
    expect(JSON.parse(device.storage.getItem(LOCKOUT_PASSCODE)!).failures).toBe(5);
    vi.setSystemTime(Date.now() + 61_000);
    await device.store.unlock('wrong-6');
    expect(lockout.getLockoutRemainingMs('passcode')).toBeGreaterThan(4 * 60_000);
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1000);
    await device.store.unlock('wrong-7');
    vi.setSystemTime(Date.now() + 15 * 60_000 + 1000);
    await device.store.unlock('wrong-8');
    expect(lockout.getLockoutRemainingMs('passcode')).toBeGreaterThan(59 * 60_000);
  }, 60000);

  it('the change and turn-off paths (on an unlocked app) count wrong passcodes against the same lockout', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { device } = await protectedDevice();
    const config = device.storage.getItem(CONFIG_KEY);
    for (let i = 0; i < 3; i++) await expect(device.store.changePasscode(`wrong-${i}`, 'new passcode')).rejects.toThrow(/wrong/);
    for (let i = 0; i < 2; i++) await expect(device.store.disablePasscode(`wrong-d${i}`)).rejects.toThrow(/wrong/);
    await expect(device.store.changePasscode(PASSCODE, 'new passcode')).rejects.toThrow(/Too many wrong attempts/);
    await expect(device.store.disablePasscode(PASSCODE)).rejects.toThrow(/Too many wrong attempts/);
    expect(device.storage.getItem(CONFIG_KEY)).toBe(config);
    // And the lock screen is locked out too.
    await reload(device);
    expect(await device.store.unlock(PASSCODE)).toBe(false);
  }, 60000);

  it('a wrong passcode changes nothing stored but the attempt count', async () => {
    const { device } = await protectedDevice();
    await reload(device);
    const before = await snapshot(device);
    expect(await device.store.unlock('not the passcode')).toBe(false);
    const after = await snapshot(device);
    expect(after.local.has(LOCKOUT_PASSCODE)).toBe(true);
    after.local.delete(LOCKOUT_PASSCODE);
    expect(after).toEqual(before);
  }, 60000);
});

describe('the recovery key', () => {
  const wrongKeys = (real: string, device: Device) => {
    const normalized = device.store.normalizeRecoveryKey(real)!;
    const oneOff = normalized.slice(0, -1) + (normalized.endsWith('0') ? '1' : '0');
    return [
      device.store.generateRecoveryKey(), // well formed, random
      oneOff, // one character off
      normalized.slice(0, 31), // one character short
      `${normalized}0`, // one character long
      '', ' ', '----', PASSCODE,
      'U'.repeat(32), // a letter Crockford leaves out
      '0'.repeat(32),
    ];
  };

  it('refuses wrong keys, and a wrong key changes nothing stored but its attempt count', async () => {
    const { device, recoveryKey } = await protectedDevice();
    await reload(device);
    const before = await snapshot(device);
    for (const guess of wrongKeys(recoveryKey!, device).slice(0, 4)) {
      expect(await device.store.unlockWithRecoveryKey(guess), guess).toBe(false);
      expect(device.store.isUnlocked()).toBe(false);
    }
    device.storage.removeItem(LOCKOUT_RECOVERY);
    for (const guess of wrongKeys(recoveryKey!, device).slice(4, 8)) {
      expect(await device.store.unlockWithRecoveryKey(guess), guess).toBe(false);
    }
    device.storage.removeItem(LOCKOUT_RECOVERY);
    for (const guess of wrongKeys(recoveryKey!, device).slice(8)) {
      await expect(device.store.resetPasscodeWithRecoveryKey(guess, 'new passcode 1')).rejects.toThrow(/not right/);
    }
    device.storage.removeItem(LOCKOUT_RECOVERY);
    expect(await snapshot(device)).toEqual(before);
  }, 60000);

  it('locks recovery out after 5 wrong keys: the right key is then refused for unlocking and for resetting the passcode', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { device, recoveryKey } = await protectedDevice();
    await reload(device);
    const config = device.storage.getItem(CONFIG_KEY);
    for (let i = 0; i < 5; i++) expect(await device.store.unlockWithRecoveryKey(device.store.generateRecoveryKey())).toBe(false);
    expect(await device.store.unlockWithRecoveryKey(recoveryKey!)).toBe(false);
    await expect(device.store.resetPasscodeWithRecoveryKey(recoveryKey!, 'new passcode 1')).rejects.toThrow(/Too many wrong recovery keys/);
    expect(device.storage.getItem(CONFIG_KEY)).toBe(config);
    expect(device.store.isUnlocked()).toBe(false);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await device.store.unlockWithRecoveryKey(recoveryKey!)).toBe(true);
  }, 60000);

  it('a recovery wrapping forged into the settings (an attacker\'s own recovery key) opens nothing', async () => {
    const { device } = await protectedDevice({ recovery: false });
    await reload(device);
    expect(device.store.hasRecoveryKey()).toBe(false);
    // The attacker wraps a data key of their own under a recovery key of their own and adds it to the settings.
    const theirs = await newDevice();
    const theirKey = theirs.store.generateRecoveryKey();
    await theirs.store.enablePasscode('attacker-passcode', 15, theirKey);
    const forged = readConfig(theirs);
    useDevice(device);
    const config = readConfig(device);
    device.storage.setItem(CONFIG_KEY, JSON.stringify({
      ...config, recoverySalt: forged.recoverySalt, recoveryIterations: forged.recoveryIterations, wrappedDekRecovery: forged.wrappedDekRecovery,
    }));
    await reload(device);
    const before = await snapshot(device);
    expect(await device.store.unlockWithRecoveryKey(theirKey)).toBe(false);
    await expect(device.store.resetPasscodeWithRecoveryKey(theirKey, 'attacker-passcode-2')).rejects.toThrow(/not right/);
    expect(device.store.isUnlocked()).toBe(false);
    const after = await snapshot(device);
    after.local.delete(LOCKOUT_RECOVERY);
    expect(after).toEqual(before);
  }, 60000);

  it('unlocking with it leaves no copy of the key, the data key or the data in storage', async () => {
    const { device, recoveryKey } = await protectedDevice();
    await reload(device);
    const config = readConfig(device);
    const raw = await unwrapRawDek(config.wrappedDek, await deriveKek(PASSCODE, config.salt, config.iterations));
    expect(await device.store.unlockWithRecoveryKey(recoveryKey!)).toBe(true);
    await device.dataStore.hydrateLists(LIST_KEYS);
    expect(device.store.getItem(S)).toContain(SECRETS.studentName);
    await device.store.setItemAsync(D, JSON.stringify({ students: { s1: { notes: SECRETS.draftNote } }, selectedStudentIds: [] }));
    expect(readConfig(device)).toEqual(config); // the settings are untouched
    const normalized = device.store.normalizeRecoveryKey(recoveryKey!)!;
    for (const { where, value } of await everythingAtRest(device)) {
      for (const secret of [recoveryKey!, normalized, b64(raw), hex(raw), ...Object.values(SECRETS)]) {
        expect(value.includes(secret), `${secret.slice(0, 12)} in ${where}`).toBe(false);
      }
    }
  }, 60000);

  it('resetting the passcode re-wraps the same data key under a new salt: the old passcode stops working, the data and the recovery key keep working', async () => {
    const { device, recoveryKey } = await protectedDevice();
    await reload(device);
    const before = readConfig(device);
    const rawBefore = await unwrapRawDek(before.wrappedDek, await deriveKek(PASSCODE, before.salt, before.iterations));
    const rowsBefore = (await snapshot(device)).rows;
    await device.store.resetPasscodeWithRecoveryKey(recoveryKey!, 'brand new passcode');
    const after = readConfig(device);
    expect(after.salt).not.toBe(before.salt);
    expect(after.wrappedDek).not.toBe(before.wrappedDek);
    expect(after.iterations).toBe(documentedIterations().constant);
    // The recovery wrapping and the (sealed) check are unchanged; the data is not re-encrypted.
    expect([after.recoverySalt, after.wrappedDekRecovery, after.check]).toEqual([before.recoverySalt, before.wrappedDekRecovery, before.check]);
    expect((await snapshot(device)).rows).toEqual(rowsBefore);
    // The same data key, now under the new passcode only.
    const rawAfter = await unwrapRawDek(after.wrappedDek, await deriveKek('brand new passcode', after.salt, after.iterations));
    expect(hex(rawAfter)).toBe(hex(rawBefore));
    await expect(unwrapRawDek(after.wrappedDek, await deriveKek(PASSCODE, after.salt, after.iterations))).rejects.toThrow();
    // Neither secret is stored.
    for (const { where, value } of await everythingAtRest(device)) {
      expect(value.includes('brand new passcode'), where).toBe(false);
      expect(value.includes(device.store.normalizeRecoveryKey(recoveryKey!)!), where).toBe(false);
    }
    await reload(device);
    expect(await device.store.unlock(PASSCODE)).toBe(false);
    expect(await device.store.unlock('brand new passcode')).toBe(true);
    await device.dataStore.hydrateLists(LIST_KEYS);
    expect(device.store.getItem(S)).toContain(SECRETS.studentName);
    await reload(device);
    expect(await device.store.unlockWithRecoveryKey(recoveryKey!)).toBe(true);
  }, 60000);

  it('changing the passcode re-wraps under a new salt and the old passcode stops working', async () => {
    const { device } = await protectedDevice();
    const before = readConfig(device);
    await device.store.changePasscode(PASSCODE, 'changed passcode');
    const after = readConfig(device);
    expect(after.salt).not.toBe(before.salt);
    expect(after.wrappedDek).not.toBe(before.wrappedDek);
    await reload(device);
    expect(await device.store.unlock(PASSCODE)).toBe(false);
    expect(await device.store.unlock('changed passcode')).toBe(true);
  }, 60000);
});
