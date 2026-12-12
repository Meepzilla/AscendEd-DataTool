import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import capacitorConfig from '../../../../capacitor.config';
import worker from '../../../../worker/index.js';

/** The XML with its comments removed, repeated until none are left (one pass can leave a comment pieced together). */
function withoutXmlComments(xml: string): string {
  let previous: string;
  do { previous = xml; xml = xml.replace(/<!--[\s\S]*?-->/g, ''); } while (xml !== previous);
  return xml;
}

// Attacks on the hosting, build and Android settings, checked from the repository's own files (the built app in
// out/ is attacked in a real browser by scripts/security-e2e.mjs, which CI runs after the build). Each check here
// covers something scripts/verify-security.mjs and deploy-config.test.ts don't:
// - the service worker stores only this site's own GET responses, so a page can't plant another site's or a
//   POST's response in the offline cache, and it loads no other scripts;
// - the hosting Content-Security-Policy header, parsed directive by directive (not just "contains"), has no
//   wildcard or unsafe source, and no other path rule weakens the frame or policy headers or opens CORS;
// - the HTTPS redirect can't be turned into a redirect to another site, and both Cloudflare configurations
//   publish only out/;
// - Android: only the launcher activity is exported, no deep links, no cleartext traffic, no debuggable
//   build, a FileProvider that shares only the share folder, backups excluded on old Android too, and a
//   WebView that loads only the app's own files (no remote server, mixed content or remote debugging).

