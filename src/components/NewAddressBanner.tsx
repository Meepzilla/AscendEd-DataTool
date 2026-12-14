'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { MapPin, X } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { APP_NAME, APP_URL, OLD_APP_HOST_PREFIX } from '@/lib/appConstants';

/** True when the app is open at its old address (ascended-datatool.…), not at APP_URL or a preview. */
export function isOldAddress(hostname: string): boolean {
  return hostname.startsWith(OLD_APP_HOST_PREFIX);
}

// Shown only at the old address. Data stays with the address it was entered at, so it can't follow the app to
// the new one by itself: the banner walks the user through a backup here and a restore there. "Not now" hides it
// until the app is next opened.
export default function NewAddressBanner() {
  const [show, setShow] = useState(false);
  // Read after the first render, so the server-rendered page and the browser's first render agree.
  useEffect(() => {
    setShow(isOldAddress(window.location.hostname));
  }, []);
  if (!show) return null;
  return (
    <div className="px-4 pt-4 sm:px-6 lg:px-8" role="status">
      <Alert>
        <MapPin className="h-4 w-4" aria-hidden />
        <AlertTitle>{APP_NAME} has a new address</AlertTitle>
        <AlertDescription className="space-y-2">
          <p>
            The app now lives at{' '}
            <a href={APP_URL} className="font-medium underline hover:text-primary" target="_blank" rel="noopener noreferrer">
              {APP_URL.replace('https://', '')}
            </a>
            . This address will stop being updated. Your students and sessions are saved under this address, so move
            them across once:
          </p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              Here, go to <Link href="/settings" className="underline hover:text-primary">Settings</Link> and choose{' '}
              <strong>Back Up Now</strong>.
            </li>
            <li>Open the new address (on an iPad, add it to the Home Screen again).</li>
            <li>There, go to Settings, choose <strong>Restore from Backup</strong> and pick the backup file.</li>
            <li>Once your data shows up there, remove the old Home Screen icon.</li>
          </ol>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" size="sm" variant="outline" onClick={() => setShow(false)}>
              <X className="mr-1 h-4 w-4" aria-hidden /> Not now
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}
