// Browser test for moving a device's stored data to the current storage names (src/lib/storage-name-migration.ts),
// run after `npm run build:static`. In Chromium, with the built app served from out/. Since 5.11.0 the app only runs on
// the current names, so a device with data under the old ones is held on a "Finishing the update" screen until it moves:
//
// 1. A device as 5.9.3 left it (a theme setting and the lists under the old names), opened while another tab is open:
//    the update screen shows, not the app, and nothing moves, even once the service worker is in control.
// 2. The other tab closes: the data moves by itself, the page reloads once, and the students and the theme are there.
//    A further launch changes nothing.
// 3. The same device opened in a single tab before any service worker is installed: it moves as soon as the worker
//    takes control.
// 4. "No other tabs are open: continue" moves it at once.
// 5. A new device (nothing stored) starts on the current names straight away.
//
// Exits non-zero with a list of every failure.

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { chromium } from 'playwright';

const OUT = normalize(join(import.meta.dirname, '..', 'out'));
if (!existsSync(join(OUT, 'index.html'))) {
  console.error('out/ is missing: run `npm run build:static` first.');
  process.exit(1);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const file = normalize(join(OUT, decodeURIComponent(url.pathname)));
  if (file !== OUT && !file.startsWith(OUT + sep)) { res.writeHead(403).end(); return; }
  let target = file;
  if (existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index.html');
  if (!existsSync(target)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(target)] ?? 'application/octet-stream' }).end(readFileSync(target));
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const APP = `http://127.0.0.1:${server.address().port}`;

const failures = [];
const fail = (message) => { failures.push(message); console.error(`FAIL: ${message}`); };
const check = (ok, message) => { if (!ok) fail(message); };

let browser;
try {
  browser = await chromium.launch();
} catch (error) {
  const fallback = '/opt/pw-browsers/chromium';
  if (!existsSync(fallback)) throw error;
  browser = await chromium.launch({ executablePath: fallback });
}

const UID = 'local-guest-user';
const students = [
  { id: 'stu-ava', name: 'Ava Migration', goals: [], createdAt: '2026-01-01T00:00:00.000Z', userId: UID, isArchived: false },
  { id: 'stu-ben', name: 'Ben Migration', goals: [], createdAt: '2026-01-01T00:00:00.000Z', userId: UID, isArchived: false },
];
const sessions = [{ sessionId: 'ses-1', studentId: 'stu-ava', studentName: 'Ava Migration', date: '2026-10-05', time: '09:00', endTime: '09:30', goals: [] }];
const LEGACY_SEED = {
  ascended_passcode_decision_v1: JSON.stringify({ v: 1, choice: 'opted-out', at: new Date().toISOString() }),
  ascended_theme: 'light',
  [`ascended_students_v2_${UID}`]: JSON.stringify(students),
  [`ascended_sessions_v2_${UID}`]: JSON.stringify(sessions),
};

/** The device's storage, as the page sees it. */
const inspect = (page) => page.evaluate(async () => {
  const keys = Object.keys(localStorage).sort();
  const databases = (await indexedDB.databases()).map(d => d.name).sort();
  const countRows = (name) => new Promise((resolve) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('students')) { db.close(); resolve(-1); return; }
      const count = db.transaction('students').objectStore('students').count();
      count.onsuccess = () => { db.close(); resolve(count.result); };
    };
    request.onerror = () => resolve(-1);
  });
  return {
    keys,
    databases,
    flag: localStorage.getItem('tallymetrics_storage_names_v1'),
    currentRows: databases.includes('tallymetrics') ? await countRows('tallymetrics') : null,
    legacyRows: databases.includes('ascended-datatool') ? await countRows('ascended-datatool') : null,
    dark: document.documentElement.classList.contains('dark'),
    text: document.body.innerText,
  };
});

const waitForApp = (page) => page.waitForFunction(() => !document.querySelector('[data-loading-screen]') && !document.body.innerText.includes('Finishing the update') && document.body.innerText.length > 50, null, { timeout: 30000 });
const waitForUpdateScreen = (page) => page.waitForFunction(() => document.body.innerText.includes('Finishing the update'), null, { timeout: 30000 });

/** A browser profile holding what 5.9.3 left, with a page open on the site but not on the app. */
async function legacyProfile() {
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const other = await context.newPage();
  await other.goto(`${APP}/manifest.webmanifest`);
  await other.evaluate((seed) => { for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); }, LEGACY_SEED);
  return { context, other };
}

