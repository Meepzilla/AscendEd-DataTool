import { strFromU8, unzipSync } from 'fflate';
import { checkImportFileSize } from './helpers';

// Bounds on what a workbook file can make this parser do. The compressed size is already capped at
// 10 MB (checkImportFileSize), but zip entries expand far past their compressed size, and row and
// column references are file-controlled numbers used as array indices, so both get their own caps.
// A student import sheet is a class list: a few hundred rows and a couple of dozen columns at most,
// so these sit far above any real sheet while keeping a hostile one cheap to reject.
export const MAX_XLSX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const MAX_XLSX_ROWS = 10_000;
export const MAX_XLSX_COLUMNS = 1_000;
// Excel serial dates the app can hold as YYYY-MM-DD: serial 1 (1900-01-01) through 9999-12-31
// (serial 2,958,465 in the 1900 system; the 1904 system runs 1,462 lower, so one ceiling covers both).
export const MAX_XLSX_DATE_SERIAL = 2_958_465;

// Reads the first worksheet of an Excel workbook (.xlsx) into rows of cell values, for importing students.
// An .xlsx file is a zip of XML files: the worksheet holds numbers and pointers into a shared list of strings,
// and a cell's style says whether its number is a date. Only what an import needs is read: text, numbers,
// true/false and dates (as YYYY-MM-DD). Formulas give their last calculated value.

export type CellValue = string | number | boolean | null;

// Looked up by own name only: "&toString;" must stay as written, not read the object's toString.
const ENTITIES: Record<string, string> = Object.assign(Object.create(null), { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
  if (e[0] !== '#') return Object.hasOwn(ENTITIES, e) ? ENTITIES[e] : m;
  const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  // A code point above 0x10FFFF (or otherwise invalid) becomes the replacement character instead of
  // throwing and aborting the whole import.
  try { return String.fromCodePoint(code); } catch { return '\uFFFD'; }
});

// Elements are found by scanning forward with indexOf, never with patterns such as /<row\b([^>]*)>([\s\S]*?)<\/row>/g.
// A pattern like that, given an opening tag with no closing tag, scans to the end of the text and then tries again
// from the next opening tag, so a sheet of unclosed tags (a few KB once zipped) took time growing with the square
// of their number and froze the page. The scans below read each part of the text once: when a tag's ">" or an
// element's closing tag is missing, no later one can be complete either, so the search stops there.

/** A letter, digit or underscore: a character that continues a tag name (what \b checks after one). */
const isWordChar = (code: number) => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;

/** Where the next <name tag starts (not <names, <name_x…) at or after `from`, and where its name ends; null if none. */
function nextTag(xml: string, name: string, from: number): { start: number; afterName: number } | null {
  const open = `<${name}`;
  for (let at = xml.indexOf(open, from); at !== -1; at = xml.indexOf(open, at + open.length)) {
    const afterName = at + open.length;
    if (afterName >= xml.length || !isWordChar(xml.charCodeAt(afterName))) return { start: at, afterName };
  }
  return null;
}

/** The attributes (the text between the name and ">") of each <name …> tag, in order: like /<name\b([^>]*)>/g. */
function* openTags(xml: string, name: string): Generator<string> {
  for (let tag = nextTag(xml, name, 0); tag; ) {
    const tagEnd = xml.indexOf('>', tag.afterName);
    if (tagEnd === -1) return;
    yield xml.slice(tag.afterName, tagEnd);
    tag = nextTag(xml, name, tagEnd + 1);
  }
}

interface XmlElement { attrs: string; body: string; selfClosing: boolean }

/**
 * Each <name …>…</name> element (or self-closing <name … />), in order, with its attributes and its body. An opening
 * tag with no closing tag after it is skipped; self-closing ones after it are still read.
 */
function* elements(xml: string, name: string): Generator<XmlElement> {
  const close = `</${name}>`;
  // Once a closing tag is found missing, none comes later either: it isn't searched for again, which is what keeps
  // a run of unclosed tags from rescanning the rest of the text once each.
  let closeMissing = false;
  for (let tag = nextTag(xml, name, 0); tag; ) {
    const tagEnd = xml.indexOf('>', tag.afterName);
    if (tagEnd === -1) return;
    if (tagEnd > tag.afterName && xml.charCodeAt(tagEnd - 1) === 47 /* "/" */) {
      yield { attrs: xml.slice(tag.afterName, tagEnd - 1), body: '', selfClosing: true };
      tag = nextTag(xml, name, tagEnd + 1);
      continue;
    }
    const end = closeMissing ? -1 : xml.indexOf(close, tagEnd + 1);
    if (end === -1) {
      closeMissing = true;
      tag = nextTag(xml, name, tagEnd + 1);
      continue;
    }
    yield { attrs: xml.slice(tag.afterName, tagEnd), body: xml.slice(tagEnd + 1, end), selfClosing: false };
    tag = nextTag(xml, name, end + close.length);
  }
}

