// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SingleTabGate from '@/components/SingleTabGate';
import { setSingleTabMode } from '@/lib/single-tab';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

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

const originalBroadcastChannel = globalThis.BroadcastChannel;
const roots: Root[] = [];

function mountGate(label: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <SingleTabGate
        scope="data-entry"
        title="Data Entry"
        description="Only one tab can record sessions at a time."
        showDashboardLink
      >
        <div data-testid={label}>Active: {label}</div>
      </SingleTabGate>,
    );
  });
  return { container, root };
}

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
};

beforeEach(() => {
  localStorage.clear();
  MockBroadcastChannel.channels.clear();
  (globalThis as unknown as { BroadcastChannel: typeof MockBroadcastChannel }).BroadcastChannel = MockBroadcastChannel;
});

afterEach(() => {
  while (roots.length) {
    const root = roots.pop()!;
    act(() => root.unmount());
  }
  document.body.innerHTML = '';
  MockBroadcastChannel.channels.clear();
  if (originalBroadcastChannel) {
    globalThis.BroadcastChannel = originalBroadcastChannel;
  }
});

describe('SingleTabGate', () => {
  it('renders both tabs immediately when the setting is off (the default)', () => {
    const tab1 = mountGate('tab-1');
    const tab2 = mountGate('tab-2');
    expect(tab1.container.textContent).toContain('Active: tab-1');
    expect(tab2.container.textContent).toContain('Active: tab-2');
  });

  it('blocks a second tab when enabled, and transfers ownership on "Use this tab instead"', async () => {
    setSingleTabMode(true);
    const tab1 = mountGate('tab-1');
    await flush();
    const tab2 = mountGate('tab-2');
    await flush();

    expect(tab1.container.textContent).toContain('Active: tab-1');
    expect(tab2.container.textContent).not.toContain('Active: tab-2');
    expect(tab2.container.textContent).toContain('Data Entry is open in another tab');

    const takeOverBtn = Array.from(tab2.container.querySelectorAll('button')).find(b =>
      b.textContent?.includes('Use this tab instead'),
    );
    expect(takeOverBtn).toBeDefined();

    await act(async () => {
      takeOverBtn!.click();
    });
    await flush();

    expect(tab1.container.textContent).not.toContain('Active: tab-1');
    expect(tab1.container.textContent).toContain('Data Entry is open in another tab');
    expect(tab2.container.textContent).toContain('Active: tab-2');

    // Turning the setting off unblocks the waiting tab immediately.
    await act(async () => {
      setSingleTabMode(false);
    });
    await flush();
    expect(tab1.container.textContent).toContain('Active: tab-1');
    expect(tab2.container.textContent).toContain('Active: tab-2');
  });
});
