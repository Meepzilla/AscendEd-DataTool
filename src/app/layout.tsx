import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google'; // Standard way to import Google Fonts in Next.js
import './globals.css'; // Import global CSS styles
import { Toaster } from "@/components/ui/toaster"; // Import Toaster component for displaying notifications
import AppProviders from '@/providers/app-providers'; // Import AppProviders for wrapping the application with context providers
import ServiceWorkerRegistration from '@/components/ServiceWorkerRegistration';
import { DISPLAY_SCALE_SCRIPT } from '@/lib/display-scale';
import { STORAGE_NAMES_SCRIPT } from '@/lib/storage-names';
import LoadingFallback from '@/components/LoadingFallback';

// Initialize the Inter font with Latin subset and define a CSS variable for it.
// This uses Next.js's built-in font optimization.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

// Metadata for the application, used for SEO and browser tab titles.
// The <title> is set in <head> below so it is in the exported HTML.
export const metadata: Metadata = {
  description: 'Advanced Student Goal Data Capture App by Tallymetrics',
};

export const viewport: Viewport = {
  themeColor: '#0a111f',
  // Edge to edge, with safe-area padding in globals.css (see display-scale.ts).
  viewportFit: 'cover',
};

/**
 * RootLayout component.
 * This component defines the overall HTML structure for the application.
 * It wraps all pages and ensures global elements like fonts, CSS, and providers are applied.
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode; // React children to be rendered within this layout
}>) {
  return (
    // Dark by default; the theme setting (theme.ts) swaps the classes before the first paint.
    <html lang="en" className="dark">
      <head>
        {/* Home Screen app tags. Written here rather than in `metadata`, which Next.js streams into the
            page after it loads; Safari reads these when the app is added to the Home Screen. */}
        <title>Tallymetrics - Student Goal Tracker</title>
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        {/* The browser tab icon: the Tallymetrics tally mark. */}
        <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48 64x64" />
        <link rel="icon" href="/icons/favicon.svg" type="image/svg+xml" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Tallymetrics" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black" />
        {/* Internal tool: keep it out of search engines. */}
        <meta name="robots" content="noindex, nofollow" />
      </head>
      {/* Apply font-body CSS variable and antialiased class for smoother text rendering. */}
      <body className={`${inter.variable} font-body antialiased`}>
        {/* A new device starts on the current storage names (storage-names.ts). First: the scripts after it read storage. */}
        <script dangerouslySetInnerHTML={{ __html: STORAGE_NAMES_SCRIPT }} />
        {/* Applies the Display Size setting (see Settings) before the page first paints. */}
        <script dangerouslySetInnerHTML={{ __html: DISPLAY_SCALE_SCRIPT }} />
        {/* A way out of a loading screen that never finishes, even if the app's code doesn't start. */}
        <LoadingFallback />
        {/* AppProviders wrap the entire application to provide global contexts (e.g., auth, data). */}
        <AppProviders>
          {children} {/* Renders the current page component or nested layouts */}
          <Toaster /> {/* Renders toast notifications across the application */}
        </AppProviders>
        {/* Outside the passcode lock, so updates are fetched and applied while the lock screen is showing. */}
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
