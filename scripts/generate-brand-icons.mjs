// Renders every Tallymetrics icon file from the one logo definition below: the browser tab icon (SVG and
// .ico), the Home Screen icons, and the Android launcher icons and splash screens.
// Run after changing the logo: node scripts/generate-brand-icons.mjs  (needs Playwright's Chromium and
// ImageMagick's `convert` for favicon.ico). The in-app logo is src/components/brand/Logo.tsx: keep the
// geometry the same in both.
//
// The mark: four tally strokes that rise like a bar chart, struck through by the fifth tally, which is
// also a rising trend line. Tally (counting what happens in a session) + metrics (seeing progress).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const NAVY = '#0a111f';
const CREAM = '#f3ead8';
const GOLD = '#e29b36';

// Geometry in a 24 x 24 box, the same as Logo.tsx.
const BARS = [
  { x: 4.6, y: 9.5 },
  { x: 8.9, y: 7.5 },
  { x: 13.2, y: 5.5 },
  { x: 17.5, y: 3.5 },
];
const BAR_W = 2.6;
const BAR_BOTTOM = 20.2;
const SLASH = { x1: 3, y1: 17.6, x2: 21.4, y2: 10 };
const SLASH_W = 2.6;
const GAP_W = 5.2;

/** The mark's shapes, scaled about the centre; `gapColor` is the background the slash is cut out of. */
function markShapes(scale, gapColor) {
  const bars = BARS.map(b => `<rect x="${b.x}" y="${b.y}" width="${BAR_W}" height="${BAR_BOTTOM - b.y}" rx="${BAR_W / 2}"/>`).join('');
  const line = (color, w) => `<line x1="${SLASH.x1}" y1="${SLASH.y1}" x2="${SLASH.x2}" y2="${SLASH.y2}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>`;
  return `<g transform="translate(12 12) scale(${scale}) translate(-12 -11.85)"><g fill="${CREAM}">${bars}</g>${line(gapColor, GAP_W)}${line(GOLD, SLASH_W)}</g>`;
}

/** `shape`: 'tile' (rounded square), 'square' (full bleed, for icons the system masks), 'circle', or 'none'. */
function iconSvg({ shape, scale }) {
  const bg = {
    tile: `<rect width="24" height="24" rx="5.5" fill="${NAVY}"/>`,
    square: `<rect width="24" height="24" fill="${NAVY}"/>`,
    circle: `<circle cx="12" cy="12" r="12" fill="${NAVY}"/>`,
    none: '',
  }[shape];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${bg}${markShapes(scale, NAVY)}</svg>`;
}

const ROOT = new URL('..', import.meta.url).pathname;
const RES = join(ROOT, 'android/app/src/main/res');

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function renderPng(svg, width, height, out, background = 'transparent') {
  const size = Math.min(width, height);
  await page.setViewportSize({ width, height });
  await page.setContent(
    `<body style="margin:0;width:${width}px;height:${height}px;display:grid;place-items:center;background:${background}">` +
      `<img src="data:image/svg+xml,${encodeURIComponent(svg)}" width="${size}" height="${size}"></body>`,
  );
  await page.screenshot({ path: out, omitBackground: background === 'transparent' });
}

// Browser tab icon.
const favicon = iconSvg({ shape: 'tile', scale: 0.86 });
writeFileSync(join(ROOT, 'public/icons/favicon.svg'), favicon + '\n');
const tmp = mkdtempSync(join(tmpdir(), 'tally-ico-'));
const icoParts = [];
for (const s of [16, 32, 48, 64]) {
  const p = join(tmp, `${s}.png`);
  await renderPng(favicon, s, s, p);
  icoParts.push(p);
}
execFileSync('convert', [...icoParts, join(ROOT, 'src/app/favicon.ico')]);

// Home Screen icons: full bleed (iOS and Android round the corners), the mark inside the maskable safe zone.
const homeScreen = iconSvg({ shape: 'square', scale: 0.7 });
await renderPng(homeScreen, 180, 180, join(ROOT, 'public/apple-touch-icon.png'));
await renderPng(homeScreen, 192, 192, join(ROOT, 'public/icons/icon-192.png'));
await renderPng(homeScreen, 512, 512, join(ROOT, 'public/icons/icon-512.png'));

// Android launcher icons: legacy square and round, and the adaptive icon's foreground (safe zone is the
// middle 66 of 108 dp; the background colour is in values/ic_launcher_background.xml).
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, m] of Object.entries(densities)) {
  await renderPng(iconSvg({ shape: 'tile', scale: 0.8 }), 48 * m, 48 * m, join(RES, `mipmap-${d}/ic_launcher.png`));
  await renderPng(iconSvg({ shape: 'circle', scale: 0.72 }), 48 * m, 48 * m, join(RES, `mipmap-${d}/ic_launcher_round.png`));
  await renderPng(iconSvg({ shape: 'none', scale: 0.5 }), 108 * m, 108 * m, join(RES, `mipmap-${d}/ic_launcher_foreground.png`));
}

// Android splash screens: the mark centred on navy.
const splashMark = iconSvg({ shape: 'none', scale: 1 });
const splashes = {
  drawable: [480, 320],
  'drawable-land-mdpi': [480, 320], 'drawable-land-hdpi': [800, 480], 'drawable-land-xhdpi': [1280, 720],
  'drawable-land-xxhdpi': [1600, 960], 'drawable-land-xxxhdpi': [1920, 1280],
  'drawable-port-mdpi': [320, 480], 'drawable-port-hdpi': [480, 800], 'drawable-port-xhdpi': [720, 1280],
  'drawable-port-xxhdpi': [960, 1600], 'drawable-port-xxxhdpi': [1280, 1920],
};
for (const [dir, [w, h]] of Object.entries(splashes)) {
  const s = Math.round(Math.min(w, h) * 0.4);
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(
    `<body style="margin:0;width:${w}px;height:${h}px;display:grid;place-items:center;background:${NAVY}">` +
      `<img src="data:image/svg+xml,${encodeURIComponent(splashMark)}" width="${s}" height="${s}"></body>`,
  );
  await page.screenshot({ path: join(RES, dir, 'splash.png') });
}

await browser.close();
console.log('Brand icons written.');
