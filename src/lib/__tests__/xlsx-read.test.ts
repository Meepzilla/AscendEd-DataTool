import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readXlsx, serialToDate, MAX_XLSX_DATE_SERIAL } from '../xlsx-read';
import { MAX_IMPORT_FILE_BYTES } from '../helpers';

describe('serialToDate', () => {
  it('is one day later than the old base before Mar 1900, keeping the phantom leap day', () => {
    expect(serialToDate(1)).toBe('1900-01-01');
    expect(serialToDate(59)).toBe('1900-02-28');
    expect(serialToDate(60)).toBe('1900-02-29');
    expect(serialToDate(61)).toBe('1900-03-01');
  });
  it('leaves modern dates unchanged', () => {
    expect(serialToDate(45658)).toBe('2025-01-01');
    expect(serialToDate(45658, true)).toBe('2029-01-02');
  });
  it('accepts the last serial the format can hold', () => {
    expect(MAX_XLSX_DATE_SERIAL).toBe(2958465);
    expect(serialToDate(MAX_XLSX_DATE_SERIAL)).toBe('9999-12-31');
  });
  it('rejects serials outside the Excel range with an import error, not a raw RangeError', () => {
    expect(() => serialToDate(1e12)).toThrow(/outside the range Excel dates can hold/);
    expect(() => serialToDate(MAX_XLSX_DATE_SERIAL + 1)).toThrow(/outside the range Excel dates can hold/);
    expect(() => serialToDate(-5)).toThrow(/outside the range Excel dates can hold/);
    expect(() => serialToDate(Number.NaN)).toThrow(/outside the range Excel dates can hold/);
  });
});

describe('readXlsx', () => {
  it('rejects a file over 10 MB with a clear error', () => {
    expect(() => readXlsx(new Uint8Array(MAX_IMPORT_FILE_BYTES + 1))).toThrow(/larger than 10 MB/);
    expect(MAX_IMPORT_FILE_BYTES).toBe(10 * 1024 * 1024);
  });
  it('still rejects a small file that is not a workbook', () => {
    expect(() => readXlsx(new Uint8Array([1, 2, 3]))).toThrow(/isn't an Excel workbook/);
  });

  it('reads a time-of-day column as numbers, not dates, and still reads the dates', () => {
    // Styles: 0 general, 1 built-in date (14), 2 built-in time (20, h:mm), 3 custom h:mm, 4 date and time (22).
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/styles.xml': strToU8('<styleSheet><numFmts><numFmt numFmtId="164" formatCode="h:mm AM/PM"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="20"/><xf numFmtId="164"/><xf numFmtId="22"/></cellXfs></styleSheet>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>45658</v></c><c r="B1" s="2"><v>0.375</v></c><c r="C1" s="3"><v>0.5</v></c><c r="D1" s="4"><v>0.25</v></c><c r="E1" s="4"><v>45658.5</v></c></row></sheetData></worksheet>'),
    });
    expect(readXlsx(xlsx)).toEqual([['2025-01-01', 0.375, 0.5, 0.25, '2025-01-01']]);
  });

  it('replaces a bad numeric entity instead of aborting the whole import', () => {
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8('<sst><si><t>Bad &#x110000; entity</t></si><si><t>Fish &amp; Chips</t></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>'),
    });
    expect(readXlsx(xlsx)).toEqual([['Bad \uFFFD entity', 'Fish & Chips']]);
  });

  it('rejects a small workbook whose XML expands past the decompressed size cap', () => {
    // A handful of shared strings made of one repeated character: a few KB in the zip, past the
    // cap in total once opened. Several moderate entries keep the fixture build fast; the cap is
    // on the total across entries, so they trip it together.
    const filler = `<si><t>${'a'.repeat(4 * 1024 * 1024)}</t></si>`;
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8(`<sst>${filler.repeat(30)}</sst>`),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>'),
    });
    expect(xlsx.length).toBeLessThan(MAX_IMPORT_FILE_BYTES);
    expect(() => readXlsx(xlsx)).toThrow(/expands to more than 100 MB/);
  }, 30000);

  it('rejects a workbook by the sizes its zip declares, before unpacking anything', () => {
    // A workbook whose zip directory claims the shared strings unpack to over 100 MB, though they don't. Unpacking
    // allocates a buffer of the declared size, so the cap has to be applied to the declared sizes first.
    // The claim stays within 1,000 times the compressed size: deflate can't expand further (about 1,032 times),
    // and fflate 0.8.4 and later reject a larger claim as damaged before the app's own check sees it. So the shared
    // strings are text that barely compresses, enough of it that 1,000 times its compressed size is over 100 MB.
    let seed = 0x5eed;
    const letters = Array.from({ length: 200_000 }, () => {
      // mulberry32: well-mixed bits, so the text doesn't repeat.
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[((t ^ (t >>> 14)) >>> 0) % 64];
    }).join('');
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/sharedStrings.xml': strToU8(`<sst><si><t>${letters}</t></si></sst>`),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>'),
    }, { level: 6 });
    const view = new DataView(xlsx.buffer, xlsx.byteOffset, xlsx.byteLength);
    const name = strToU8('xl/sharedStrings.xml');
    const named = (at: number) => name.every((b, k) => xlsx[at + k] === b);
    let patched = 0;
    for (let i = 0; i + 46 <= xlsx.length; i++) {
      // A central directory entry: its signature, the compressed size at offset 20, the uncompressed size at 24
      // and the name at 46. The local header before the data says the same (sizes at 18 and 22, name at 30).
      if (view.getUint32(i, true) !== 0x02014b50 || view.getUint16(i + 28, true) !== name.length || !named(i + 46)) continue;
      const declared = view.getUint32(i + 20, true) * 1000;
      expect(declared).toBeGreaterThan(100 * 1024 * 1024);
      view.setUint32(i + 24, declared, true);
      const local = view.getUint32(i + 42, true);
      expect(view.getUint32(local, true)).toBe(0x04034b50);
      view.setUint32(local + 22, declared, true);
      patched++;
    }
    expect(patched).toBe(1);
    expect(() => readXlsx(xlsx)).toThrow(/expands to more than 100 MB/);
  });

  it('ignores rows and cells numbered past the caps instead of allocating for them', () => {
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData>'
        + '<row r="1"><c r="A1" t="inlineStr"><is><t>Student Name</t></is></c><c r="ZZZZ1" t="inlineStr"><is><t>Far</t></is></c></row>'
        + '<row r="2000000"><c r="A2000000" t="inlineStr"><is><t>Ghost</t></is></c></row>'
        + '</sheetData></worksheet>'),
    });
    expect(readXlsx(xlsx)).toEqual([['Student Name']]);
  });

  it('fails the import with a clear error when a date cell holds an out-of-range serial', () => {
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/styles.xml': strToU8('<styleSheet><cellXfs count="1"><xf numFmtId="14"/></cellXfs></styleSheet>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" s="0"><v>999999999999</v></c></row></sheetData></worksheet>'),
    });
    expect(() => readXlsx(xlsx)).toThrow(/outside the range Excel dates can hold/);
  });
});