async function checkMoved(page, label) {
  const state = await inspect(page);
  check(state.flag === '1', `${label}: the move should be recorded`);
  check(state.keys.every(k => !k.startsWith('ascended_') && !k.startsWith('__ascended_')), `${label}: no key should be left under the old names: ${state.keys.filter(k => k.includes('ascended'))}`);
  check(state.keys.includes('tallymetrics_theme'), `${label}: the theme should be under the new name`);
  check(!state.databases.includes('ascended-datatool'), `${label}: there should be no old database: ${state.databases}`);
  check(!state.dark, `${label}: the light theme should still apply`);
  await page.goto(`${APP}/student-profile/`, { waitUntil: 'load' });
  await waitForApp(page);
  await page.waitForFunction(() => document.body.innerText.includes('Ava Migration'), null, { timeout: 15000 }).catch(() => {});
  const after = await inspect(page);
  check(after.text.includes('Ava Migration') && after.text.includes('Ben Migration'), `${label}: the students should show after the move`);
  check(after.currentRows === 2, `${label}: the database should hold the 2 students (has ${after.currentRows})`);
}

try {
  // ---- 1. Another tab open: the update screen, and nothing moves ----
  {
    const { context, other } = await legacyProfile();
    const page = await context.newPage();
    page.on('pageerror', e => fail(`page error: ${e.message}`));
    await page.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
    await waitForUpdateScreen(page);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 }).catch(() => fail('the service worker should take control'));
    await page.waitForTimeout(6000); // past a retry, now that the worker can count the tabs
    let state = await inspect(page);
    check(state.text.includes('Finishing the update'), 'with another tab open, the update screen should stay');
    check(!state.text.includes('Ava Migration'), 'the app must not open while the data is under the old names');
    check(state.flag === null, 'with another tab open the data must not move');
    check(state.keys.every(k => !k.startsWith('tallymetrics_')), `nothing should be stored under the new names while another tab is open: ${state.keys.filter(k => k.startsWith('tallymetrics_'))}`);

    // ---- 2. The other tab closes: it moves by itself and reloads once ----
    let loads = 0;
    page.on('load', () => { loads++; });
    await other.close();
    await page.waitForFunction(() => localStorage.getItem('tallymetrics_storage_names_v1') === '1', null, { timeout: 30000 }).catch(() => fail('the data should move once the other tab closes'));
    await page.waitForLoadState('load');
    await waitForApp(page);
    check(loads === 1, `the page should reload once after moving (loaded ${loads} times)`);
    await checkMoved(page, 'after the other tab closed');

    loads = 0;
    await page.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
    await waitForApp(page);
    await page.waitForTimeout(1500);
    check(loads === 1, `a launch after the move should not reload (loaded ${loads} times)`);
    await context.close();
  }

  // ---- 3. A single tab, before any service worker is installed ----
  {
    const { context, other } = await legacyProfile();
    const page = await context.newPage();
    page.on('pageerror', e => fail(`page error: ${e.message}`));
    await other.close();
    await page.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
    await page.waitForFunction(() => localStorage.getItem('tallymetrics_storage_names_v1') === '1', null, { timeout: 30000 }).catch(() => fail('a single tab should move once the service worker takes control'));
    await page.waitForLoadState('load');
    await waitForApp(page);
    await checkMoved(page, 'single tab');
    await context.close();
  }

  // ---- 4. "No other tabs are open: continue" ----
  {
    const { context } = await legacyProfile();
    const page = await context.newPage();
    page.on('pageerror', e => fail(`page error: ${e.message}`));
    await page.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
    await waitForUpdateScreen(page);
    await page.getByRole('button', { name: 'No other tabs are open: continue' }).click();
    await page.waitForFunction(() => localStorage.getItem('tallymetrics_storage_names_v1') === '1', null, { timeout: 30000 }).catch(() => fail('continue should move the data'));
    await page.waitForLoadState('load');
    await waitForApp(page);
    await checkMoved(page, 'continue');
    await context.close();
  }

  // ---- 5. A new device starts on the current names ----
  const fresh = await browser.newContext({ serviceWorkers: 'allow' });
  const freshPage = await fresh.newPage();
  await freshPage.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
  await waitForApp(freshPage);
  const state = await inspect(freshPage);
  check(state.flag === '1', 'a new device should start on the current names');
  check(state.keys.every(k => !k.startsWith('ascended_')), `a new device should store nothing under the old names: ${state.keys}`);
  check(!state.databases.includes('ascended-datatool'), 'a new device should not create the old database');
  await fresh.close();
} finally {
  await browser.close();
  server.close();
}

if (failures.length) {
  console.error(`\n${failures.length} failure(s).`);
  process.exit(1);
}
console.log('Storage names test passed: a 5.9.3 device waits on the update screen until it is the only tab, then moves and keeps its data.');
