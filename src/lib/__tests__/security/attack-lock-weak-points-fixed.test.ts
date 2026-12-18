import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG_KEY, D, G, LIST_KEYS, PASSCODE, SECRETS, everythingAtRest, protectedDevice, readConfig, reload, writeConfig } from './harness';

// Weak points the storage attack tests found in 5.3.2, fixed in 5.3.3 (docs/security-test-report.md). Each test
// failed on 5.3.2: the attack worked.
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('S1: with the passcode settings removed, encrypted values are not written over and new data does not land as plain text', async () => {
  const { device } = await protectedDevice();
  const encryptedGroups = device.storage.getItem(G)!;
  const encryptedDraft = device.storage.getItem(D)!;
  device.storage.removeItem(CONFIG_KEY); // someone with the browser's tools, while the app is locked
  await reload(device);
  expect(device.store.isPasscodeEnabled()).toBe(false);
  await device.dataStore.hydrateLists(LIST_KEYS);

  const groups = await import('../../student-groups');
  expect(groups.isStudentGroupsDamaged('u')).toBe(true);
  expect(() => groups.saveStudentGroups('u', [{ id: 'g2', name: 'New IEP group', studentIds: ['s1'] }])).toThrow();
  expect(device.storage.getItem(G)).toBe(encryptedGroups);

  const drafts = await import('../../data-entry-draft');
  expect(drafts.loadDataEntryDraft('u')).toBeNull();
  const saved = drafts.saveDataEntryDraft('u', {
    savedAt: '', sessionTime: '', sessionEndTime: '', selectedStudentIds: ['s1'], focusedStudentSlotIndex: 0,
    focusedGoalIndexByStudentId: {}, isStudentAccessLocked: false, isHeaderCardCollapsed: false,
    students: { s1: { activity: '', notes: 'New note typed after the attack', goalData: {} } },
  } as unknown as Parameters<typeof drafts.saveDataEntryDraft>[1]);
  expect(saved).toBe(false);
  expect(device.storage.getItem(D)).toBe(encryptedDraft);
  for (const { where, value } of await everythingAtRest(device)) {
    expect(value.includes('New note typed after the attack'), where).toBe(false);
    for (const secret of Object.values(SECRETS)) expect(value.includes(secret), `${secret} in ${where}`).toBe(false);
  }
}, 60000);

it('S3: an auto-lock time Settings does not offer, written while locked, reads as the default', async () => {
  const { device } = await protectedDevice();
  for (const bad of [1e12, 'never', -5, 42, Number.NaN, null]) {
    writeConfig(device, { ...readConfig(device), autoLockMinutes: bad as unknown as number });
    await reload(device);
    expect(await device.store.unlock(PASSCODE)).toBe(true);
    expect(device.store.getAutoLockMinutes(), String(bad)).toBe(15);
  }
  writeConfig(device, { ...readConfig(device), autoLockMinutes: 0 });
  await reload(device);
  expect(device.store.getAutoLockMinutes()).toBe(0); // a real choice is kept
}, 60000);

it('S5: a PIN hash written with fewer iterations than the app uses (for a PIN of the writer\'s choosing) does not unlock', async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) });
  vi.resetModules();
  const pins = await import('../../access-pin');
  await pins.setAccessPin('u', '7391');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode('ascended-access-lock:u:0000'), 'PBKDF2', false, ['deriveBits']);
  const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
  for (const iterations of [1, 99_999]) {
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, 256));
    storage.set('tallymetrics_access_pin_v1_u', `pbkdf2:v1:${iterations}:${b64(salt)}:${b64(bits)}`);
    expect(await pins.checkAccessPin('u', '0000'), String(iterations)).toBe(false);
  }
}, 60000);
