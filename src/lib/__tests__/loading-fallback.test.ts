// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import LoadingFallback from '@/components/LoadingFallback';
import {
  FALLBACK_RELOAD_KEY,
  LOADING_FALLBACK_ID,
  LOADING_FALLBACK_SCRIPT,
  LOADING_SCREEN_ATTR,
  STUCK_AFTER_MS,
} from '@/lib/loading-fallback';

// Runs the script exactly as it is written into the page, against the notice's real markup.

const originalLocation = window.location;
let reload: ReturnType<typeof vi.fn>;

const box = () => document.getElementById(LOADING_FALLBACK_ID)!;
const part = (selector: string) => box().querySelector(selector) as HTMLElement;
const showLoadingScreen = () => {
  const el = document.createElement('div');
  el.setAttribute(LOADING_SCREEN_ATTR, '');
  el.id = 'loading-screen';
  document.body.appendChild(el);
};
const start = () => {
  // innerHTML doesn't run the <script>, so it is run here the way the browser runs it.
  document.body.innerHTML = renderToStaticMarkup(React.createElement(LoadingFallback));
  new Function(LOADING_FALLBACK_SCRIPT)();
};

beforeEach(() => {
  vi.useFakeTimers();
  reload = vi.fn();
  Object.defineProperty(window, 'location', { value: { href: 'http://localhost/', reload }, configurable: true });
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'location', { value: originalLocation, configurable: true });
  document.body.innerHTML = '';
});

describe('loading fallback', () => {
  it('is in the page hidden, and its script is self-contained', () => {
    const html = renderToStaticMarkup(React.createElement(LoadingFallback));
    expect(html).toContain(`id="${LOADING_FALLBACK_ID}" hidden=""`);
    expect(LOADING_FALLBACK_SCRIPT).not.toMatch(/\?\.|\bimport\b|require\(/);
  });

  it('shows only after a loading screen has stayed up for the full wait', () => {
    start();
    showLoadingScreen();
    vi.advanceTimersByTime(STUCK_AFTER_MS - 1000);
    expect(box().hidden).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(box().hidden).toBe(false);
    // The first time, only Reload is offered.
    expect(part('[data-part="reset"]').hidden).toBe(true);
  });

  it('never shows when no loading screen is up, and hides once the app opens', () => {
    start();
    vi.advanceTimersByTime(STUCK_AFTER_MS * 3);
    expect(box().hidden).toBe(true);
    showLoadingScreen();
    vi.advanceTimersByTime(STUCK_AFTER_MS + 1000);
    expect(box().hidden).toBe(false);
    document.getElementById('loading-screen')!.remove();
    vi.advanceTimersByTime(1000);
    expect(box().hidden).toBe(true);
  });

  it('starts the wait again when a loading screen comes back (a brief one while locking is not stuck)', () => {
    start();
    showLoadingScreen();
    vi.advanceTimersByTime(STUCK_AFTER_MS - 2000);
    document.getElementById('loading-screen')!.remove();
    vi.advanceTimersByTime(1000);
    showLoadingScreen();
    vi.advanceTimersByTime(STUCK_AFTER_MS - 2000);
    expect(box().hidden).toBe(true);
  });

  it('Reload remembers it was tried and reloads', () => {
    start();
    showLoadingScreen();
    vi.advanceTimersByTime(STUCK_AFTER_MS + 1000);
    part('[data-action="reload"]').click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(Number(sessionStorage.getItem(FALLBACK_RELOAD_KEY))).toBeGreaterThan(0);
  });

  it('offers the reset after a Reload from the notice did not help', () => {
    sessionStorage.setItem(FALLBACK_RELOAD_KEY, String(Date.now()));
    start();
    showLoadingScreen();
    vi.advanceTimersByTime(STUCK_AFTER_MS + 1000);
    expect(part('[data-part="reset"]').hidden).toBe(false);
  });

  it("the reset deletes only the app's caches and service worker, never student data, then reloads", async () => {
    vi.useRealTimers();
    localStorage.setItem('ascended_students_v2_local-guest-user', 'kept');
    const deleted: string[] = [];
    const unregister = vi.fn(async () => true);
    vi.stubGlobal('caches', {
      keys: async () => ['tallymetrics-static', 'tallymetrics-pages-abc', 'ascended-static', 'ascended-pages-abc', 'someone-else'],
      delete: async (key: string) => { deleted.push(key); return true; },
    });
    Object.defineProperty(navigator, 'serviceWorker', { value: { getRegistrations: async () => [{ unregister }] }, configurable: true });
    sessionStorage.setItem(FALLBACK_RELOAD_KEY, String(Date.now()));
    start();
    part('[data-action="reset"]').click();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(deleted.sort()).toEqual(['ascended-pages-abc', 'ascended-static', 'tallymetrics-pages-abc', 'tallymetrics-static']);
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('ascended_students_v2_local-guest-user')).toBe('kept');
    expect(sessionStorage.getItem(FALLBACK_RELOAD_KEY)).toBeNull();
    delete (navigator as unknown as Record<string, unknown>).serviceWorker;
  });

  it('the reset does nothing offline and says why', () => {
    const keys = vi.fn(async () => []);
    vi.stubGlobal('caches', { keys, delete: vi.fn() });
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    start();
    part('[data-action="reset"]').click();
    expect(keys).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(part('[data-part="message"]').hidden).toBe(false);
    expect(part('[data-part="message"]').textContent).toMatch(/offline/i);
    onLine.mockRestore();
  });

  it('reloads even if the browser never answers the reset', () => {
    vi.stubGlobal('caches', { keys: () => new Promise(() => {}), delete: vi.fn() });
    start();
    part('[data-action="reset"]').click();
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
