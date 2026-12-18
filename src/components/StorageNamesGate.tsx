'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { legacyDataCopy, moveToCurrentNames, type StorageNamesOutcome } from '@/lib/storage-name-migration';
import { Button } from '@/components/ui/button';
import { saveTextFile } from '@/lib/save-file';

// Holds the app back until the device's stored data is under the current names (storage-name-migration.ts). On a
// device that is already, this is one quick check. When the data moves, the page reloads. The app never starts while
// data is still under the old names: it would open empty. Instead this asks for other Tallymetrics tabs to be closed
// (or says the move couldn't finish) and tries again.

export const SW_COUNT_WINDOWS_MESSAGE = 'COUNT_WINDOW_CLIENTS';
const COUNT_TIMEOUT_MS = 2000;

/**
 * Whether this is the only Tallymetrics tab or window open. The Android app has only one. In a browser the service
 * worker counts the open windows, whatever version they run; without a reply (no worker in control yet, or one from
 * before 5.9.4 that doesn't answer) it counts as not alone, until the new worker is in use. A browser without
 * service workers can't count: there it counts as alone, as does a build that never registers a worker, and a
 * browser where no worker is registered at all (blocked, or cleared), since nothing would ever take control to count.
 */
export async function isOnlyAppWindow(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if ((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) return true;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return true;
  if (process.env.NEXT_PUBLIC_STATIC_EXPORT !== 'true') return true;
  const controller = navigator.serviceWorker.controller;
  if (!controller) {
    try {
      return !(await navigator.serviceWorker.getRegistration());
    } catch {
      return true;
    }
  }
  return new Promise<boolean>(resolve => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), COUNT_TIMEOUT_MS);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      const count = (event.data as { count?: unknown } | null)?.count;
      resolve(typeof count === 'number' && count <= 1);
    };
    try {
      controller.postMessage({ type: SW_COUNT_WINDOWS_MESSAGE }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}

function downloadDeviceCopy() {
  const { fileName, text } = legacyDataCopy();
  void saveTextFile(fileName, text).catch(() => false);
}

type GateState = 'checking' | 'ready' | Extract<StorageNamesOutcome, 'not-alone' | 'failed'>;

export default function StorageNamesGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<GateState>('checking');
  const running = useRef(false);

  // `alone`: how to tell whether other tabs are open; the person saying they closed them skips the count.
  const attempt = useCallback(async (alone: () => Promise<boolean> = isOnlyAppWindow) => {
    if (running.current) return;
    running.current = true;
    let outcome: StorageNamesOutcome;
    try {
      outcome = await moveToCurrentNames(alone);
    } catch {
      outcome = 'failed';
    }
    running.current = false;
    if (outcome === 'moved') window.location.reload();
    else setState(outcome === 'current' ? 'ready' : outcome);
  }, []);

  useEffect(() => { void attempt(); }, [attempt]);

  // While waiting for other tabs to close, try again when this tab comes back into view, or when the new service
  // worker takes control (it can count the windows; an older one can't).
  useEffect(() => {
    if (state !== 'not-alone') return;
    const retry = () => { if (document.visibilityState === 'visible') void attempt(); };
    document.addEventListener('visibilitychange', retry);
    window.addEventListener('focus', retry);
    navigator.serviceWorker?.addEventListener('controllerchange', retry);
    const timer = window.setInterval(retry, 5000);
    return () => {
      document.removeEventListener('visibilitychange', retry);
      window.removeEventListener('focus', retry);
      navigator.serviceWorker?.removeEventListener('controllerchange', retry);
      window.clearInterval(timer);
    };
  }, [state, attempt]);

  if (state === 'ready') return <>{children}</>;
  if (state === 'checking') return <div className="flex h-full min-h-screen flex-col bg-background" data-loading-screen />;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <div role="alert" className="max-w-md space-y-4 rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
        <h1 className="text-lg font-semibold">Finishing the update</h1>
        {state === 'not-alone' ? (
          <>
            <p className="text-sm text-muted-foreground">
              Tallymetrics is moving your data to its new name. This happens once, and only while no other Tallymetrics
              tab or window is open. Close any others and this continues by itself.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void attempt()}>Try again</Button>
              <Button type="button" variant="outline" onClick={() => void attempt(async () => true)}>
                No other tabs are open: continue
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Your data couldn&apos;t be moved to the new name, so nothing was changed and it is all still on this device.
              This can happen when the device&apos;s storage is full: free some space, then try again.
            </p>
            <p className="text-sm text-muted-foreground">
              Before freeing space, you can save a copy of the data as it is stored on this device (anything protected
              by your passcode stays encrypted in it). Keep it somewhere safe: it is for getting help if something goes
              wrong, not a backup you can restore in Settings.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void attempt()}>Try again</Button>
              <Button type="button" variant="outline" onClick={downloadDeviceCopy}>Save a copy of my data</Button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
