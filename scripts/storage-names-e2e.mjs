// Browser test for moving a device's stored data to the current storage names (src/lib/storage-name-migration.ts),
// run after `npm run build:static`. In Chromium, with the built app served from out/:
//
// 1. A device as 5.9.3 left it: a theme setting and the students and sessions lists stored under the old names. The
//    app opens on those names (no service worker yet, so it can't tell whether another tab is open) and keeps the
//    lists in the "ascended-datatool" IndexedDB database, as 5.9.3 did.
// 2. With a second tab open, the data must not move.
// 3. With one tab, it moves: every key becomes tallymetrics_…, the database becomes "tallymetrics", the old ones are
//    gone, the page reloads once, and the students and the theme are still there. A further launch changes nothing.
// 4. A new device (nothing stored) starts on the current names straight away.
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

const waitForApp = (page) => page.waitForFunction(() => !document.querySelector('[data-loading-screen]') && document.body.innerText.length > 50, null, { timeout: 30000 });

try {
  // ---- 1. A device as 5.9.3 left it ----
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await context.newPage();
  page.on('pageerror', e => fail(`page error: ${e.message}`));
  await page.goto(`${APP}/manifest.webmanifest`);
  await page.evaluate((seed) => { for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); }, LEGACY_SEED);
  await page.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
  await waitForApp(page);
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, { timeout: 30000 });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 }).catch(() => {});
  let state = await inspect(page);
  check(state.flag === null, `with no service worker in control yet, the device should stay on the old names (flag ${state.flag})`);
  check(state.keys.includes(`ascended_idb_migrated_v1`), 'the lists should be in IndexedDB under the old names, as 5.9.3 kept them');
  check(state.legacyRows === 2, `the old database should hold the 2 students (has ${state.legacyRows})`);
  check(!state.dark, 'the light theme stored under the old names should apply');

  // ---- 2. Another tab open: nothing moves ----
  const second = await context.newPage();
  await second.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
  await waitForApp(second);
  await page.reload({ waitUntil: 'load' });
  await waitForApp(page);
  state = await inspect(page);
  check(state.flag === null, 'with a second tab open the data must not move');
  check(state.keys.every(k => !k.startsWith('tallymetrics_') || k === 'tallymetrics_storage_names_v1'), `nothing should be copied while another tab is open: ${state.keys.filter(k => k.startsWith('tallymetrics_'))}`);
  check(state.legacyRows === 2, 'the old database should be untouched while another tab is open');
  await second.close();

  // ---- 3. One tab: the data moves, the page reloads once, and everything is still there ----
  let loads = 0;
  page.on('load', () => { loads++; });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => localStorage.getItem('tallymetrics_storage_names_v1') === '1', null, { timeout: 30000 });
  await page.waitForLoadState('load');
  await waitForApp(page);
  state = await inspect(page);
  check(loads === 2, `the page should load once and reload once after moving (loaded ${loads} times)`);
  check(state.keys.every(k => !k.startsWith('ascended_') && !k.startsWith('__ascended_')), `no key should be left under the old names: ${state.keys.filter(k => k.includes('ascended'))}`);
  check(state.keys.includes(`tallymetrics_students_v2_${UID}`) || state.keys.includes('tallymetrics_idb_migrated_v1'), `the keys should be under the new names: ${state.keys}`);
  check(!state.databases.includes('ascended-datatool'), `the old database should be deleted: ${state.databases}`);
  check(state.currentRows === 2, `the new database should hold the 2 students (has ${state.currentRows})`);
  check(!state.dark, 'the light theme should still apply after the move');
  const flags = await page.evaluate(() => JSON.parse(localStorage.getItem('tallymetrics_idb_migrated_v1') ?? '{}'));
  check(flags[`tallymetrics_students_v2_${UID}`] === true, `the list flags should name the new keys: ${JSON.stringify(flags)}`);
  await page.goto(`${APP}/student-profile/`, { waitUntil: 'load' });
  await waitForApp(page);
  await page.waitForFunction(() => document.body.innerText.includes('Ava Migration'), null, { timeout: 15000 }).catch(() => {});
  state = await inspect(page);
  check(state.text.includes('Ava Migration') && state.text.includes('Ben Migration'), 'the students should show after the move');

  // A further launch changes nothing and doesn't reload.
  loads = 0;
  await page.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
  await waitForApp(page);
  await page.waitForTimeout(1500);
  check(loads === 1, `a launch after the move should not reload (loaded ${loads} times)`);
  await context.close();

  // ---- 4. A new device starts on the current names ----
  const fresh = await browser.newContext({ serviceWorkers: 'allow' });
  const freshPage = await fresh.newPage();
  await freshPage.goto(`${APP}/dashboard/`, { waitUntil: 'load' });
  await waitForApp(freshPage);
  state = await inspect(freshPage);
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
console.log('Storage names test passed: a 5.9.3 device moves to the current names once it is the only tab, and keeps its data.');
