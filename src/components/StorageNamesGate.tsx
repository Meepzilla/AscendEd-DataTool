'use client';

import React, { useEffect, useState } from 'react';
import { moveToCurrentNames } from '@/lib/storage-name-migration';

// Holds the app back until the device's stored data is under the current names (storage-name-migration.ts). On a device
// that is already, this is one quick check. When the data moves, the page reloads onto the new names; when it can't
// move now (another tab is open, or a copy failed), the app opens on the old names as before.

export const SW_COUNT_WINDOWS_MESSAGE = 'COUNT_WINDOW_CLIENTS';
const COUNT_TIMEOUT_MS = 2000;

/**
 * Whether this is the only Tallymetrics tab or window open. The Android app has only one. In a browser the service
 * worker counts the open windows, whatever version they run; without a reply (no worker in control yet, or one from
 * before 5.9.4 that doesn't answer) it counts as not alone, which only means waiting for a later launch.
 */
export async function isOnlyAppWindow(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if ((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) return true;
  const controller = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null;
  if (!controller) return false;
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

export default function StorageNamesGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    moveToCurrentNames(isOnlyAppWindow).then(
      outcome => {
        if (cancelled) return;
        if (outcome === 'moved') window.location.reload();
        else setReady(true);
      },
      () => { if (!cancelled) setReady(true); },
    );
    return () => { cancelled = true; };
  }, []);
  if (!ready) return <div className="flex h-full min-h-screen flex-col bg-background" data-loading-screen />;
  return <>{children}</>;
}
