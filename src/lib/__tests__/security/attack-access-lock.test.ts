import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from '../helpers';
import { D, PASSCODE, flipBit, protectedDevice, reload, reloadUnlocked, unb64 } from './harness';

// Attacks on the Student Access Lock PIN (which keeps a student from changing or leaving unsaved Data Entry work): a
// student at the device guessing the PIN, and someone reading the stored PIN to recover it.

const PIN_KEY = 'tallymetrics_access_pin_v1_';
const LOCKOUT_KEY = 'tallymetrics_attempt_lockout_v1_access-pin';
const PIN = '7391';

let storage: ReturnType<typeof memoryStorage>;
let pins: typeof import('../../access-pin');
let lockout: typeof import('../../attempt-lockout');

beforeEach(async () => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.resetModules();
  pins = await import('../../access-pin');
  lockout = await import('../../attempt-lockout');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the stored PIN', () => {
  it('is a salted PBKDF2-SHA-256 hash at the documented cost, never the PIN itself', async () => {
    const source = readFileSync(path.resolve(import.meta.dirname, '../../access-pin.ts'), 'utf8');
    const documented = Number(/16-byte per-device salt and ([\d,]+) iterations/.exec(source)![1].replace(/,/g, ''));
    expect(documented).toBeGreaterThanOrEqual(100_000);
    expect(await pins.setAccessPin('u', PIN)).toBe(true);
    const stored = storage.getItem(PIN_KEY + 'u')!;
    const [scheme, version, iterations, salt, hash, ...rest] = stored.split(':');
    expect([scheme, version, rest]).toEqual(['pbkdf2', 'v1', []]);
    expect(Number(iterations)).toBe(documented);
    expect(unb64(salt)).toHaveLength(16);
    expect(unb64(hash)).toHaveLength(32);
    // Not the PIN, and not a fast unsalted hash of it.
    for (const part of stored.split(':')) expect(part).not.toBe(PIN);
    const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(PIN)));
    expect(hash).not.toBe(btoa(String.fromCharCode(...sha)));
    // Nothing else stored holds it either.
    for (const [k, v] of storage.store) if (k !== PIN_KEY + 'u') expect(v.includes(PIN), k).toBe(false);
  });

  it('is different every time the same PIN is set (random salt), so one precomputed table does not fit two devices', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      await pins.setAccessPin('u', PIN);
      seen.add(storage.getItem(PIN_KEY + 'u')!);
    }
    expect(seen.size).toBe(3);
  });

  it('is tied to its user: a hash copied to another user does not accept the PIN there', async () => {
    await pins.setAccessPin('teacher-a', PIN);
    storage.setItem(PIN_KEY + 'teacher-b', storage.getItem(PIN_KEY + 'teacher-a')!);
    expect(await pins.checkAccessPin('teacher-b', PIN)).toBe(false);
    expect(await pins.checkAccessPin('teacher-a', PIN)).toBe(true);
  });

  it('a tampered hash (cost, salt or digest changed) does not accept the real PIN', async () => {
    await pins.setAccessPin('u', PIN);
    const [scheme, version, iterations, salt, hash] = storage.getItem(PIN_KEY + 'u')!.split(':');
    const flip = (b: string) => { const bytes = unb64(b); bytes[0] ^= 1; return btoa(String.fromCharCode(...bytes)); };
    for (const tampered of [
      [scheme, version, '1', salt, hash],
      [scheme, version, String(Number(iterations) - 1), salt, hash],
      [scheme, version, iterations, flip(salt), hash],
      [scheme, version, iterations, salt, flip(hash)],
      [scheme, version, iterations, salt, hash.slice(0, 8)],
      ['sha256', version, iterations, salt, hash],
    ]) {
      storage.setItem(PIN_KEY + 'u', tampered.join(':'));
      lockout.clearAttempts('access-pin');
      expect(await pins.checkAccessPin('u', PIN), tampered.join(':')).toBe(false);
    }
  });
});