/** The body of the first <name>…</name> element that has one, or undefined. */
function firstBody(xml: string, name: string): string | undefined {
  for (const element of elements(xml, name)) if (!element.selfClosing) return element.body;
  return undefined;
}

/** The text with every <name…</name> element taken out (like /<name\b[\s\S]*?<\/name>/g replaced by ''). */
function withoutElements(xml: string, name: string): string {
  const close = `</${name}>`;
  let out = '';
  let kept = 0;
  for (let tag = nextTag(xml, name, 0); tag; ) {
    const end = xml.indexOf(close, tag.afterName);
    if (end === -1) break;
    out += xml.slice(kept, tag.start);
    kept = end + close.length;
    tag = nextTag(xml, name, kept);
  }
  return out + xml.slice(kept);
}

/** All the text in an element, joining rich-text runs (<r><t>…</t></r>) and leaving out phonetic hints (<rPh>). */
const textOf = (xml: string) => [...elements(withoutElements(xml, 'rPh'), 't')].map(t => decode(t.body)).join('');

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** Excel's own limit on a number format code. A longer one in a file is read only this far. */
const MAX_FORMAT_CODE_LENGTH = 255;

// Built-in number formats that show a date (ECMA-376 18.8.30). 18-21 and 45-47 show only a time of day (h:mm,
// mm:ss): their values are fractions of a day, not dates, so they stay numbers.
const BUILT_IN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** Which cell styles (by index) show a date. */
function dateStyles(stylesXml: string | undefined): Set<number> {
  const result = new Set<number>();
  if (!stylesXml) return result;
  const custom = new Map<number, string>();
  for (const tag of openTags(stylesXml, 'numFmt')) {
    // Capped, because the bracket pattern below rescans an unclosed "[" run from each of its positions.
    custom.set(Number(attr(tag, 'numFmtId')), decode(attr(tag, 'formatCode') ?? '').slice(0, MAX_FORMAT_CODE_LENGTH));
  }
  const xfs = firstBody(stylesXml, 'cellXfs') ?? '';
  [...openTags(xfs, 'xf')].forEach((tag, index) => {
    const id = Number(attr(tag, 'numFmtId') ?? 0);
    // A custom format is a date if it has day, month or year codes outside quoted text and [colour] brackets.
    const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
    if (BUILT_IN_DATE_FORMATS.has(id) || /[dy]|m{3,}/i.test(code)) result.add(index);
  });
  return result;
}

/** A spreadsheet date number as YYYY-MM-DD (days since 30 Dec 1899, or since 1 Jan 1904 in 1904 workbooks). */
export function serialToDate(serial: number, date1904 = false): string {
  // A serial from the file can be any number a cell holds. Outside the range Excel dates cover, the
  // Date below overflows and toISOString throws a raw RangeError; reject with an import error instead.
  if (!Number.isFinite(serial) || serial < 1 || serial > MAX_XLSX_DATE_SERIAL) {
    throw new Error(`The workbook holds a date outside the range Excel dates can hold (${serial}), so it can't be imported.`);
  }
  const days = Math.floor(serial) + (date1904 ? 1462 : 0);
  // Excel's 1900 system counts a leap day that never happened (1900 wasn't a leap year), so serials below
  // 60 are one day short of the real date: 1 is 1900-01-01 and 59 is 1900-02-28. Serial 60 stays the
  // phantom leap day, 1900-02-29 (a Date can't hold it: it normalizes to Mar 1), and 61 onwards are
  // already right.
  if (!date1904 && days === 60) return '1900-02-29';
  const adjusted = !date1904 && days < 60 ? days + 1 : days;
  return new Date(Date.UTC(1899, 11, 30) + adjusted * 86_400_000).toISOString().slice(0, 10);
}

/** Column letters ("A", "AB") as a 0-based index. */
const columnIndex = (ref: string) => {
  // The row digits are trimmed off the end with a loop: /\d+$/ rescans a long digit run from each of its positions.
  let end = ref.length;
  while (end > 0 && ref.charCodeAt(end - 1) >= 48 && ref.charCodeAt(end - 1) <= 57) end--;
  let n = 0;
  for (let i = 0; i < end; i++) n = n * 26 + ref.charCodeAt(i) - 64;
  return n - 1;
};

