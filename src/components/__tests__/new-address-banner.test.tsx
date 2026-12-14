// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import NewAddressBanner, { isOldAddress } from '@/components/NewAddressBanner';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

function renderAt(hostname: string) {
  vi.stubGlobal('location', { ...window.location, hostname });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<NewAddressBanner />));
  return container;
}

describe('NewAddressBanner', () => {
  it('recognises only the old address', () => {
    expect(isOldAddress('ascended-datatool.devinllewis-git.workers.dev')).toBe(true);
    expect(isOldAddress('tallymetrics.devinllewis-git.workers.dev')).toBe(false);
    expect(isOldAddress('e46d4d50-ascended-datatool.devinllewis-git.workers.dev')).toBe(false); // a preview
    expect(isOldAddress('localhost')).toBe(false);
  });

  it('shows the move steps and the new address at the old address, and hides on Not now', () => {
    const el = renderAt('ascended-datatool.devinllewis-git.workers.dev');
    expect(el.textContent).toContain('has a new address');
    expect(el.querySelector('a[href="https://tallymetrics.devinllewis-git.workers.dev"]')).not.toBeNull();
    expect(el.textContent).toContain('Back Up Now');
    expect(el.textContent).toContain('Restore from Backup');
    const notNow = [...el.querySelectorAll('button')].find(b => b.textContent?.includes('Not now'))!;
    act(() => notNow.click());
    expect(el.textContent).toBe('');
  });

  it('shows nothing at the new address', () => {
    expect(renderAt('tallymetrics.devinllewis-git.workers.dev').textContent).toBe('');
  });
});
