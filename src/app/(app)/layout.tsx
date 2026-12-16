
'use client';
import React, { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import AppHeader, { TopStrip } from '@/components/layout/app-header';
import StorageFailureBanner from '@/components/StorageFailureBanner';
import NewAddressBanner from '@/components/NewAddressBanner';
import { MENU_POSITION_EVENT, SIDEBAR_ENABLED_KEY, getMenuPosition, readSidebarEnabled } from '@/lib/ui-preferences';
import TopEdgeBar from '@/components/layout/TopEdgeBar';
import AppFooter from '@/components/layout/app-footer';
import StudentSidebar from '@/components/layout/student-sidebar';
import { SidebarProvider, SidebarRail } from '@/components/ui/sidebar';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { APP_NAME } from '@/lib/appConstants';

function KeyboardShortcutInitializer() {
  useKeyboardShortcuts();
  return null;
}

// Each page's own browser title, so screen readers announce where you are and tabs/history are told apart.
const PAGE_TITLES: [string, string][] = [
  ['/dashboard', 'Dashboard'],
  ['/data-entry', 'Data Entry'],
  ['/manage-sessions', 'Sessions'],
  ['/analysis-report', 'Reports'],
  ['/student-profile', 'Students'],
  ['/goal-templates', 'Goals'],
  ['/changelog', "What's New"],
  ['/settings', 'Settings'],
  ['/help', 'Help'],
  ['/privacy', 'Privacy Notice'],
  ['/progress-report', 'Progress Report'],
];

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { currentUser, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  // Pages whose footer should never be in view without scrolling (addresses end in a slash: /analysis-report/).
  const footerBelowScreen = pathname?.replace(/\/+$/, '') === '/analysis-report';
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const page = PAGE_TITLES.find(([prefix]) => pathname.startsWith(prefix))?.[1];
    document.title = page ? `${page} | ${APP_NAME}` : APP_NAME;
  }, [pathname]);
  const [isSidebarEnabled, setIsSidebarEnabled] = useState(true);

  // Settings → Menu bar position. At the bottom, the menu bar is part of the page, just above the footer (see the
  // layout below). Read from the class set on <html> before the first paint (menu-position.ts), so it doesn't jump;
  // the first render is the loading screen either way, so server and browser agree. The only place it is tracked.
  const [menuAtBottom, setMenuAtBottom] = useState(() => typeof document !== 'undefined' && document.documentElement.classList.contains('menu-bottom'));
  useEffect(() => {
    const check = () => setMenuAtBottom(getMenuPosition() === 'bottom');
    check();
    window.addEventListener(MENU_POSITION_EVENT, check);
    return () => window.removeEventListener(MENU_POSITION_EVENT, check);
  }, []);

  // Pages scroll inside <main>, not the window, so start each page at the top.
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [pathname]);

  // The window itself never needs to scroll (the app fills the screen and <main> scrolls), but iPad Safari can
  // still move it: focusing a field or closing a dialog scrolls the page up under Safari's floating tab bar,
  // whose blur then covers the menu bar ("hazy"), and Safari restores that position on reload. So the window is
  // put back at the top whenever it moves, except while a text field is focused (the on-screen keyboard
  // scrolls the page to keep the field in view; it is put back once the field loses focus).
  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!typing() && (window.scrollY !== 0 || window.scrollX !== 0)) window.scrollTo(0, 0);
      }, 150);
    };
    settle();
    window.addEventListener('scroll', settle, { passive: true });
    document.addEventListener('focusout', settle);
    window.addEventListener('pageshow', settle);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', settle);
      document.removeEventListener('focusout', settle);
      window.removeEventListener('pageshow', settle);
    };
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const storedSetting = window.localStorage.getItem(SIDEBAR_ENABLED_KEY);
        setIsSidebarEnabled(readSidebarEnabled(storedSetting));
      } catch {
        setIsSidebarEnabled(true);
      }
    }
  }, []);

  useEffect(() => {
    if (!loading && !currentUser) {
      router.replace('/login');
    }
  }, [currentUser, loading, router]);

  useEffect(() => {
    if (currentUser) {
      const pagesToPrefetch = [
        '/dashboard',
        '/data-entry',
        '/manage-sessions',
        '/analysis-report',
        '/goal-templates',
        '/student-profile',
        '/settings',
        '/help',
      ];
      
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        window.requestIdleCallback(() => {
          pagesToPrefetch.forEach(page => router.prefetch(page));
        });
      } else {
        setTimeout(() => {
          pagesToPrefetch.forEach(page => router.prefetch(page));
        }, 1000);
      }
    }
  }, [router, currentUser]);

  if (loading || !currentUser) {
    return (
      <div className="flex h-full flex-col bg-background text-foreground" data-loading-screen>
        <TopEdgeBar />
        <div className="flex flex-1 items-center justify-center">Loading application data...</div>
      </div>
    );
  }

  return (
    <SidebarProvider defaultOpen={isSidebarEnabled} className="h-full min-h-0">
      <KeyboardShortcutInitializer />
      {/* The app fills the screen exactly: the header stays at the top as part of the layout and only <main>
          scrolls (iPad Safari could leave a position: sticky header drawn hazy after a dialog closed).
          flex-1 min-w-0: fill the width of the SidebarProvider's flex row instead of shrinking to the content. */}
      <div className="flex flex-1 min-w-0 flex-col h-full min-h-0 bg-background">
        {/* For keyboard and screen-reader users: jumps past the menu bar and sidebar (shown when focused). */}
        <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">
          Skip to main content
        </a>
        <TopStrip />
        {!menuAtBottom && <AppHeader />}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {isSidebarEnabled ? (
            <>
              <StudentSidebar />
              <SidebarRail />
            </>
          ) : null}
          <main ref={mainRef} id="main-content" tabIndex={-1} className="flex flex-1 min-w-0 min-h-0 flex-col overflow-y-auto focus:outline-none">
            {/* Storage failures stay visible on every page until fixed or dismissed. */}
            <NewAddressBanner />
            <StorageFailureBanner />
            {/* On Reports the page is at least as tall as the screen, so the footer (copyright, privacy notice,
                hotkeys) sits just below it and is reached by scrolling down, even when the open tab is short.
                flex: 1 0 auto keeps the content's own height as the base: with flex-1 (a zero base) plus a minimum
                height, a long page was held to exactly one screen and overflowed it, so the bottom menu bar and the
                footer were drawn partway down the charts. */}
            <div className={`${footerBelowScreen ? 'flex-[1_0_auto] min-h-full' : 'flex-1'} p-4 sm:p-6 lg:p-8`}>
              {children}
            </div>
            {/* Menu bar at the bottom: after the page and above the footer. It sticks to the bottom of the screen
                while the page scrolls, and the footer (privacy notice, hotkeys) comes below it at the end. */}
            {menuAtBottom && <AppHeader atBottom />}
            <AppFooter />
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