/** The rows of the workbook's first worksheet. Throws if the file isn't a workbook. */
export function readXlsx(data: Uint8Array): CellValue[][] {
  checkImportFileSize(data.length);
  // The 10 MB limit bounds the zip as sent; what matters for memory is how large the XML is once opened. Each
  // entry is unpacked into a buffer of the size its zip header declares (and never past it), so adding up the
  // declared sizes before anything is unpacked bounds the memory an import can take, however the file lies.
  const tooLarge = new Error('This workbook expands to more than 100 MB of XML when it is opened, so it can\'t be imported. Split it into smaller files and try again.');
  let declaredBytes = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data, {
      filter: f => {
        if (!(f.name.startsWith('xl/') && f.name.endsWith('.xml') || f.name.endsWith('.rels'))) return false;
        // A stored (uncompressed) entry is copied as it is; a compressed one is unpacked to its declared size.
        declaredBytes += f.compression === 0 ? f.size : f.originalSize;
        if (declaredBytes > MAX_XLSX_UNCOMPRESSED_BYTES) throw tooLarge;
        return true;
      },
    });
  } catch (error) {
    if (error === tooLarge) throw error;
    throw new Error('This file isn\'t an Excel workbook (.xlsx).');
  }
  // A second check on what was actually unpacked, in case a future version of the zip library grows a buffer.
  let uncompressedBytes = 0;
  for (const entry of Object.values(files)) {
    uncompressedBytes += entry.length;
    if (uncompressedBytes > MAX_XLSX_UNCOMPRESSED_BYTES) throw tooLarge;
  }
  // Only the zip's own entries: a relationship Target of "/constructor" must not read Object.
  const read = (name: string) => (Object.hasOwn(files, name) && files[name] instanceof Uint8Array ? strFromU8(files[name]) : undefined);
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new Error('This file isn\'t an Excel workbook (.xlsx).');

  // The first sheet in the workbook's order, found through its relationship id.
  const firstSheet = openTags(workbook, 'sheet').next().value ?? '';
  const relId = attr(firstSheet, 'r:id');
  const rels = read('xl/_rels/workbook.xml.rels') ?? '';
  const target = [...openTags(rels, 'Relationship')].find(r => attr(r, 'Id') === relId);
  const targetPath = (target && attr(target, 'Target')) || 'worksheets/sheet1.xml';
  const sheetPath = targetPath.startsWith('/') ? targetPath.slice(1) : `xl/${targetPath.replace(/^(\.\.\/)+xl\//, '')}`;
  const sheet = read(sheetPath);
  if (!sheet) throw new Error('The workbook has no worksheet to read.');

  const date1904 = [...openTags(workbook, 'workbookPr')].some(tag => /\bdate1904="(1|true)"/.test(tag));
  const shared = [...elements(read('xl/sharedStrings.xml') ?? '', 'si')].map(si => textOf(si.body));
  const dates = dateStyles(read('xl/styles.xml'));

  const rows: CellValue[][] = [];
  for (const rowElement of elements(sheet, 'row')) {
    const rowNumber = Number(attr(rowElement.attrs, 'r')) || rows.length + 1;
    // A row number from the file is used as an array index below; one past the cap is skipped rather
    // than forcing an array that size to exist.
    if (rowNumber < 1 || rowNumber > MAX_XLSX_ROWS) continue;
    const row: CellValue[] = [];
    for (const { attrs, body } of elements(rowElement.body, 'c')) {
      const ref = attr(attrs, 'r');
      const col = ref ? columnIndex(ref) : row.length;
      if (col < 0 || col >= MAX_XLSX_COLUMNS) continue;
      const type = attr(attrs, 't');
      const raw = firstBody(body, 'v');
      let value: CellValue = null;
      if (type === 'inlineStr') value = textOf(body);
      else if (raw === undefined) value = null;
      else if (type === 's') value = shared[Number(raw)] ?? null;
      else if (type === 'str' || type === 'e') value = decode(raw);
      else if (type === 'b') value = raw === '1';
      // An ISO 8601 date cell (some libraries write these instead of serials): its day, like a serial date's.
      // Anything else in one (a time alone) is kept as its text rather than read as a number.
      else if (type === 'd') value = /^\d{4}-\d{2}-\d{2}/.exec(decode(raw).trim())?.[0] ?? decode(raw);
      else {
        const n = Number(raw);
        // A time with no date (0 up to 1, e.g. 0.375 for 9:00) in a date-and-time format isn't a date either.
        const isDate = Number.isFinite(n) && !(n >= 0 && n < 1) && dates.has(Number(attr(attrs, 's') ?? 0));
        value = isDate ? serialToDate(n, date1904) : n;
      }
      row[col] = value;
    }
    rows[rowNumber - 1] = Array.from(row, v => v ?? null);
  }
  return Array.from(rows, r => r ?? []);
}
