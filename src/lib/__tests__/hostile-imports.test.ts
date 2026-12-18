import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { strToU8, zipSync } from 'fflate';
import { readXlsx, MAX_XLSX_ROWS } from '../xlsx-read';
import { readPdfLines, MAX_PDF_PAGES } from '../pdf-text';
import { createBackup, backupFileText, decryptBackupText, parseBackup, MAX_BACKUP_FILE_BYTES } from '../backup';
import { parseCustomGoalTypesImport } from '../custom-goal-types-import';
import { parseSessionCsvRows } from '../session-import';
import { buildSessionsCsv, parseServiceMinutesByType, sessionsCsvFileName, unescapeCsvFormula } from '../session-csv';
import {
  classifyGoal, goalDirectionFor, goalName, goalTarget, goalTargetDate, iepGlanceRows, MAX_TEXT_READ, parseDate,
  parseService, readStudentRows, splitGoals, vocabCategoryFor,
} from '../student-import';
import { MAX_IMPORT_FILE_BYTES } from '../helpers';
import type { SessionData } from '../types';

// Hostile-input harness for everything that reads a file the user picks: Excel and CSV student imports, IEP at a
// Glance PDFs, session CSVs, backups (plain and password-protected) and custom goal type files. Each import runs on
// the page's main thread, so a parser that hangs freezes the app, and a file can come from anyone (an emailed class
// list, a shared custom goal type). Every case checks that the parser either reads the file or rejects it with an
// Error, quickly, without leaking into Object.prototype. The fuzz cases use a fixed seed, so a failure reproduces.

// ---- shared helpers ----

/** Milliseconds a call takes, whether it returns or throws. */
function elapsed(fn: () => unknown): number {
  const start = performance.now();
  try { fn(); } catch { /* timing only */ }
  return performance.now() - start;
}

async function elapsedAsync(fn: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  try { await fn(); } catch { /* timing only */ }
  return performance.now() - start;
}

/** What a call did: returned, threw an Error with a message, or threw something else (a crash, not a rejection). */
function outcome(fn: () => unknown): 'ok' | 'error' | 'crash' {
  try {
    fn();
    return 'ok';
  } catch (error) {
    // A user-facing rejection is a plain Error with a message. TypeError/RangeError mean the parser fell over.
    return error instanceof Error && error.constructor === Error && error.message.length > 0 ? 'error' : 'crash';
  }
}

/** A deterministic PRNG (mulberry32), so every fuzz run feeds the same inputs. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Nothing a file holds may add a property to every object in the app.
let prototypeBefore = '';
beforeEach(() => {
  prototypeBefore = Object.getOwnPropertyNames(Object.prototype).sort().join(',');
});
afterEach(() => {
  expect(Object.getOwnPropertyNames(Object.prototype).sort().join(',')).toBe(prototypeBefore);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  expect((globalThis as Record<string, unknown>).__pdfPwned).toBeUndefined();
});

// ---- Excel (.xlsx) ----

const WORKBOOK = '<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>';
const RELS = '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>';

/** A workbook zip from XML texts; anything not given is a minimal valid part. */
function workbook(parts: Record<string, string | Uint8Array> = {}): Uint8Array {
  const all: Record<string, string | Uint8Array> = {
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': RELS,
    'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row></sheetData>',
    ...parts,
  };
  return zipSync(Object.fromEntries(Object.entries(all).map(([name, v]) => [name, typeof v === 'string' ? strToU8(v) : v])));
}

/** Rewrites the uncompressed size a zip declares for one entry (local and central headers), keeping the data. */
function forgeDeclaredSize(zip: Uint8Array, entryName: string, declared: number): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer);
  const name = strToU8(entryName);
  const nameAt = (at: number) => name.every((byte, i) => out[at + i] === byte);
  for (let i = 0; i + 46 < out.length; i++) {
    const sig = view.getUint32(i, true);
    if (sig === 0x04034b50 && nameAt(i + 30)) view.setUint32(i + 22, declared, true);
    if (sig === 0x02014b50 && nameAt(i + 46)) view.setUint32(i + 24, declared, true);
  }
  return out;
}