describe('guessing the PIN at the device', () => {
  it('a student trying every 4-digit PIN in order is locked out after 5 wrong ones, and the right PIN is then refused too', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await pins.setAccessPin('u', PIN);
    const derive = vi.spyOn(crypto.subtle, 'deriveBits');
    let accepted: string | null = null;
    for (let n = 0; n <= 9999 && n < 200; n++) {
      const guess = String(n).padStart(4, '0');
      if (await pins.checkAccessPin('u', guess)) { accepted = guess; break; }
    }
    expect(accepted).toBeNull();
    // Only the first five guesses were even checked; the rest failed at once, without deriving.
    expect(derive).toHaveBeenCalledTimes(5);
    derive.mockRestore();
    expect(await pins.checkAccessPin('u', PIN)).toBe(false);
    expect(lockout.getLockoutRemainingMs('access-pin')).toBeGreaterThan(0);
  });

  it('waiting out each lockout gets one guess per hour from the 8th failure on, so 10,000 PINs take over a year', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await pins.setAccessPin('u', PIN);
    let guesses = 0;
    const guessWhenAllowed = async () => {
      const wait = lockout.getLockoutRemainingMs('access-pin');
      vi.setSystemTime(Date.now() + wait + 1);
      guesses += 1;
      return pins.checkAccessPin('u', `0${String(guesses).padStart(3, '0')}`);
    };
    for (let i = 0; i < 8; i++) expect(await guessWhenAllowed()).toBe(false);
    const start = Date.now();
    for (let i = 0; i < 4; i++) expect(await guessWhenAllowed()).toBe(false);
    // Each further guess waited the full hour: the count is not reset when a lockout expires.
    expect(Date.now() - start).toBeGreaterThanOrEqual(3 * 60 * 60 * 1000);
    expect(lockout.getLockoutRemainingMs('access-pin')).toBe(60 * 60 * 1000);
    expect((10_000 - 12) * 60 * 60 * 1000).toBeGreaterThan(365 * 24 * 60 * 60 * 1000);
  });

  it('reloading the app (fresh modules) or a second tab does not clear the lockout', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await pins.setAccessPin('u', PIN);
    for (let i = 0; i < 5; i++) await pins.checkAccessPin('u', '0000');
    vi.resetModules();
    const fresh = await import('../../access-pin');
    expect(await fresh.checkAccessPin('u', PIN)).toBe(false);
  });

  it('a lockout timestamp set in the future does not lengthen or shorten the lockout past its tier', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await pins.setAccessPin('u', PIN);
    for (let i = 0; i < 5; i++) await pins.checkAccessPin('u', '0000');
    const record = JSON.parse(storage.getItem(LOCKOUT_KEY)!);
    storage.setItem(LOCKOUT_KEY, JSON.stringify({ ...record, lastFailureAt: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 }));
    expect(lockout.getLockoutRemainingMs('access-pin')).toBe(60_000);
  });
});

describe('the lock across a reload, with passcode protection on', () => {
  it('stays on after a reload, and its stored state is encrypted with the unsaved work, so it cannot be switched off alone', async () => {
    vi.unstubAllGlobals();
    const { device } = await protectedDevice();
    const drafts = await import('../../data-entry-draft');
    const draft = {
      savedAt: new Date().toISOString(), sessionTime: '09:00', sessionEndTime: '09:30', selectedStudentIds: ['s1'],
      focusedStudentSlotIndex: 0, focusedGoalIndexByStudentId: {}, isStudentAccessLocked: true, isHeaderCardCollapsed: false,
      students: { s1: { activity: '', notes: 'unsaved work', goalData: {} } },
    };
    expect(drafts.saveDataEntryDraft('u', draft)).toBe(true);
    await device.store.flushWrites();
    const stored = device.storage.getItem(D)!;
    expect(stored.startsWith('enc2:')).toBe(true);
    expect(stored).not.toContain('isStudentAccessLocked');

    await reloadUnlocked(device);
    const reloaded = await import('../../data-entry-draft');
    expect(reloaded.loadDataEntryDraft('u')).toMatchObject({ isStudentAccessLocked: true, students: { s1: { notes: 'unsaved work' } } });

    // Tampering with the stored draft can't turn the lock off and keep the entries: the draft is refused whole,
    // which is no more than the "Forgot PIN" path already allows (discard the unsaved entries and unlock).
    device.storage.setItem(D, flipBit(stored));
    await reload(device);
    expect(await device.store.unlock(PASSCODE)).toBe(true);
    const tampered = await import('../../data-entry-draft');
    expect(tampered.loadDataEntryDraft('u')).toBeNull();
    expect(device.store.isUndecryptable(D)).toBe(true);
  }, 60000);
});