const root = path.resolve(__dirname, '../../../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

// ---------------------------------------------------------------------------------------------------------
// The service worker (scripts/sw-template.js), run in a sandbox with a fake cache and network.

const ORIGIN = 'https://ascended.example';

interface FakeRequest { url: string; method: string; mode: string }
interface FetchEvent { request: FakeRequest; respondWith: (p: Promise<Response>) => void }
type Listener = (event: unknown) => void;

function loadServiceWorker(precacheUrls: string[], network: (url: string) => Response) {
  const listeners = new Map<string, Listener[]>();
  const puts: string[] = [];
  const added: string[] = [];
  const fetched: string[] = [];
  const store = new Map<string, Response>();
  const urlOf = (req: string | FakeRequest | Request) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).href;
  const cache = {
    match: async (req: string | FakeRequest) => store.get(urlOf(req).split('?')[0])?.clone(),
    put: async (req: string | FakeRequest, res: Response) => { puts.push(urlOf(req)); store.set(urlOf(req), res); },
    addAll: async (reqs: (string | Request)[]) => { for (const r of reqs) { added.push(urlOf(r)); store.set(urlOf(r), network(urlOf(r))); } },
    keys: async () => [...store.keys()].map(u => new Request(u)),
    delete: async () => true,
  };
  const sandbox: Record<string, unknown> = {
    location: new URL(`${ORIGIN}/sw.js`),
    caches: { open: async () => cache, keys: async () => [], delete: async () => true },
    URL,
    Request: class extends Request {
      constructor(input: string, init?: RequestInit) { super(new URL(input, ORIGIN).href, init); }
    },
    Response,
    fetch: async (req: string | FakeRequest) => { fetched.push(urlOf(req)); return network(urlOf(req)); },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    skipWaiting: async () => {},
    clients: { claim: async () => {}, matchAll: async () => [] },
  };
  sandbox.self = sandbox;
  const source = read('scripts/sw-template.js')
    .replace('__VERSION__', JSON.stringify('test'))
    .replace('__PRECACHE_URLS__', JSON.stringify(precacheUrls));
  vm.runInNewContext(source, sandbox);

  return {
    puts, added, fetched,
    async install() {
      const waits: Promise<unknown>[] = [];
      for (const fn of listeners.get('install') ?? []) fn({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.all(waits);
    },
    /** Dispatches a fetch; resolves to whether the worker answered it (and waits for that answer). */
    async fetch(url: string, method = 'GET', mode = 'cors'): Promise<boolean> {
      let answer: Promise<Response> | undefined;
      const event: FetchEvent = { request: { url, method, mode }, respondWith: (p) => { answer = p; } };
      for (const fn of listeners.get('fetch') ?? []) fn(event);
      if (!answer) return false;
      await answer.catch(() => undefined);
      await new Promise(r => setTimeout(r, 0));
      return true;
    },
  };
}

const ok = (body = 'x') => new Response(body, { status: 200 });

describe('service worker cache poisoning', () => {
  it('leaves requests to other sites alone: not answered from the cache and never stored', async () => {
    const sw = loadServiceWorker(['/', '/_next/static/chunks/a.js'], () => ok());
    // Control: the same file on this site is handled, so "not handled" below means the worker left it alone.
    expect(await sw.fetch(`${ORIGIN}/_next/static/chunks/a.js`)).toBe(true);
    sw.puts.length = 0;
    for (const url of [
      'https://attacker.example/_next/static/chunks/a.js',
      'https://attacker.example/',
      'http://ascended.example/_next/static/chunks/a.js',
      'https://ascended.example.attacker.example/_next/static/x.js',
    ]) {
      expect(await sw.fetch(url), url).toBe(false);
      expect(await sw.fetch(url, 'GET', 'navigate'), url).toBe(false);
    }
    expect(sw.puts).toEqual([]);
  });

  it('leaves anything but GET alone, so a POST is never answered from or stored in the cache', async () => {
    const sw = loadServiceWorker(['/'], () => ok());
    expect(await sw.fetch(`${ORIGIN}/dashboard/`, 'GET', 'navigate')).toBe(true);
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
      expect(await sw.fetch(`${ORIGIN}/_next/static/chunks/new.js`, method), method).toBe(false);
      expect(await sw.fetch(`${ORIGIN}/dashboard/`, method, 'navigate'), method).toBe(false);
    }
    expect(sw.puts).toEqual([]);
  });

  it('stores only successful same-site static files, never an error or opaque response', async () => {
    const responses: Record<string, Response> = {
      [`${ORIGIN}/_next/static/chunks/good.js`]: ok('good'),
      [`${ORIGIN}/_next/static/chunks/missing.js`]: new Response('nope', { status: 404 }),
      [`${ORIGIN}/_next/static/chunks/error.js`]: new Response('err', { status: 500 }),
    };
    const sw = loadServiceWorker(['/'], (url) => responses[url]?.clone() ?? Response.error());
    await sw.fetch(`${ORIGIN}/_next/static/chunks/good.js`);
    await sw.fetch(`${ORIGIN}/_next/static/chunks/missing.js`);
    await sw.fetch(`${ORIGIN}/_next/static/chunks/error.js`);
    await sw.fetch(`${ORIGIN}/_next/static/chunks/offline.js`);
    // Pages and other files are only ever served from the install-time copy, never stored on the fly.
    await sw.fetch(`${ORIGIN}/injected-page/`, 'GET', 'navigate');
    await sw.fetch(`${ORIGIN}/goal-bank/details.json?x=1`);
    expect(sw.puts).toEqual([`${ORIGIN}/_next/static/chunks/good.js`]);
  });

  it('installs only this site\'s own files', async () => {
    const sw = loadServiceWorker(['/', '/dashboard/', '/_next/static/chunks/a.js', '/dashboard/index.txt'], () => ok());
    await sw.install();
    expect(sw.added.length).toBe(4);
    for (const url of sw.added) expect(new URL(url).origin).toBe(ORIGIN);
  });

  it('loads no other scripts and turns no text into code', () => {
    const source = read('scripts/sw-template.js').replace(/\/\/.*$/gm, '');
    expect(source).not.toMatch(/importScripts|\beval\s*\(|new\s+Function|setTimeout\s*\(\s*['"`]/);
  });

  it('does not list the host\'s settings files or itself for caching', () => {
    const generator = read('scripts/generate-service-worker.mjs');
    expect(generator).toMatch(/\.filter\(\(file\) => !\['sw\.js', '_headers', '_redirects'\]\.includes\(file\)\)/);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Hosting headers.

type Rules = Record<string, Record<string, string>>;
function headerRules(): Rules {
  const rules: Rules = {};
  let current: Record<string, string> | null = null;
  for (const line of read('public/_headers').split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { current = rules[line.trim()] = {}; continue; }
    const at = line.indexOf(':');
    if (current && at > 0) current[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return rules;
}
function directives(policy: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (!name) continue;
    // A repeated directive is ignored by browsers, which makes a policy easy to misread.
    expect(map.has(name.toLowerCase()), `directive ${name} appears twice`).toBe(false);
    map.set(name.toLowerCase(), values);
  }
  return map;
}

describe('hosting header policy, directive by directive', () => {
  const rules = headerRules();
  const all = rules['/*'];
  const csp = directives(all['Content-Security-Policy']);

  it('pins each directive exactly, so an extra source can\'t slip in beside the expected one', () => {
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('connect-src')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
  });

  it('has no wildcard, whole-scheme or unsafe source in any directive', () => {
    const banned = /^(\*|https?:|wss?:|data:|blob:|filesystem:|\*\..*|'unsafe-.*'|'strict-dynamic'|'wasm-unsafe-eval')$/i;
    for (const [name, values] of csp) for (const v of values) expect(banned.test(v), `${name} ${v}`).toBe(false);
    // Report endpoints would send violation details (page addresses) to whoever runs them.
    expect(csp.has('report-uri') || csp.has('report-to')).toBe(false);
  });

  it('is not weakened for any other path: no second policy or frame rule, and no CORS anywhere', () => {
    for (const [pathRule, headers] of Object.entries(rules)) {
      for (const [name, value] of Object.entries(headers)) {
        expect(/^access-control-/i.test(name), `${pathRule}: ${name}`).toBe(false);
        expect(/^(cross-origin-resource-policy)$/i.test(name) && value === 'cross-origin', `${pathRule}: ${name}`).toBe(false);
        if (pathRule !== '/*' && /^(content-security-policy|x-frame-options|x-content-type-options|referrer-policy)$/i.test(name)) {
          throw new Error(`${pathRule} sets ${name} again; on Cloudflare both copies are sent, on Netlify one replaces the other`);
        }
      }
    }
  });

  it('has no Netlify redirect or proxy to another site, and no Cloudflare _redirects', () => {
    const toml = read('netlify.toml');
    expect(toml).not.toMatch(/\[\[redirects\]\]/);
    expect(existsSync(path.join(root, 'public/_redirects'))).toBe(false);
  });
});

describe('Cloudflare Worker and asset configuration', () => {
  const assets = { fetch: async (request: Request) => new Response(new URL(request.url).pathname) };

  it('the HTTPS redirect always stays on the requested host (no open redirect)', async () => {
    for (const p of ['//attacker.example/x', '/\\attacker.example/x', '/%2F%2Fattacker.example', '/@attacker.example', '/..//attacker.example', '/%5C%5Cattacker.example']) {
      const res = await worker.fetch(new Request(`http://ascended.example${p}`), { ASSETS: assets });
      const location = res.headers.get('Location') ?? '';
      expect(new URL(location).host, p).toBe('ascended.example');
      expect(new URL(location).protocol).toBe('https:');
    }
  });

  it('adds no CORS or cookie headers and fetches nothing but the static files', () => {
    const source = read('worker/index.js').replace(/\/\/.*$/gm, '');
    expect(source).not.toMatch(/Access-Control-|Set-Cookie/i);
    expect([...source.matchAll(/\bfetch\s*\(/g)].length).toBe(2); // the handler itself and env.ASSETS.fetch
    expect(source).toMatch(/env\.ASSETS\.fetch\(request\)/);
  });

  it('both Workers (main and pilot) publish only out/, behind the redirect Worker, with no secrets in vars', () => {
    for (const file of ['wrangler.jsonc', 'wrangler.pilot.jsonc']) {
      const config = JSON.parse(read(file).replace(/^\s*\/\/.*$/gm, '')) as {
        main?: string; assets?: { directory?: string; run_worker_first?: boolean }; vars?: Record<string, string>;
      };
      expect(config.main, file).toBe('worker/index.js');
      expect(config.assets?.directory, file).toBe('./out');
      expect(config.assets?.run_worker_first, file).toBe(true);
      for (const [k, v] of Object.entries(config.vars ?? {})) expect(/key|token|secret|password/i.test(k + v), `${file} vars.${k}`).toBe(false);
    }
  });

  it('the static export ships no source maps to browsers', () => {
    expect(read('next.config.ts')).not.toMatch(/productionBrowserSourceMaps\s*:\s*true/);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Android.

const MAIN = 'android/app/src/main';
const manifest = read(`${MAIN}/AndroidManifest.xml`);
const components = [...manifest.matchAll(/<(activity|activity-alias|service|receiver|provider)\b([\s\S]*?)(?:\/>|<\/\1>)/g)]
  .map(([whole, kind, rest]) => ({ kind, whole, name: /android:name="([^"]+)"/.exec(rest)?.[1] ?? '?' }));

describe('Android app attack surface', () => {
  it('exports only the launcher activity, with no deep links other apps or web pages could send data through', () => {
    const exported = components.filter(c => /android:exported="true"/.test(c.whole) || (/<intent-filter/.test(c.whole) && !/android:exported="false"/.test(c.whole)));
    expect(exported.map(c => `${c.kind} ${c.name}`)).toEqual(['activity .MainActivity']);
    const filters = [...manifest.matchAll(/<intent-filter>([\s\S]*?)<\/intent-filter>/g)].map(m => m[1]);
    for (const f of filters) {
      expect(f).toMatch(/android\.intent\.action\.MAIN/);
      expect(f).not.toMatch(/<data\b|action\.VIEW|action\.SEND|BROWSABLE/);
    }
  });

  it('asks only for the internet permission (the WebView needs it) and nothing that reaches files or contacts', () => {
    const permissions = [...manifest.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map(m => m[1]);
    expect(permissions).toEqual(['android.permission.INTERNET']);
  });

  it('allows no cleartext traffic and is never debuggable', () => {
    expect(manifest).not.toMatch(/usesCleartextTraffic="true"/);
    expect(manifest).not.toMatch(/android:debuggable="true"/);
    const networkConfig = /android:networkSecurityConfig="@xml\/([^"]+)"/.exec(manifest)?.[1];
    if (networkConfig) expect(read(`${MAIN}/res/xml/${networkConfig}.xml`)).not.toMatch(/cleartextTrafficPermitted="true"/);
    // Android 9 and later block cleartext by default; the app targets them.
    const target = Number(/targetSdkVersion\s*=\s*(\d+)/.exec(read('android/variables.gradle'))?.[1]);
    expect(target).toBeGreaterThanOrEqual(28);
    expect(read('android/app/build.gradle')).not.toMatch(/debuggable\s+true/);
  });

  it('the FileProvider is private and shares only the share folder in the cache, not the app\'s data', () => {
    const provider = components.find(c => c.kind === 'provider' && c.name === 'androidx.core.content.FileProvider');
    expect(provider?.whole).toMatch(/android:exported="false"/);
    const paths = withoutXmlComments(read(`${MAIN}/res/xml/file_paths.xml`));
    const entries = [...paths.matchAll(/<([a-z-]+-path)\b([^>]*)\/?>/g)].map(([, tag, attrs]) => ({ tag, path: /path="([^"]*)"/.exec(attrs)?.[1] }));
    expect(entries).toEqual([{ tag: 'cache-path', path: 'shares/' }]);
  });

  it('keeps student data out of backups on Android 11 and earlier as well (full backup rules)', () => {
    expect(manifest).toMatch(/android:fullBackupContent="@xml\/backup_rules"/);
    const rules = read(`${MAIN}/res/xml/backup_rules.xml`);
    expect(rules).not.toMatch(/<include\b/);
    for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) {
      expect(rules, domain).toMatch(new RegExp(`<exclude domain="${domain}" path="\\." />`));
    }
  });

  it('the WebView loads only the bundled app: no remote server, cleartext, mixed content or remote debugging', () => {
    const configs: Record<string, unknown>[] = [capacitorConfig as Record<string, unknown>];
    // Written by `cap sync`; not in the repository, so checked when a sync has made it.
    const synced = path.join(root, MAIN, 'assets/capacitor.config.json');
    if (existsSync(synced)) configs.push(JSON.parse(readFileSync(synced, 'utf8')) as Record<string, unknown>);
    for (const config of configs) {
      const server = (config.server ?? {}) as Record<string, unknown>;
      const android = (config.android ?? {}) as Record<string, unknown>;
      expect(config.webDir).toBe('out');
      expect(server.url).toBeUndefined();
      expect(server.cleartext).not.toBe(true);
      expect(server.allowNavigation).toBeUndefined();
      expect(server.androidScheme === undefined || server.androidScheme === 'https').toBe(true);
      expect(android.allowMixedContent).not.toBe(true);
      expect(android.webContentsDebuggingEnabled).not.toBe(true);
      expect(config.loggingBehavior === undefined || config.loggingBehavior === 'none' || config.loggingBehavior === 'debug').toBe(true);
    }
  });

  it('the native code adds no JavaScript bridges, file access or debugging to the WebView', () => {
    const javaDir = path.join(root, MAIN, 'java');
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (/\.(java|kt)$/.test(entry.name)) sources.push(readFileSync(p, 'utf8'));
      }
    };
    walk(javaDir);
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source).not.toMatch(/addJavascriptInterface|setWebContentsDebuggingEnabled\s*\(\s*true|setAllowFileAccess(FromFileURLs)?\s*\(\s*true|setAllowUniversalAccessFromFileURLs\s*\(\s*true|setMixedContentMode|MIXED_CONTENT_ALWAYS_ALLOW|loadUrl\s*\(\s*"http/);
    }
  });
});