describe('hostile Excel workbooks', () => {
  it('rejects a zip bomb: a small file that expands past 100 MB', () => {
    const bomb = workbook({ 'xl/sharedStrings.xml': new Uint8Array(101 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(MAX_IMPORT_FILE_BYTES); // passes the upload size check
    expect(() => readXlsx(bomb)).toThrow(/more than 100 MB/);
  });

  it('is not fooled by a zip that understates how big an entry unpacks', () => {
    const real = workbook({ 'xl/sharedStrings.xml': `<sst>${'<si><t>x</t></si>'.repeat(200_000)}</sst>` });
    const forged = forgeDeclaredSize(real, 'xl/sharedStrings.xml', 16);
    expect(outcome(() => readXlsx(forged))).not.toBe('crash');
  });

  it('never expands XML entities (no XXE, no billion laughs)', () => {
    const doctype = '<!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd"><!ENTITY a "aaaaaaaaaa">'
      + '<!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]>';
    const rows = readXlsx(workbook({
      'xl/sharedStrings.xml': `${doctype}<sst><si><t>&xxe;</t></si><si><t>&c;</t></si></sst>`,
      'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData>',
    }));
    expect(rows[0]).toEqual(['&xxe;', '&c;']);
  });

  it('bounds file-controlled row numbers, column letters and string indexes', () => {
    const sheet = '<sheetData>'
      + '<row r="4294967296"><c r="A1"><v>1</v></c></row>'
      + '<row r="-7"><c r="A1"><v>1</v></c></row>'
      + '<row r="2"><c r="XFDXFDXFD2"><v>1</v></c><c r="A2" t="s"><v>999999999</v></c>'
      + '<c r="B2" t="s"><v>constructor</v></c><c r="C2" t="s"><v>__proto__</v></c></row>'
      + `<row r="${MAX_XLSX_ROWS}"><c r="A${MAX_XLSX_ROWS}"><v>5</v></c></row>`
      + '</sheetData>';
    let rows: ReturnType<typeof readXlsx> = [];
    expect(elapsed(() => { rows = readXlsx(workbook({ 'xl/worksheets/sheet1.xml': sheet })); })).toBeLessThan(1000);
    expect(rows.length).toBeLessThanOrEqual(MAX_XLSX_ROWS);
    expect(rows[1]).toEqual([null, null, null]);
  });

  it('does not follow a relationship target outside the workbook', () => {
    for (const target of ['../../../../etc/passwd', '/etc/passwd', 'file:///etc/passwd', 'https://example.invalid/x.xml']) {
      const rels = `<Relationships><Relationship Id="rId1" Target="${target}"/></Relationships>`;
      expect(() => readXlsx(workbook({ 'xl/_rels/workbook.xml.rels': rels }))).toThrow(/no worksheet/);
    }
  });

  it('never reads an entity or a zip entry from Object.prototype', () => {
    const strings = '<sst><si><t>&toString; &constructor; &__proto__; &amp;</t></si></sst>';
    const sheet = '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData>';
    expect(readXlsx(workbook({ 'xl/sharedStrings.xml': strings, 'xl/worksheets/sheet1.xml': sheet }))[0])
      .toEqual(['&toString; &constructor; &__proto__; &']);
    for (const target of ['/constructor', '/__proto__', '/toString', 'hasOwnProperty']) {
      const rels = `<Relationships><Relationship Id="rId1" Target="${target}"/></Relationships>`;
      expect(outcome(() => readXlsx(workbook({ 'xl/_rels/workbook.xml.rels': rels }))), target).toBe('error');
    }
  });

  it('rejects out-of-range dates and numeric entities without a raw RangeError', () => {
    const styles = '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>';
    const sheet = '<sheetData><row r="1"><c r="A1" s="1"><v>1e300</v></c></row></sheetData>';
    expect(outcome(() => readXlsx(workbook({ 'xl/styles.xml': styles, 'xl/worksheets/sheet1.xml': sheet })))).toBe('error');
    const entities = '<sheetData><row r="1"><c r="A1" t="str"><v>&#x110000;&#99999999999;&#0;</v></c></row></sheetData>';
    expect(outcome(() => readXlsx(workbook({ 'xl/worksheets/sheet1.xml': entities })))).toBe('ok');
  });

  // Found by this harness and fixed: the parser used to find elements with lazy patterns such as
  // /<row\b([^>]*)>([\s\S]*?)<\/row>/g, which scan to the end of the text for every opening tag that has no
  // closing tag, so the time grew with the square of their number: 40,000 took 0.6-2.5 s, and a few hundred
  // thousand (a workbook of a few KB, since repeated tags compress very well) froze the page for minutes. The same
  // held for a tag with no ">", a long run of digits in a cell reference and a long "[" run in a number format.
  // These inputs are kept small enough that a regression costs seconds, not minutes (a sync loop can't time out).
  describe('reads unclosed and unfinished tags in linear time', () => {
    const N = 40_000;
    const cases: [string, Record<string, string>][] = [
      ['unclosed <row> in the worksheet', { 'xl/worksheets/sheet1.xml': '<sheetData>' + '<row>'.repeat(N) }],
      ['unclosed <c> in a row', { 'xl/worksheets/sheet1.xml': `<sheetData><row r="1">${'<c r="A1">'.repeat(N)}</row></sheetData>` }],
      ['unclosed <v> in a cell', { 'xl/worksheets/sheet1.xml': `<sheetData><row r="1"><c r="A1">${'<v>'.repeat(N)}</c></row></sheetData>` }],
      ['unclosed <si> in shared strings', { 'xl/sharedStrings.xml': '<sst>' + '<si>'.repeat(N) }],
      ['unclosed <rPh> in a shared string', { 'xl/sharedStrings.xml': `<sst><si>${'<rPh>'.repeat(N)}<t>x</t></si></sst>` }],
      ['unclosed <t> in an inline string', { 'xl/worksheets/sheet1.xml': `<sheetData><row r="1"><c r="A1" t="inlineStr"><is>${'<t>'.repeat(N)}</is></c></row></sheetData>` }],
      ['<sheet and <workbookPr with no ">"', { 'xl/workbook.xml': '<workbook>' + '<sheet <workbookPr '.repeat(N) }],
      ['<Relationship with no ">"', { 'xl/_rels/workbook.xml.rels': '<Relationships>' + '<Relationship '.repeat(N) }],
      ['<numFmt, <cellXfs and <xf with no end', { 'xl/styles.xml': '<styleSheet>' + '<numFmt <xf '.repeat(N) + '<cellXfs>'.repeat(N) }],
      ['a cell reference of 40,000 digits', { 'xl/worksheets/sheet1.xml': `<sheetData><row r="1"><c r="${'1'.repeat(N * 5)}x"><v>1</v></c></row></sheetData>` }],
      ['a number format of 200,000 "["', {
        'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="${'['.repeat(N * 5)}"/></numFmts><cellXfs><xf numFmtId="164"/></cellXfs></styleSheet>`,
        'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" s="0"><v>45658</v></c></row></sheetData>',
      }],
    ];
    for (const [label, parts] of cases) {
      it(`reads ${label} in under 250 ms`, () => {
        const file = workbook(parts);
        expect(file.length).toBeLessThan(64 * 1024); // the attack file is tiny
        expect(elapsed(() => readXlsx(file))).toBeLessThan(250);
        expect(outcome(() => readXlsx(file))).not.toBe('crash');
      });
    }
  });

  it('reads self-closing rows, strings and text as empty, without taking in what follows them', () => {
    const rows = readXlsx(workbook({
      'xl/sharedStrings.xml': '<sst><si/><si><t/><t>B</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<sheetData><row r="1"/><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2"/></row></sheetData>',
    }));
    expect(rows).toEqual([[], ['', 'B', null]]);
  });

  it('survives byte-level mutation of a valid workbook (fuzz, fixed seed)', () => {
    const base = workbook({
      'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><r><t>Sam</t></r><rPh><t>x</t></rPh></si></sst>',
      'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="1"><v>45658</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="b"><v>1</v></c></row></sheetData>',
    });
    const random = rng(0xa5ced);
    const crashes: string[] = [];
    for (let i = 0; i < 400; i++) {
      const file = base.slice();
      const flips = 1 + Math.floor(random() * 8);
      for (let f = 0; f < flips; f++) file[Math.floor(random() * file.length)] = Math.floor(random() * 256);
      const start = performance.now();
      const result = outcome(() => readXlsx(file));
      expect(performance.now() - start, `mutation ${i} was slow`).toBeLessThan(2000);
      if (result === 'crash') crashes.push(`mutation ${i}`);
    }
    expect(crashes).toEqual([]);
  });
});

// ---- PDF (IEP at a Glance) ----

/** A PDF from object bodies (numbered from 1), with a correct xref table. */
function pdf(objects: string[], root = 1): Uint8Array {
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefAt = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<</Size ${objects.length + 1}/Root ${root} 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return strToU8(body);
}

const stream = (text: string) => `<</Length ${text.length}>>\nstream\n${text}\nendstream`;
const PAGE_TEXT = stream('BT /F1 12 Tf 72 720 Td (Name: Test Student) Tj ET');
const FONT = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>';

describe('hostile PDFs', () => {
  it('reads text without running JavaScript the PDF carries', async () => {
    const file = pdf([
      '<</Type/Catalog/Pages 2 0 R/OpenAction 5 0 R/Names<</JavaScript<</Names[(a) 5 0 R]>>>>>>',
      '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 6 0 R>>>>/AA<</O 5 0 R>>>>',
      PAGE_TEXT,
      '<</S/JavaScript/JS(globalThis.__pdfPwned = 1; app.alert\\(1\\))>>',
      FONT,
    ]);
    const pages = await readPdfLines(file);
    expect(pages[0].join(' ')).toContain('Name: Test Student');
    // afterEach checks that globalThis.__pdfPwned was never set.
  });

  it('does not walk a page tree that claims millions of pages', async () => {
    // pdf.js checks /Count against the real page tree and corrects it, so the file reads as its one real page;
    // a count it did trust would be refused by the MAX_PDF_PAGES check. Either way the import must not loop.
    const file = pdf([
      '<</Type/Catalog/Pages 2 0 R>>',
      '<</Type/Pages/Kids[3 0 R]/Count 5000000>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
      PAGE_TEXT,
      FONT,
    ]);
    let pages: string[][] | undefined;
    let error: unknown;
    const ms = await elapsedAsync(async () => {
      try { pages = await readPdfLines(file); } catch (e) { error = e; }
    });
    expect(ms).toBeLessThan(3000);
    if (error) expect(String((error as Error).message)).toMatch(new RegExp(`at most ${MAX_PDF_PAGES} pages|couldn't be read`));
    else expect(pages!.length).toBeLessThanOrEqual(MAX_PDF_PAGES);
  });

  it('fails cleanly on deeply nested objects and a self-referencing page tree', async () => {
    const nested = pdf([
      '<</Type/Catalog/Pages 2 0 R>>',
      '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Junk ${'['.repeat(50_000)}${']'.repeat(50_000)}>>`,
      PAGE_TEXT,
    ]);
    const loop = pdf([
      '<</Type/Catalog/Pages 2 0 R>>',
      '<</Type/Pages/Kids[2 0 R]/Count 1>>',
    ]);
    for (const file of [nested, loop]) {
      const ms = await elapsedAsync(async () => {
        await expect(readPdfLines(file)).rejects.toBeInstanceOf(Error);
      });
      expect(ms).toBeLessThan(5000);
    }
  });

  it('rejects a file over 10 MB before pdf.js sees it', async () => {
    await expect(readPdfLines(new Uint8Array(MAX_IMPORT_FILE_BYTES + 1))).rejects.toThrow(/larger than 10 MB/);
  });
});

// ---- Backups ----

const backupJson = (sessions: unknown[] = [], extra: Record<string, unknown> = {}) => JSON.stringify({
  app: 'AscendEd', version: 1, exportedAt: '2026-01-01T00:00:00.000Z',
  data: { students: [], goalTemplates: [], sessions }, ...extra,
});
const session = (extra: Record<string, unknown> = {}) => ({ sessionId: 's1', studentId: 'st1', date: '2026-01-02', ...extra });

describe('hostile backups', () => {
  it('drops __proto__, constructor and prototype keys everywhere instead of polluting objects', () => {
    const proto = '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}';
    const text = backupJson([session({ goals: [{ goalId: 'g', goalName: 'n', goalType: 'ARTICULATION', data: '@P' }], serviceMinutes: '@M' })], {
      settings: '@S',
      __proto__: '@P',
    })
      .replace('"@P"', proto).replace('"@P"', proto)
      .replace('"@M"', '{"__proto__":5,"related":10}')
      .replace('"@S"', `{"studentGroups":[{"id":"g","name":"n","studentIds":[],"__proto__":{"polluted":1}}],"abcLists":${proto}}`);
    const parsed = parseBackup(text);
    const data = parsed.data.sessions[0].goals![0].data as Record<string, unknown>;
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
    expect(data.polluted).toBeUndefined();
    expect(Object.getPrototypeOf(parsed.data.sessions[0].serviceMinutes)).toBe(Object.prototype);
    expect((parsed as unknown as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects deeply nested JSON with a message, not a stack overflow', () => {
    const deep = backupJson([session({ goals: [{ goalId: 'g', goalName: 'n', goalType: 'ARTICULATION', data: '@D' }] })])
      .replace('"@D"', `{"x":${'['.repeat(200_000)}${']'.repeat(200_000)}}`);
    expect(elapsed(() => parseBackup(deep))).toBeLessThan(2000);
    expect(outcome(() => parseBackup(deep))).toBe('error');
  });

  it('rejects JSON nested too deep for a real backup with a message, before anything recursive reads it', () => {
    // Shallow enough for JSON.parse; at a few thousand levels the reviver and the checksum's canonicalJson overflow.
    const deep = backupJson([session({ goals: [{ goalId: 'g', goalName: 'n', goalType: 'ARTICULATION', data: '@D' }] })], { checksum: 'f'.repeat(64) })
      .replace('"@D"', `{"x":${'['.repeat(2_500)}1${']'.repeat(2_500)}}`);
    expect(outcome(() => parseBackup(deep))).toBe('error');
    expect(() => parseBackup(deep)).toThrow(/nested too deeply/);
  });

  it('rejects a file over 50 MB before parsing it', () => {
    const huge = backupJson() + ' '.repeat(MAX_BACKUP_FILE_BYTES);
    expect(() => parseBackup(huge)).toThrow(/too large/);
  });

  it('rejects a backup whose contents were changed after its checksum was written', async () => {
    const text = await backupFileText(createBackup({ students: [], goalTemplates: [], sessions: [session() as unknown as SessionData] }));
    expect(() => parseBackup(text.replace('2026-01-02', '2026-01-03'))).toThrow(/checksum/);
  });

  it('refuses hostile PBKDF2 settings in a password-protected backup without deriving a key', async () => {
    const protectedFile = (iterations: unknown, salt: unknown = 'AAAAAAAAAAAAAAAAAAAAAA==') => JSON.stringify({
      app: 'AscendEd', protected: { v: 1, salt, iterations, data: 'enc1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
    });
    for (const iterations of [1e9, 2 ** 31, -1, 0, 1.5, '600000', null, [600000], Infinity]) {
      const ms = await elapsedAsync(async () => {
        await expect(decryptBackupText(protectedFile(iterations), 'pw')).rejects.toThrow('Wrong password, or the file is damaged.');
      });
      expect(ms, `iterations ${String(iterations)}`).toBeLessThan(1500);
    }
    for (const salt of [null, 42, '', '!!!not base64!!!', { length: 1e9 }]) {
      await expect(decryptBackupText(protectedFile(1000, salt), 'pw')).rejects.toThrow('Wrong password, or the file is damaged.');
    }
    await expect(decryptBackupText('{"app":"AscendEd"}', 'pw')).rejects.toThrow('Wrong password, or the file is damaged.');
    await expect(decryptBackupText('not json', 'pw')).rejects.toThrow('Wrong password, or the file is damaged.');
  });

  it('survives structure-aware mutation of a valid backup (fuzz, fixed seed)', () => {
    const random = rng(0xbac0);
    const evil: unknown[] = [
      null, -1, 1e308, -0, '', 'x'.repeat(100_000), '<img src=x onerror=alert(1)>', '2026-02-30', '9999999-01-01',
      [], [[[[]]]], {}, { __proto__: null }, true, 'ARTICULATION', '__proto__', 'constructor', '\u0000', '\uD800',
    ];
    const template = {
      app: 'AscendEd', version: 1, exportedAt: '2026-01-01T00:00:00.000Z',
      data: {
        students: [{ id: 'st1', name: 'Sam', createdAt: '2026-01-01', goals: [{ id: 'g1', name: 'G', type: 'ARTICULATION', targetDate: '2026-06-01' }], iep: { serviceMinutes: 30, servicePer: 'week', services: [{ type: 'related', minutes: 30, per: 'week' }] } }],
        goalTemplates: [{ id: 't1', name: 'T', type: 'ARTICULATION', createdAt: '2026-01-01' }],
        sessions: [{ sessionId: 's1', studentId: 'st1', date: '2026-01-02', goals: [{ goalId: 'g1', goalName: 'G', goalType: 'ARTICULATION', data: { correct: 3 } }], serviceMinutes: { related: 20 } }],
      },
      settings: { studentGroups: [{ id: 'grp', name: 'Group', studentIds: ['st1'] }], commFunctions: [], abcLists: {} },
    };
    const leaves = (value: unknown, path: (string | number)[] = []): (string | number)[][] =>
      value !== null && typeof value === 'object'
        ? [path, ...Object.entries(value).flatMap(([k, v]) => leaves(v, [...path, Array.isArray(value) ? Number(k) : k]))]
        : [path];
    const paths = leaves(template).filter(p => p.length > 0);
    const crashes: string[] = [];
    for (let i = 0; i < 500; i++) {
      const doc = structuredClone(template) as Record<string, unknown>;
      const mutations = 1 + Math.floor(random() * 3);
      for (let m = 0; m < mutations; m++) {
        const path = paths[Math.floor(random() * paths.length)];
        let parent = doc as Record<string | number, unknown>;
        for (const key of path.slice(0, -1)) {
          const next = parent?.[key];
          if (next === null || typeof next !== 'object') { parent = undefined as never; break; }
          parent = next as Record<string | number, unknown>;
        }
        if (parent) parent[path[path.length - 1]] = evil[Math.floor(random() * evil.length)];
      }
      const text = JSON.stringify(doc);
      const start = performance.now();
      const result = outcome(() => parseBackup(text));
      expect(performance.now() - start, `mutation ${i} was slow`).toBeLessThan(2000);
      if (result === 'crash') crashes.push(`mutation ${i}: ${text.slice(0, 200)}`);
    }
    expect(crashes).toEqual([]);
  });
});

// ---- Custom goal type files (shared between devices) ----

describe('hostile custom goal type files', () => {
  it('keeps only valid types and never pollutes objects', () => {
    const text = '[{"__proto__":{"polluted":1},"id":"x"},{"constructor":{"prototype":{"polluted":1}}},null,7,"s",[]]';
    expect(outcome(() => parseCustomGoalTypesImport(text))).toBe('error');
    expect(outcome(() => parseCustomGoalTypesImport('{"customGoalTypes":{"length":1e9}}'))).toBe('error');
    expect(outcome(() => parseCustomGoalTypesImport('[' + '['.repeat(200_000)))).toBe('error');
  });

  it('rejects oversized names and labels rather than storing them', () => {
    const type = { id: 'c1', version: 1, name: 'x'.repeat(100_000), color: '#123456', kind: 'counter', counter: { label: 'L', perMinute: false } };
    expect(outcome(() => parseCustomGoalTypesImport(JSON.stringify([type])))).toBe('error');
  });
});

// ---- CSV and the text heuristics behind student import ----

describe('hostile CSV files', () => {
  it('escapes formula-like cells in session exports (CSV injection)', () => {
    const payloads = ['=HYPERLINK("https://example.invalid?"&A1,"click")', ' =1+1', '\t=1+1', '+1+1', '@SUM(A1)', '-1+1', '\r=1', '  -2+3'];
    const sessions = payloads.map((notes, i) => ({ sessionId: `s${i}`, studentId: 'st', studentName: 'Sam', date: '2026-01-02', notes, activity: '-5', goals: [] })) as unknown as SessionData[];
    const { csv } = buildSessionsCsv(sessions, 'Sam', {}, new Date('2026-01-03T00:00:00Z'));
    const rows = Papa.parse<Record<string, string>>(csv, { header: true }).data.filter(r => r['Session ID']);
    const notes = rows.map(r => r['Session Notes']);
    expect(notes).toHaveLength(payloads.length);
    for (const note of notes) expect(note.startsWith("'"), note).toBe(true);
    // A plain negative number is data, not a formula, and the import puts escaped cells back as they were.
    expect(rows.every(r => r['Activity'] === '-5')).toBe(true);
    expect(notes.map(unescapeCsvFormula)).toEqual(payloads);
  });

  it('keeps path characters out of export file names', () => {
    for (const name of ['../../etc/passwd', '..\\..\\Windows\\x', 'a/b:c*?"<>|', '\u0000']) {
      expect(sessionsCsvFileName(name, {}, new Date('2026-01-03T00:00:00Z'))).toMatch(/^sessions_[a-z0-9_]*_2026-01-03\.csv$/);
    }
  });

  it('does not let column names reach the prototype on session import', () => {
    const csv = 'Session ID,Date,Student ID,Goal ID,Goal Name,Goal Type,__proto__,Goal Data: __proto__,Goal Data: constructor,Goal Data: prototype,Goal Data: correct\n'
      + 's1,2026-01-02,st1,g1,G,ARTICULATION,x,{"polluted":1},y,z,3\n';
    const rows = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true, transform: unescapeCsvFormula }).data;
    const [imported] = parseSessionCsvRows(rows);
    const data = imported.goals[0].data as Record<string, unknown>;
    expect(Object.keys(data)).toEqual(['correct']);
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
  });

  // The student import reads goal text with many regex heuristics; none may be slow on any text a cell holds.
  const PATHOLOGICAL = [
    'a', '1', ' ', '1 ', '(', ')(', '-', '/', '1/', '1/1', '.', '%', '80% ', 'of ', '1 of ', 'by ', 'Goal 1: ', '\n',
    '\t', ', ', '; ', 'Annual Goal: ', 'with ', 'accuracy ', 'in 4 out of 5 ', '[student] ', '___ ', '2026-', 'Jan ',
  ].map(seed => seed.repeat(Math.ceil(40_000 / seed.length)));

  const HEURISTICS: [string, (text: string) => unknown][] = [
    ['classifyGoal', text => classifyGoal(text, text)],
    ['goalName', text => goalName(text)],
    ['goalTarget', text => goalTarget(classifyGoal('use words').type, text)],
    ['goalTargetDate', text => goalTargetDate(text)],
    ['splitGoals', text => splitGoals(text)],
    ['parseDate', text => parseDate(text)],
    ['parseService', text => parseService(text)],
    ['goalDirectionFor', text => [goalDirectionFor('BEHAVIOR_ABC', text), goalDirectionFor('BEHAVIOR_INTERVAL', text), goalDirectionFor('BEHAVIOR_FREQUENCY', text)]],
    ['vocabCategoryFor', text => vocabCategoryFor(text)],
  ];

  // Found by this harness and fixed: unanchored patterns such as /\d+\s+(?:out\s+)?of\s+\d+/ (classifyGoal, goalTarget,
  // parseService) and the /\s*\|\s*/ split in splitGoals restart at every position of a long run of digits or
  // spaces, so their time grew with the square of the run (a 40,000-digit cell took ~4 s in classifyGoal). The
  // heuristics now read at most MAX_TEXT_READ characters of a text, and splitGoals splits in one pass.
  it('runs every goal-text heuristic in under 250 ms on 40,000 characters of pathological text', () => {
    const slow: string[] = [];
    for (const text of PATHOLOGICAL) {
      for (const [name, call] of HEURISTICS) {
        const ms = elapsed(() => call(text));
        if (ms > 250) slow.push(`${name}(${JSON.stringify(text.slice(0, 12))}…): ${ms.toFixed(0)} ms`);
      }
    }
    expect(slow).toEqual([]);
  });

  // Found in review: adjacent whitespace-matching quantifiers backtracked cubically on a run of spaces
  // (parseServiceMinutesByType on a session CSV cell, the functions-count pattern inside classifyGoal / goalTarget).
  it('reads long runs of spaces in service-minute cells and function goals without backtracking', () => {
    const cells = [' '.repeat(10_000) + 'a', 'Related Service' + ' '.repeat(10_000) + ': 20', ' '.repeat(4_000) + ';' + ' '.repeat(4_000)];
    for (const cell of cells) expect(elapsed(() => parseServiceMinutesByType(cell)), JSON.stringify(cell.slice(-12))).toBeLessThan(10);
    for (const text of ['1' + ' '.repeat(1_998) + '!', '1 ' + 'a '.repeat(999) + '!', '1 (' + ' '.repeat(1_996) + '!']) {
      const ms = elapsed(() => { classifyGoal(text, text); goalTarget('COMMUNICATION_FUNCTIONS', text); });
      expect(ms, JSON.stringify(text.slice(0, 6))).toBeLessThan(10);
    }
    expect(parseServiceMinutesByType('Related Service :  20 ; AAC: 10')).toEqual({ related: 20, aac: 10 });
    expect(goalTarget('COMMUNICATION_FUNCTIONS', 'Sam will use 3 (or more) different  communicative\nfunctions')).toBe(3);
    expect(goalTarget('COMMUNICATION_FUNCTIONS', 'Sam will use 4 different functions')).toBe(4);
  });

  it('still reads a goal and its service minutes in full when they are within the limit', () => {
    const goal = `By June 2027, ${'given a model and visual supports, '.repeat(30)}the student will use 3-word phrases in 4 out of 5 opportunities.`;
    expect(goal.length).toBeGreaterThan(1_000);
    expect(goal.length).toBeLessThan(MAX_TEXT_READ);
    expect(goalTarget(classifyGoal(goal).type, goal)).toBe(80);
    expect(goalTargetDate(goal)).toBe('2027-06-30');
    expect(parseService(`${' '.repeat(1_500)}120 min/month`)).toEqual({ serviceMinutes: 120, servicePer: 'month' });
    expect(splitGoals('Speech: say /s/ | Language: use plurals \n\n Goal 3:  retell a story ')).toEqual([
      { area: 'Speech', text: 'say /s/' }, { area: 'Language', text: 'use plurals' }, { text: 'retell a story' },
    ]);
  });

  it('reads a sheet of hostile rows quickly and without crashing (fuzz, fixed seed)', () => {
    const random = rng(0x5eed);
    const cell = () => {
      const r = random();
      if (r < 0.15) return null;
      if (r < 0.25) return Math.floor(random() * 1e9) - 5e8;
      if (r < 0.3) return random() < 0.5;
      const seed = PATHOLOGICAL[Math.floor(random() * PATHOLOGICAL.length)];
      return seed.slice(0, Math.floor(random() * 5_000));
    };
    for (let i = 0; i < 60; i++) {
      const rows = [
        ['Name', 'Annual IEP Date', 'IEP Start', 'Service Minutes', 'Goal 1', 'Goal 2', 'Goals'],
        ...Array.from({ length: 20 }, () => ['Student', ...Array.from({ length: 6 }, cell)]),
      ];
      const start = performance.now();
      const result = outcome(() => readStudentRows(rows));
      expect(performance.now() - start, `sheet ${i} was slow`).toBeLessThan(3000);
      expect(result, `sheet ${i}`).not.toBe('crash');
    }
  });

  // A line of a PDF reaches iepGlanceRows' field reader, which looks ahead for the next label after every word.
  const LABEL_WORDS = ['school', 'grade', 'eligibility', 'case manager', 'dob', 'annual review', 'end date'];
  it('reads 160,000-character IEP at a Glance lines quickly', () => {
    const slow: string[] = [];
    for (const word of LABEL_WORDS) {
      for (const prefix of ['Name:', 'IEP Start Date:', 'IEP End Date:', 'Re-evaluation Date:']) {
        // 160,000 characters: before the fix this took ~1.4 s (quadratic); a regression costs seconds, not minutes.
        const line = `${prefix} ${` ${word}`.repeat(Math.ceil(160_000 / (word.length + 1)))}`;
        const ms = elapsed(() => iepGlanceRows([[ 'Name: Sam', line ]]));
        if (ms > 250) slow.push(`${prefix} + "${word}"…: ${ms.toFixed(0)} ms`);
      }
    }
    expect(slow).toEqual([]);
  });

  it('reads hostile IEP at a Glance text quickly', () => {
    const pages = [PATHOLOGICAL.map(text => `Name: ${text.slice(0, 5_000)}`), ['Student Name:', 'Goals:', ...PATHOLOGICAL.map(t => t.slice(0, 2_000))]];
    const start = performance.now();
    expect(outcome(() => readStudentRows(iepGlanceRows(pages)))).not.toBe('crash');
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
