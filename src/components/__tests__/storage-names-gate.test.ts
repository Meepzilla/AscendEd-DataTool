import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOnlyAppWindow } from '../StorageNamesGate';

// Whether the storage-names move may run (StorageNamesGate): it must never wait forever for a service worker that
// will never take control.

function stubBrowser(serviceWorker: Record<string, unknown> | undefined) {
  vi.stubGlobal('window', {});
  vi.stubGlobal('navigator', serviceWorker ? { serviceWorker } : {});
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('isOnlyAppWindow', () => {
  it('counts as alone in a build that never registers a service worker', async () => {
    vi.stubEnv('NEXT_PUBLIC_STATIC_EXPORT', '');
    stubBrowser({ controller: null, getRegistration: async () => ({}) });
    expect(await isOnlyAppWindow()).toBe(true);
  });

  it('counts as alone when no service worker is registered at all (blocked or cleared)', async () => {
    vi.stubEnv('NEXT_PUBLIC_STATIC_EXPORT', 'true');
    stubBrowser({ controller: null, getRegistration: async () => undefined });
    expect(await isOnlyAppWindow()).toBe(true);
  });

  it('waits for a registered worker that has not taken control yet', async () => {
    vi.stubEnv('NEXT_PUBLIC_STATIC_EXPORT', 'true');
    stubBrowser({ controller: null, getRegistration: async () => ({ active: {} }) });
    expect(await isOnlyAppWindow()).toBe(false);
  });

  it('counts as alone without service workers', async () => {
    vi.stubEnv('NEXT_PUBLIC_STATIC_EXPORT', 'true');
    stubBrowser(undefined);
    expect(await isOnlyAppWindow()).toBe(true);
  });
});
