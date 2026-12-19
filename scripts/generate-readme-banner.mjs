// Renders docs/banner.png, the logo banner at the top of README.md, from the same logo geometry the app uses
// (src/components/brand/logo-geometry.json). Run after changing the logo: node scripts/generate-readme-banner.mjs
// (needs Playwright's Chromium and the Inter font installed).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const NAVY = '#0a111f';
const CREAM = '#f3ead8';
const GOLD = '#e29b36';
const MUTED = '#9aa3b5';

const geo = JSON.parse(readFileSync(new URL('../src/components/brand/logo-geometry.json', import.meta.url), 'utf8'));
const v = geo.standard;
const n = geo.viewBox;
const bars = v.bars.map(b => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${b.w / 2}"/>`).join('');
const mark =
  `<svg width="230" height="230" viewBox="0 0 ${n} ${n}"><defs><mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="${n}" height="${n}">` +
  `<rect width="${n}" height="${n}" fill="#fff"/><path d="${v.blade}" fill="#000" stroke="#000" stroke-width="${v.gap * 2}" stroke-linejoin="round"/></mask></defs>` +
  `<g fill="${CREAM}" mask="url(#cut)">${bars}</g><path d="${v.blade}" fill="${GOLD}"/></svg>`;

const html = `<body style="margin:0;width:1600px;height:400px;background:${NAVY};display:flex;align-items:center;justify-content:center;gap:48px;font-family:Inter,system-ui,sans-serif">
${mark}
<div>
  <div style="font-size:150px;line-height:1;letter-spacing:-0.025em;font-weight:700;color:#fff">Tally<span style="color:${GOLD}">metrics</span></div>
  <div style="margin-top:20px;white-space:nowrap;font-size:36px;font-weight:500;color:${MUTED};letter-spacing:0">Data collection and progress reports for IEP goals</div>
  <div style="margin-top:12px;white-space:nowrap;font-size:30px;font-weight:500;color:${GOLD};letter-spacing:.01em">No account. No server. Student data stays on the device.</div>
</div></body>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 400 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: new URL('../docs/banner.png', import.meta.url).pathname });
await browser.close();
console.log('docs/banner.png written.');
