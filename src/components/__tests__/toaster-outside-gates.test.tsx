import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// The update notices ServiceWorkerRegistration shows must be seen while the passcode lock (or the storage-names
// gate) is showing: the Toaster can't be inside AppProviders, which renders only the gate then.

vi.mock('next/font/google', () => ({ Inter: () => ({ variable: 'font-inter' }) }));
vi.mock('../../app/globals.css', () => ({}));
vi.mock('@/providers/app-providers', () => ({ default: () => <div data-locked /> }));
vi.mock('@/components/ui/toaster', () => ({ Toaster: () => <div data-toaster /> }));
vi.mock('@/components/ServiceWorkerRegistration', () => ({ default: () => <div data-sw /> }));
vi.mock('@/components/LoadingFallback', () => ({ default: () => null }));

describe('root layout', () => {
  it('renders the Toaster even while the gates show only the lock screen', async () => {
    const { default: RootLayout } = await import('../../app/layout');
    const html = renderToStaticMarkup(<RootLayout><main data-page /></RootLayout>);
    expect(html).toContain('data-locked');
    expect(html).not.toContain('data-page');
    expect(html).toContain('data-toaster');
    expect(html).toContain('data-sw');
  });
});
