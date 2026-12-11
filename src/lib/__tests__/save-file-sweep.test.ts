import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = { value: true };
const rmdir = vi.fn(async () => {});

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.value } }));
vi.mock('@capacitor/filesystem', () => ({ Filesystem: { rmdir }, Directory: { Cache: 'CACHE' } }));

import { SHARE_CACHE_DIR, sweepShareCache } from '../save-file';

describe('sweepShareCache', () => {
  beforeEach(() => { rmdir.mockReset(); rmdir.mockImplementation(async () => {}); });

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
});
