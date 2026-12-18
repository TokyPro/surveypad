import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import readXlsxFile from "read-excel-file/node";
import { badRequest } from "./errors.js";

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** A workbook: the rows of each sheet, by name. */
export type Book = { sheet: string; rows: unknown[][] }[];

const MAX_INFLATED = 80 * 1024 * 1024, MAX_PARTS = 2000, MAX_ROWS = 20_000, MAX_COLS = 200;

/** A small zip can hold gigabytes: it is unpacked within a limit before the reader sees it. */
function assertReasonable(data: Buffer) {
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw badRequest("not_a_workbook", "That file isn't an Excel .xlsx workbook");
  const tooBig = () => badRequest("workbook_too_big", "That workbook is too big to read. Keep only the sheets SurveyPad needs and try again.");
  let left = MAX_INFLATED;
  try {
    const parts = data.readUInt16LE(end + 10);
    if (parts > MAX_PARTS) throw tooBig();
    let p = data.readUInt32LE(end + 16);
    for (let k = 0; k < parts; k++) {
      const method = data.readUInt16LE(p + 10), size = data.readUInt32LE(p + 20), at = data.readUInt32LE(p + 42);
      const start = at + 30 + data.readUInt16LE(at + 26) + data.readUInt16LE(at + 28), raw = data.subarray(start, start + size);
      left -= method === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, left) }).length : raw.length;
      if (left <= 0) throw tooBig();
      p += 46 + data.readUInt16LE(p + 28) + data.readUInt16LE(p + 30) + data.readUInt16LE(p + 32);
    }
  } catch (e) {
    if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw tooBig();
    if ((e as { status?: number }).status) throw e;
    throw badRequest("not_a_workbook", "That file isn't an Excel .xlsx workbook");
  }
}

function checkRows(book: Book): Book {
  for (const { sheet, rows } of book)
    if (rows.length > MAX_ROWS || rows.some((r) => r.length > MAX_COLS))
      throw badRequest("sheet_too_big", `The "${sheet}" sheet is too big: ${MAX_ROWS.toLocaleString("en-GB")} rows and ${MAX_COLS} columns at most`);
  return book;
}

/** Comma, semicolon or tab separated values: whichever the first line uses. */
function readCsv(text: string): unknown[][] {
  const first = text.slice(0, text.search(/[\r\n]|$/)), sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/** Reads an uploaded .xlsx, or a .csv saved from Excel. Formula cells give the result Excel saved, never the formula. */
export async function readBook(data: Buffer, fileName: string): Promise<Book> {
  if (/\.csv$/i.test(fileName)) {
    if (data.includes(0)) throw badRequest("not_a_csv", `${fileName} isn't a CSV file`);
    const utf8 = data.toString("utf8").replace(/^\uFEFF/, "");
    return checkRows([{ sheet: "CSV", rows: readCsv(utf8.includes("\uFFFD") ? new TextDecoder("windows-1252").decode(data) : utf8) }]);
  }
  assertReasonable(data);
  let sheets: { sheet: string; data: unknown[][] }[];
  try {
    sheets = (await readXlsxFile(data)) as unknown as typeof sheets;
  } catch {
    throw badRequest("not_a_workbook", "That file isn't an Excel .xlsx workbook");
  }
  return checkRows(sheets.map((s) => ({ sheet: s.sheet, rows: s.data })));
}

/* ---- writing ---- */

export type Cell = string | number | null | undefined;
/** 1 bold, 2 green, 3 amber. */
export type RowStyle = 0 | 1 | 2 | 3;
export interface SheetOut {
  name: string;
  rows: Cell[][];
  widths: number[];
  /** Style of each row; without it the first row is bold. */
  styles?: RowStyle[];
  /** Rows that stay on screen when scrolling. */
  frozen?: number;
}

const esc = (v: string) => v.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const column = (i: number): string => (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
/** Excel refuses some characters in a sheet name, names over 31 characters and two equal names. */
export function sheetNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((n, i) => {
    const base = n.replace(/[\\/?*[\]:]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || `Sheet ${i + 1}`;
    let name = base;
    for (let k = 2; seen.has(name.toLowerCase()); k++) name = `${base.slice(0, 27)} ${k}`;
    seen.add(name.toLowerCase());
    return name;
  });
}

function zip(files: { name: string; data: string }[]): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), data = Buffer.from(f.data), packed = deflateRawSync(data), crc = crc32(data);
    const h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, name, packed);
    central.push(c, name);
    at += 30 + name.length + packed.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...central, end]);
}

const NS = "http://schemas.openxmlformats.org", HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', REL = `${NS}/officeDocument/2006/relationships`;
const PKG = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const XF = [0, 1, 2, 3].map((s) => `numFmtId="0" fontId="${s === 1 ? 1 : 0}" fillId="${s >= 2 ? s : 0}" borderId="0" xfId="0" applyFont="1" applyFill="1"`);
const fill = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
/* Styles 4 to 7 are 0 to 3 for text that begins like a formula: Excel keeps it as text even after it is edited. */
const STYLES = `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill("FFDDF0D5")}${fill("FFFFF0C2")}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8">${XF.map((x) => `<xf ${x}/>`).join("")}${XF.map((x) => `<xf ${x} quotePrefix="1"/>`).join("")}</cellXfs></styleSheet>`;

function sheetXml({ rows, widths, styles, frozen = 1 }: SheetOut): string {
  const wide = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const data = rows.map((r, ri) => {
    const style = styles ? (styles[ri] ?? 0) : ri === 0 ? 1 : 0;
    const cells = Array.from({ length: style >= 2 ? wide : r.length }, (_, ci) => {
      const v = r[ci], at = `${column(ci)}${ri + 1}`;
      if (v === "" || v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return style ? `<c r="${at}" s="${style}"/>` : "";
      if (typeof v === "number") return `<c r="${at}" s="${style}"><v>${v}</v></c>`;
      return `<c r="${at}" t="inlineStr" s="${/^[=+\-@\t\r]/.test(v) ? style + 4 : style}"><is><t xml:space="preserve">${esc(v.slice(0, 32_000))}</t></is></c>`;
    });
    return `<row r="${ri + 1}">${cells.join("")}</row>`;
  });
  const pane = frozen ? `<pane ySplit="${frozen}" topLeftCell="A${frozen + 1}" activePane="bottomLeft" state="frozen"/>` : "";
  return `${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${data.join("")}</sheetData></worksheet>`;
}

/** Writes an .xlsx workbook. Text is always stored as text, so nothing typed by a user can run as a formula. */
export function writeBook(sheets: SheetOut[]): Buffer {
  const names = sheetNames(sheets.map((s) => s.name)), n = sheets.map((_, i) => i + 1);
  return zip([
    { name: "[Content_Types].xml", data: `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${PKG}.sheet.main+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="${PKG}.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="${PKG}.styles+xml"/></Types>` },
    { name: "_rels/.rels", data: `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", data: `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${n.map((i) => `<sheet name="${esc(names[i - 1]!)}" sheetId="${i}" r:id="rId${i}"/>`).join("")}</sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships">${n.map((i) => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("")}<Relationship Id="rId${n.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ]);
}
/** For the Content-Disposition header. */
export const attachment = (name: string) => `attachment; filename="${name.replace(/[^\w\-. ()&']+/g, "").trim() || "workbook.xlsx"}"`;
