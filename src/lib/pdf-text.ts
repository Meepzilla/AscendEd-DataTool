// The text of a PDF as lines, page by page, for importing students from an "IEP at a Glance" PDF. Uses pdf.js
// (the legacy build, which runs on older iPads too), loaded only when a PDF is imported. Text on the same
// baseline is one line, read left to right, so a form's two columns ("Name: …   Eligibility: …") stay together.

import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { checkImportFileSize } from './helpers';

export const MAX_PDF_PAGES = 200;
/** Text pieces read from one PDF, across all its pages: far more than any IEP at a Glance export holds. */
export const MAX_PDF_TEXT_ITEMS = 500_000;

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

/**
 * A loader whose result is cached — but only while it succeeds. A failed load used to stay rejected
 * forever for the session (the cached promise was never reset), so one failed pdf.js load meant
 * every later PDF import failed too. Here a rejection clears the cache, so the next call tries
 * again; concurrent callers still share the one in-flight load.
 */
export function createCachedLoader<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | null = null;
  return () => {
    if (!cached) {
      cached = load();
      cached = cached.catch(error => {
        cached = null;
        throw error;
      });
    }
    return cached;
  };
}

const loadPdfJs = createCachedLoader(async (): Promise<PdfJs> => {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined' && !lib.GlobalWorkerOptions.workerSrc) {
    // Served from this site (the bundler copies the worker), so it works offline and within the site's CSP.
    lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  }
  return lib;
});

/** Lines of text on each page. Throws if the file isn't a PDF or has no text (a scan). */
export async function readPdfLines(data: Uint8Array): Promise<string[][]> {
  checkImportFileSize(data.length);
  const lib = await loadPdfJs();
  // A copy: pdf.js takes over the buffer it is given.
  const task = lib.getDocument({ data: data.slice(), useSystemFonts: false, disableFontFace: true });
  let doc;
  try {
    doc = await task.promise;
  } catch {
    void task.destroy();
    throw new Error('This file couldn\'t be read as a PDF.');
  }
  try {
    if (doc.numPages > MAX_PDF_PAGES) {
      throw new Error(`This PDF has ${doc.numPages} pages (at most ${MAX_PDF_PAGES} pages can be imported at once).`);
    }
    const pages: string[][] = [];
    let itemCount = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      itemCount += content.items.length;
      if (itemCount > MAX_PDF_TEXT_ITEMS) {
        throw new Error('This PDF holds too much text to import. Export just the students\' pages, or a smaller group at a time.');
      }
      pages.push(toLines(content.items.filter((item): item is TextItem => 'str' in item)));
      page.cleanup();
    }
    if (!pages.some(lines => lines.length > 0)) throw new Error('This PDF has no text to read (it may be a scan). Export it from the program that made it instead.');
    return pages;
  } finally {
    // pdf.js 6 closes a document through its loading task (PDFDocumentProxy.destroy was removed).
    void task.destroy();
  }
}

/** Groups text pieces into lines by their baseline (top to bottom), each read left to right. */
export function toLines(items: Pick<TextItem, 'str' | 'transform' | 'width'>[]): string[] {
  type Row = { order: number; y: number; parts: { x: number; end: number; str: string }[] };
  const rows: Row[] = [];
  // Rows by 2-point band of their baseline: a piece within 2 points of a row's baseline is in that row's band or one
  // next to it, so only those are checked, not every row (which took time growing with the square of the rows).
  const bands = new Map<number, Row[]>();
  for (const item of items) {
    if (!item.str) continue;
    const x = item.transform[4];
    const y = item.transform[5];
    const band = Math.floor(y / 2);
    let row: Row | undefined;
    for (const near of [band - 1, band, band + 1]) {
      for (const candidate of bands.get(near) ?? []) {
        // The earliest row that is close enough, as a search of every row in order would find.
        if (Math.abs(candidate.y - y) < 2 && (!row || candidate.order < row.order)) row = candidate;
      }
    }
    if (!row) {
      row = { order: rows.length, y, parts: [] };
      rows.push(row);
      if (!bands.has(band)) bands.set(band, []);
      bands.get(band)!.push(row);
    }
    row.parts.push({ x, end: x + item.width, str: item.str });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map(row => {
      const parts = row.parts.sort((a, b) => a.x - b.x);
      let text = '';
      let end = -Infinity;
      for (const part of parts) {
        // A gap between pieces is a space, unless one of them already has it.
        if (text && part.x - end > 1 && !/\s$/.test(text) && !/^\s/.test(part.str)) text += ' ';
        text += part.str;
        end = part.end;
      }
      return text.replace(/\s+/g, ' ').trim();
    })
    .filter(Boolean);
}
