import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = { value: true };
const rmdir = vi.fn(async () => {});
const session = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => session.get(k) ?? null,
  setItem: (k: string, v: string) => { session.set(k, v); },
  clear: () => session.clear(),
});

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.value } }));
vi.mock('@capacitor/filesystem', () => ({ Filesystem: { rmdir }, Directory: { Cache: 'CACHE' } }));

import { SHARE_CACHE_DIR, sweepShareCache } from '../save-file';

describe('sweepShareCache', () => {
  beforeEach(() => { rmdir.mockReset(); rmdir.mockImplementation(async () => {}); sessionStorage.clear(); });

  it('removes the share cache directory in the Android app', async () => {
    native.value = true;
    await sweepShareCache();
    expect(rmdir).toHaveBeenCalledWith({ path: SHARE_CACHE_DIR, directory: 'CACHE', recursive: true });
  });

  it('does nothing in a browser', async () => {
    native.value = false;
    await sweepShareCache();
    expect(rmdir).not.toHaveBeenCalled();
  });

  it('ignores a missing directory', async () => {
    native.value = true;
    rmdir.mockImplementation(async () => { throw new Error('Directory does not exist'); });
    await expect(sweepShareCache()).resolves.toBeUndefined();
  });

  it('sweeps only on the first load since the app started, not on a reload (a share may still be open)', async () => {
    native.value = true;
    await sweepShareCache();
    expect(rmdir).toHaveBeenCalledTimes(1);
    // The lock reload while the share sheet is open: same session storage, so the file stays.
    await sweepShareCache();
    expect(rmdir).toHaveBeenCalledTimes(1);
    // A fresh start of the app clears session storage.
    sessionStorage.clear();
    await sweepShareCache();
    expect(rmdir).toHaveBeenCalledTimes(2);
  });
});
