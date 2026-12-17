// Display size: zooms the whole app out on devices where it feels too large (mainly iPad, where a
// Home Screen app can't be pinch-zoomed below 100%). It works like pinch-zoom by setting the
// viewport's scale, so everything shrinks together, including layouts sized in pixels.

import { KEY_PREFIX } from './storage-names';

export const DISPLAY_SCALE_KEY = `${KEY_PREFIX}display_scale`;
export const DISPLAY_SCALE_OPTIONS = [1, 0.9, 0.8, 0.7] as const;
export const TABLET_DEFAULT_SCALE = 0.8;

/**
 * Applies the display scale to the viewport meta tag(s): `scale` when given, otherwise the stored
 * setting or the device default. Tablets (touch screens at least 600px on their short side) default
 * to 0.8 (TABLET_DEFAULT_SCALE). On iPad/iPhone, `maximum-scale` stops Safari from zooming in when a text
 * box is focused; iOS still allows pinch-zoom regardless.
 *
 * The layout width is given explicitly (screen width / scale): iPad Safari keeps `width=device-width`
 * as the layout width even when zoomed out, which left the app filling only part of the screen. The
 * width is recalculated when the device rotates.
 *
 * `viewport-fit=cover` with safe-area padding (globals.css) keeps the menu bar below the status bar in the
 * Home Screen app, where iPadOS otherwise draws the page under the status bar's blur.
 *
 * Next.js adds its own default viewport tag after the page loads, so this updates every viewport tag
 * and watches <head> to re-apply when one is added or reset. Kept self-contained so it can also run
 * as an inline script before the page first paints.
 */
export function applyDisplayScale(scale?: number) {
  try {
    // The start of the app's localStorage keys (storage-names.ts). Worked out here, not imported: this function is
    // also serialized into an inline script.
    const prefix = window.localStorage.getItem('tallymetrics_storage_names_v1') === '1' ? 'tallymetrics_' : 'ascended_';
    // The menu bar's position (menu-position.ts), set here too so the first paint already has it.
    if (scale === undefined) document.documentElement.classList.toggle('menu-bottom', window.localStorage.getItem(prefix + 'menu_position') === 'bottom');
    // The color theme (theme.ts): light and pastel take off "dark"; high contrast adds "theme-contrast" and pastel
    // "theme-pastel". Only on the first
    // run (the page still has the default classes), so it isn't re-applied on every viewport change.
    if (scale === undefined && !(window as unknown as { __themeApplied?: boolean }).__themeApplied) {
      (window as unknown as { __themeApplied?: boolean }).__themeApplied = true;
      const theme = window.localStorage.getItem(prefix + 'theme');
      document.documentElement.classList.toggle('dark', theme !== 'light' && theme !== 'pastel');
      document.documentElement.classList.toggle('theme-contrast', theme === 'contrast');
      document.documentElement.classList.toggle('theme-pastel', theme === 'pastel');
      // A hardware keyboard (an iPad's keyboard case): "has-keyboard" brings back the keyboard shortcut hints that
      // touch screens hide (the `touch:` variant). Noted from a key pressed with Alt/Ctrl/Cmd, a key the on-screen
      // keyboard doesn't have, or any key outside a text box (the on-screen keyboard only types into text boxes),
      // and remembered on the device.
      if (window.localStorage.getItem(prefix + 'has_keyboard') === '1') document.documentElement.classList.add('has-keyboard');
      const noteKeyboard = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const typing = !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
        if (!(e.altKey || e.ctrlKey || e.metaKey || /^(Tab|Escape|Arrow)/.test(e.key) || !typing)) return;
        document.documentElement.classList.add('has-keyboard');
        try { window.localStorage.setItem(prefix + 'has_keyboard', '1'); } catch { /* for this visit */ }
        document.removeEventListener('keydown', noteKeyboard, true);
      };
      if (!document.documentElement.classList.contains('has-keyboard')) document.addEventListener('keydown', noteKeyboard, true);
    }
    const state = window as unknown as { __displayScale?: number; __displayScaleObserver?: MutationObserver };
    if (scale !== undefined) state.__displayScale = scale;
    if (state.__displayScale === undefined) {
      const stored = Number(window.localStorage.getItem(prefix + 'display_scale'));
      const isTablet = window.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) >= 600;
      state.__displayScale = stored > 0 ? stored : isTablet ? 0.8 : 1;
    }
    const value = state.__displayScale;
    let content = 'width=device-width, initial-scale=1';
    if (value !== 1) {
      const landscape = window.matchMedia('(orientation: landscape)').matches;
      const deviceWidth = landscape ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
      content = `width=${Math.round(deviceWidth / value)}, initial-scale=${value}`;
      // iPad/iPhone only: without maximum-scale, Safari zooms in when a text box is focused and keeps that zoom
      // (even across reloads), drawing the header blurry. iOS still allows pinch-zoom with it. Android honors
      // it and would block pinch-zoom, so it is left off there. (iPadOS reports itself as a Mac with touch.)
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 0);
      if (isIOS) content += `, maximum-scale=${value}`;
    }
    // The page draws edge to edge and keeps its content out of the status bar and home indicator itself
    // (padding by the safe-area insets in globals.css), so the menu bar never sits under the status bar's blur.
    content += ', viewport-fit=cover';

    const metas = document.querySelectorAll('meta[name="viewport"]');
    if (metas.length === 0) {
      const meta = document.createElement('meta');
      meta.setAttribute('name', 'viewport');
      meta.setAttribute('content', content);
      document.head.appendChild(meta);
    }
    metas.forEach(meta => {
      if (meta.getAttribute('content') !== content) meta.setAttribute('content', content);
    });

    if (!state.__displayScaleObserver) {
      state.__displayScaleObserver = new MutationObserver(() => applyDisplayScale());
      state.__displayScaleObserver.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['content'] });
      window.matchMedia('(orientation: landscape)').addEventListener('change', () => applyDisplayScale());
    }
  } catch {
    // Keep the default viewport.
  }
}

/** Inline script for the root layout, so the scale is set before the first paint. */
export const DISPLAY_SCALE_SCRIPT = `(${applyDisplayScale.toString()})()`;

export function setDisplayScale(scale: number) {
  try {
    window.localStorage.setItem(DISPLAY_SCALE_KEY, String(scale));
  } catch {
    // Not saved; still applied for this visit.
  }
  applyDisplayScale(scale);
}

/** The scale currently applied (the stored setting or the device default). */
export function getCurrentDisplayScale(): number {
  return (window as unknown as { __displayScale?: number }).__displayScale ?? 1;
}
