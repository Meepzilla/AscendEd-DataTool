'use client';

import React from 'react';
import { LogoMark, Wordmark } from '@/components/brand/Logo';

// A plain version of the menu bar for screens shown before the app itself (the passcode lock screen and the
// loading screens). iPadOS blurs the top edge of a page unless a solid bar is pinned there, and it keeps that blur
// after the real menu bar appears; with this bar in the same place and color, the top edge is never blurred.
// Same position, padding and height as AppHeader.

export default function TopEdgeBar() {
  return (
    <>
      <div aria-hidden className="h-[65px] w-full shrink-0" />
      <div
        className="fixed inset-x-0 top-0 z-40 border-b bg-card"
        style={{
          paddingTop: 'calc(env(safe-area-inset-top) / var(--body-zoom))',
          paddingLeft: 'calc(env(safe-area-inset-left) / var(--body-zoom))',
          paddingRight: 'calc(env(safe-area-inset-right) / var(--body-zoom))',
        }}
      >
        <div className="flex h-16 items-center gap-2 px-4 sm:px-6 lg:px-8">
          <LogoMark className="h-6 w-6" variant="small" />
          <Wordmark className="text-foreground" />
        </div>
      </div>
    </>
  );
}
