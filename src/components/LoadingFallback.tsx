import React from 'react';
import { LOADING_FALLBACK_ID, LOADING_FALLBACK_SCRIPT } from '@/lib/loading-fallback';

// The notice offered when a loading screen never finishes (see loading-fallback.ts). It is part of the page's
// HTML, hidden, and its own script shows it and handles its buttons, so it works even when the app's code never
// starts. React leaves it alone after the page loads (suppressHydrationWarning: the script may already have
// changed its hidden attributes by then). Display classes go on inner elements only: in Tailwind 3 a class like
// `flex` would override the `hidden` attribute.

export default function LoadingFallback() {
  return (
    <>
      <div id={LOADING_FALLBACK_ID} hidden role="alert" suppressHydrationWarning>
        <div className="fixed inset-x-0 bottom-0 z-[100] p-4" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
          <div className="mx-auto max-w-md space-y-3 rounded-lg border bg-card p-4 text-card-foreground shadow-lg">
            <p className="font-medium">Tallymetrics is taking longer than usual to open.</p>
            <p className="text-sm text-muted-foreground">Reload usually fixes this. Student data on this device isn&apos;t affected.</p>
            <button
              type="button"
              data-action="reload"
              className="h-10 w-full rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Reload
            </button>
            <div data-part="reset" hidden suppressHydrationWarning>
              <div className="space-y-2 border-t pt-3">
                <p className="text-sm text-muted-foreground">
                  Still not opening? Reset the app&apos;s stored files: they are downloaded again (this needs an internet
                  connection). Student data on this device is kept.
                </p>
                <button
                  type="button"
                  data-action="reset"
                  className="h-10 w-full rounded-md border bg-background px-4 text-sm font-medium disabled:opacity-50"
                  suppressHydrationWarning
                >
                  Reset app files and reload
                </button>
              </div>
            </div>
            <p data-part="message" hidden className="text-sm" aria-live="polite" suppressHydrationWarning />
          </div>
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: LOADING_FALLBACK_SCRIPT }} />
    </>
  );
}
