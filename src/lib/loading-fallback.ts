// A way out of a loading screen that never finishes. The loading screens (before the passcode screen, and while
// the app's data loads) are in the page's HTML, so they show even when the app's own code never starts: for
// example when a stored copy of the app is out of step with the files the site now serves. Nothing on those
// screens could be tapped, so the only way out was to force-quit, which doesn't always help.
//
// This script is written into every page and runs before the app's code, so it works whether or not the app
// starts. Once a loading screen has stayed up for STUCK_AFTER_MS, it shows a notice with Reload. After a Reload
// from the notice hasn't helped, it also offers to reset the app's stored files: it deletes the service worker's
// caches and unregisters it, so the next load downloads the app again. It never touches student data (local
// storage and IndexedDB) and doesn't run offline, where the app couldn't be downloaded again.
//
// The function is turned into a string for an inline <script> (like display-scale.ts), so it must stay
// self-contained and use only plain syntax every supported iPad runs: no imports, no helpers, no optional chaining.

/** Marks a loading screen. The notice shows only while an element with this attribute is on the page. */
export const LOADING_SCREEN_ATTR = 'data-loading-screen';
export const LOADING_FALLBACK_ID = 'loading-fallback';
/** How long a loading screen stays up before the notice offers a way out. */
export const STUCK_AFTER_MS = 10_000;
/** sessionStorage: when Reload was last tapped on the notice (the reset is offered once that hasn't helped). */
export const FALLBACK_RELOAD_KEY = 'tallymetrics_loading_reload_at';
/** How long after a Reload from the notice a loading screen that is still stuck counts as Reload not helping. */
export const RELOAD_HELP_WINDOW_MS = 5 * 60_000;
/** The service worker's caches (scripts/sw-template.js), under their current and pre-5.9.3 names. Only these are deleted. */
export const APP_CACHE_PREFIXES = ['tallymetrics-', 'ascended-'];

export function runLoadingFallback(config: {
  attr: string;
  id: string;
  stuckAfter: number;
  reloadKey: string;
  reloadWindow: number;
  cachePrefixes: string[];
}) {
  const box = document.getElementById(config.id);
  if (!box || box.getAttribute('data-ready')) return;
  box.setAttribute('data-ready', '1');
  const reloadButton = box.querySelector('[data-action="reload"]') as HTMLElement | null;
  const resetGroup = box.querySelector('[data-part="reset"]') as HTMLElement | null;
  const resetButton = box.querySelector('[data-action="reset"]') as HTMLButtonElement | null;
  const message = box.querySelector('[data-part="message"]') as HTMLElement | null;
  let stuckSince = 0;
  let resetting = false;

  const reloadedRecently = function () {
    try {
      const at = Number(window.sessionStorage.getItem(config.reloadKey));
      return at > 0 && Date.now() - at < config.reloadWindow;
    } catch (e) {
      return false;
    }
  };
  const say = function (text: string) {
    if (message) {
      message.textContent = text;
      message.hidden = !text;
    }
  };

  const check = function () {
    const loading = !!document.querySelector('[' + config.attr + ']');
    if (!loading) {
      stuckSince = 0;
      if (!box!.hidden) box!.hidden = true;
      return;
    }
    if (!stuckSince) stuckSince = Date.now();
    if (Date.now() - stuckSince < config.stuckAfter || !box!.hidden) return;
    if (resetGroup) resetGroup.hidden = !reloadedRecently();
    box!.hidden = false;
  };

  if (reloadButton) {
    reloadButton.addEventListener('click', function () {
      try { window.sessionStorage.setItem(config.reloadKey, String(Date.now())); } catch (e) { /* storage unavailable */ }
      window.location.reload();
    });
  }

  if (resetButton) {
    resetButton.addEventListener('click', function () {
      if (resetting) return;
      if (navigator.onLine === false) {
        say("You're offline. Connect to the internet first: resetting downloads the app again.");
        return;
      }
      resetting = true;
      resetButton!.disabled = true;
      say('Resetting…');
      let done = false;
      const finish = function () {
        if (done) return;
        done = true;
        try { window.sessionStorage.removeItem(config.reloadKey); } catch (e) { /* storage unavailable */ }
        window.location.reload();
      };
      // Reload even if the browser never answers, so the button can't leave the screen stuck again.
      window.setTimeout(finish, 5000);
      const work: Promise<unknown>[] = [];
      if (window.caches && window.caches.keys) {
        work.push(window.caches.keys().then(function (keys) {
          return Promise.all(keys
            .filter(function (key) { return config.cachePrefixes.some(function (prefix) { return key.indexOf(prefix) === 0; }); })
            .map(function (key) { return window.caches.delete(key); }));
        }));
      }
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        work.push(navigator.serviceWorker.getRegistrations().then(function (registrations) {
          return Promise.all(registrations.map(function (registration) { return registration.unregister(); }));
        }));
      }
      Promise.all(work).then(finish, finish);
    });
  }

  check();
  window.setInterval(check, 1000);
}

export const LOADING_FALLBACK_SCRIPT = `(${runLoadingFallback.toString()})(${JSON.stringify({
  attr: LOADING_SCREEN_ATTR,
  id: LOADING_FALLBACK_ID,
  stuckAfter: STUCK_AFTER_MS,
  reloadKey: FALLBACK_RELOAD_KEY,
  reloadWindow: RELOAD_HELP_WINDOW_MS,
  cachePrefixes: APP_CACHE_PREFIXES,
})})`;
