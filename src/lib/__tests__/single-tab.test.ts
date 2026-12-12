// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SINGLE_TAB_MODE_KEY,
  acquireSingleTabLock,
  getSingleTabMode,
  setSingleTabMode,
  subscribeSingleTabMode,
  type SingleTabStatus,
} from '../single-tab';

class MockBroadcastChannel {
  static channels = new Map<string, Set<MockBroadcastChannel>>();
  readonly name: string;
  private listeners = new Set<(e: MessageEvent) => void>();
  private closed = false;

  constructor(name: string) {
    this.name = name;
    let group = MockBroadcastChannel.channels.get(name);
    if (!group) {
      group = new Set();
      MockBroadcastChannel.channels.set(name, group);
    }
    group.add(this);
  }

  addEventListener(type: string, listener: (e: MessageEvent) => void) {
    if (type === 'message') this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: (e: MessageEvent) => void) {
    if (type === 'message') this.listeners.delete(listener);
  }

  postMessage(data: unknown) {
    if (this.closed) return;
    const peers = MockBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of [...peers]) {
      if (peer === this || peer.closed) continue;
      for (const listener of [...peer.listeners]) {
        listener({ data } as MessageEvent);
      }
    }
  }

  close() {
    this.closed = true;
    this.listeners.clear();
    MockBroadcastChannel.channels.get(this.name)?.delete(this);
  }
}

function createMockWebLocks() {
  const held = new Set<string>();
  return {
    request: async <T,>(
      name: string,
      options: { ifAvailable?: boolean },
      callback: (lock: { name: string } | null) => T | Promise<T>,
    ): Promise<T> => {
      if (options.ifAvailable && held.has(name)) {
        return callback(null);
      }
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  };
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

const originalBroadcastChannel = globalThis.BroadcastChannel;
const originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, 'locks');

function setWebLocks(locks: unknown) {
  Object.defineProperty(navigator, 'locks', {
    value: locks,
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  localStorage.clear();
  MockBroadcastChannel.channels.clear();
  (globalThis as unknown as { BroadcastChannel: typeof MockBroadcastChannel }).BroadcastChannel = MockBroadcastChannel;
  setWebLocks(undefined);
});

afterEach(() => {
  MockBroadcastChannel.channels.clear();
  if (originalBroadcastChannel) {
    globalThis.BroadcastChannel = originalBroadcastChannel;
  }
  if (originalLocksDescriptor) {
    Object.defineProperty(navigator, 'locks', originalLocksDescriptor);
  } else {
    delete (navigator as unknown as Record<string, unknown>).locks;
  }
});

describe('single-tab mode preference', () => {
  it('defaults to off and ignores invalid stored values', () => {
    expect(getSingleTabMode()).toBe(false);
    localStorage.setItem(SINGLE_TAB_MODE_KEY, 'not-a-bool');
    expect(getSingleTabMode()).toBe(false);
  });

  it('persists changes and notifies listeners in the same tab and other tabs', () => {
    const listener = vi.fn();
    const unsub = subscribeSingleTabMode(listener);

    expect(setSingleTabMode(true)).toBe(true);
    expect(getSingleTabMode()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    expect(setSingleTabMode(false)).toBe(true);
    expect(getSingleTabMode()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    // Simulated cross-tab storage event
    window.dispatchEvent(new StorageEvent('storage', { key: SINGLE_TAB_MODE_KEY, newValue: 'true' }));
    expect(listener).toHaveBeenCalledTimes(3);

    unsub();
  });
});

describe('acquireSingleTabLock (Web Locks mode)', () => {
  beforeEach(() => {
    setWebLocks(createMockWebLocks());
  });

  it('allows the first tab, blocks the second tab for the same scope, and keeps other scopes independent', async () => {
    const s1: SingleTabStatus[] = [];
    const s2: SingleTabStatus[] = [];
    const sPasscode: SingleTabStatus[] = [];

    const h1 = acquireSingleTabLock('data-entry', s => s1.push(s));
    await flushMicrotasks();
    const h2 = acquireSingleTabLock('data-entry', s => s2.push(s));
    const hPass = acquireSingleTabLock('passcode-settings', s => sPasscode.push(s));
    await flushMicrotasks();

    expect(s1).toEqual(['active']);
    expect(s2).toEqual(['blocked']);
    expect(sPasscode).toEqual(['active']);

    // Closing tab 1 automatically unblocks tab 2.
    h1.dispose();
    await flushMicrotasks();
    expect(s2).toEqual(['blocked', 'active']);

    h2.dispose();
    hPass.dispose();
  });

  it('transfers ownership cleanly on takeOver() so only one tab is active', async () => {
    const s1: SingleTabStatus[] = [];
    const s2: SingleTabStatus[] = [];

    const h1 = acquireSingleTabLock('passcode-settings', s => s1.push(s));
    await flushMicrotasks();
    const h2 = acquireSingleTabLock('passcode-settings', s => s2.push(s));
    await flushMicrotasks();

    expect(s1).toEqual(['active']);
    expect(s2).toEqual(['blocked']);

    h2.takeOver();
    await flushMicrotasks();

    expect(s1).toEqual(['active', 'blocked']);
    expect(s2).toEqual(['blocked', 'active']);

    h1.dispose();
    h2.dispose();
  });
});

describe('acquireSingleTabLock (localStorage lease fallback when Web Locks is unavailable)', () => {
  it('blocks a second tab, promotes it on dispose, and supports takeOver()', async () => {
    const s1: SingleTabStatus[] = [];
    const s2: SingleTabStatus[] = [];

    const h1 = acquireSingleTabLock('data-entry', s => s1.push(s));
    const h2 = acquireSingleTabLock('data-entry', s => s2.push(s));
    await flushMicrotasks();

    expect(s1).toEqual(['active']);
    expect(s2).toEqual(['blocked']);

    h2.takeOver();
    await flushMicrotasks();

    expect(s1).toEqual(['active', 'blocked']);
    expect(s2).toEqual(['blocked', 'active']);

    // Disposing the new owner promotes tab 1 back.
    h2.dispose();
    await flushMicrotasks();
    expect(s1).toEqual(['active', 'blocked', 'active']);

    h1.dispose();
  });
});
