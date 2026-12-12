'use client';

import { APP_UPDATED_ELSEWHERE_MESSAGE, GENERIC_ERROR_MESSAGE, isChunkLoadError } from '@/lib/error-message';
import { flushWrites } from '@/lib/secure-store';

// Last-resort error screen, used when the app's main layout itself fails. Plain HTML and inline styles,
// since the app's styles and components may be what failed. Shows a generic message only: the raw
// error can carry student IDs and other identifiers, so it is never rendered here. The in-memory
// error log is not reachable from this screen (it lives in the layout that failed), so the raw
// error is not recorded anywhere from here either.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Like every other reload in the app, save pending writes first, so a save still being encrypted or
  // written isn't cut off. A tab left on an earlier version (another tab updated the app) needs the reload.
  const reloadPage = () => { void flushWrites().catch(() => {}).finally(() => window.location.reload()); };
  const updatedElsewhere = isChunkLoadError(error);
  const version = [process.env.NEXT_PUBLIC_APP_VERSION, process.env.NEXT_PUBLIC_BUILD_ID && `(build ${process.env.NEXT_PUBLIC_BUILD_ID})`].filter(Boolean).join(' ');
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: 24, background: '#0b1220', color: '#e5e7eb' }}>
        <h1 style={{ fontSize: 20 }}>Something went wrong</h1>
        <p>Your students and sessions are still saved on this device.</p>
        <p>{updatedElsewhere ? APP_UPDATED_ELSEWHERE_MESSAGE : GENERIC_ERROR_MESSAGE}</p>
        {version ? <p style={{ fontSize: 12, color: '#9ca3af' }}>Version {version}</p> : null}
        <button onClick={reset} style={{ marginRight: 8, padding: '8px 14px' }}>Try Again</button>
        <button onClick={reloadPage} style={{ padding: '8px 14px' }}>Reload</button>
      </body>
    </html>
  );
}
