/**
 * Reads the product rows out of a PI that was sent as an Excel sheet. Pure functions: a sheet as plain data in, rows out
 * (the .xlsx file itself is opened in pi-excel-file.ts). It copes with merged cells (vendor, material, photo), a header that
 * is two rows tall, a second language inside a header, hidden rows, section titles and a TOTAL row.
 */
import type { PiRow } from './pi-parser';

/** A picture in the sheet, already placed: the row and column under its middle, and its size (for choosing between two). */
export interface ExcelImage { key: string; row: number; col: number; area: number }
/** One worksheet. Rows and columns are 0-based. A merge is [first row, first column, last row, last column]. */
export interface ExcelSheet { name: string; cells: string[][]; merges: [number, number, number, number][]; hiddenRows?: number[]; images: ExcelImage[] }
export interface ExcelRow extends PiRow { imageKey?: string }

type Kind = 'no' | 'picture' | 'model' | 'desc' | 'size' | 'material' | 'colour' | 'unit' | 'qty' | 'remark' | 'vendor';
const words: [Kind, RegExp][] = [
  ['picture', /picture|图片|\bphoto|\bimage/i],
  ['desc', /description|品名/i],
  ['size', /^size|尺寸|dimension|l\s*\*\s*w\s*\*\s*h/i],
  ['material', /material|材质|specification/i],
  ['colour', /colou?r|颜色/i],
  ['unit', /^unit|单\s*位/i],
  ['qty', /^qty|quantity|数量/i],
  ['remark', /remark|备注|^notes?$/i],
  ['model', /product\s*name|item\s*name|型号|^model|^name$/i],
  ['no', /^(s\.?\s*no\.?|sr\.?\s*no\.?|no\.?|序号)(\s|$)/i],
  ['vendor', /^(vendor|supplier|factory|brand)(\s*name)?(\s|$)|供应商|厂家|品牌/i],
];
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
const kindOf = (text: string) => { const t = squash(text); return t ? words.find(([, re]) => re.test(t))?.[0] : undefined; };
const total = /^(total|tatol|grand\s*total)\b|^(合计|总计|共计)/i;

/** The text a cell shows: a vertically merged cell shows its text on every row it covers; a horizontally merged one only in its first column. */
function reader(sheet: ExcelSheet) {
  const merged = new Map<string, [number, number, number, number]>();
  for (const m of sheet.merges) for (let r = m[0]; r <= m[2]; r++) for (let c = m[1]; c <= m[3]; c++) if (r !== m[0] || c !== m[1]) merged.set(`${r},${c}`, m);
  const own = (r: number, c: number) => sheet.cells[r]?.[c] ?? '';
  return {
    merged,
    at(r: number, c: number) { const m = merged.get(`${r},${c}`); return squash(m ? (c === m[1] ? own(m[0], m[1]) : '') : own(r, c)); },
    /** Rows covered by the merged cell around (r, c), or just r. */
    span(r: number, c: number): [number, number] { const m = merged.get(`${r},${c}`) || sheet.merges.find(x => x[0] === r && x[1] === c); return m ? [m[0], m[2]] : [r, r]; },
    /** Where a merged cell starts, so a merge that begins in the header can be skipped. */
    mergeEnd(r: number, c: number) { return (merged.get(`${r},${c}`) || sheet.merges.find(x => x[0] === r && x[1] === c))?.[2] ?? r; },
  };
}

interface Header { row: number; bodyStart: number; cols: Partial<Record<Kind, number>>; customer: string }
function findHeader(sheet: ExcelSheet, read: ReturnType<typeof reader>): Header | undefined {
  for (let r = 0; r < Math.min(sheet.cells.length, 80); r++) {
    const cols: Partial<Record<Kind, number>> = {}; let end = r;
    for (let c = 0; c < (sheet.cells[r]?.length || 0); c++) {
      const kind = kindOf(read.at(r, c)); if (!kind) continue;
      if (cols[kind] === undefined) cols[kind] = c;
      end = Math.max(end, read.mergeEnd(r, c));
    }
    if (cols.qty === undefined || (cols.desc === undefined && cols.model === undefined) || Object.keys(cols).length < 3) continue;
    // the column left of the first labelled one holds the vendor (merged cells); the header above it names the buyer
    const first = Math.min(...Object.values(cols) as number[]);
    if (cols.vendor === undefined && first > 0) cols.vendor = first - 1;
    const label = cols.vendor !== undefined && kindOf(read.at(r, cols.vendor)) !== 'vendor' ? read.at(r, cols.vendor) : '';
    return { row: r, bodyStart: end + 1, cols, customer: /^(no\.?|序号|vendor|supplier)$/i.test(label) ? '' : label };
  }
  return undefined;
}

function quantityOf(text: string) {
  const parts = text.match(/\d+(?:\.\d+)?/g) || [];
  if (!parts.length) return 0;
  const sum = /^\d+(\s*\+\s*\d+)+$/.test(text) ? parts.reduce((a, n) => a + Number(n), 0) : Number(parts[0]);
  return Number.isSafeInteger(Math.round(sum)) && sum > 0 && sum <= 1000000 ? Math.round(sum) : 0;
}

export function parseExcelSheets(sheets: ExcelSheet[]): { rows: ExcelRow[]; customer: string } {
  const rows: ExcelRow[] = []; let customer = '';
  for (const sheet of sheets) {
    const read = reader(sheet), header = findHeader(sheet, read);
    if (!header) continue;
    customer ||= header.customer;
    const { cols } = header, hidden = new Set(sheet.hiddenRows || []), text = (r: number, kind: Kind) => cols[kind] === undefined ? '' : read.at(r, cols[kind]!);
    const pictureCols = cols.picture !== undefined ? [cols.picture] : [cols.desc, cols.model].filter((c): c is number => c !== undefined);
    let carried = '';
    for (let r = header.bodyStart; r < sheet.cells.length; r++) {
      if (hidden.has(r)) continue;
      const width = sheet.cells[r]?.length || 0;
      let ended = false;
      for (let c = 0; c < width; c++) if (c !== cols.vendor && total.test(read.at(r, c))) ended = true;
      if (ended) break; // a total row closes the table
      const vendor = text(r, 'vendor'); if (vendor) carried = vendor;
      const code = text(r, 'model'), own = text(r, 'desc'), size = text(r, 'size'), material = text(r, 'material'), colour = text(r, 'colour'), unit = text(r, 'unit'), qtyText = text(r, 'qty');
      const quantity = quantityOf(qtyText);
      // a row with only a title in it ("BEDROOM") is a section heading, not a product
      if (!code && !own) continue;
      if (!quantity && !unit && !size && !material && !colour) continue;
      const [from, to] = cols.picture !== undefined ? read.span(r, cols.picture) : [r, r];
      const image = sheet.images.filter(i => i.row >= from && i.row <= to && pictureCols.includes(i.col)).sort((a, b) => b.area - a.area)[0];
      const remark = [text(r, 'remark'), qtyText && !/^\d+(\.0+)?$/.test(qtyText) ? `Qty: ${qtyText}` : ''].filter(Boolean).join(' · ');
      rows.push({ vendor: vendor || carried, code, description: own, size, material, colour, unit: unit.toLowerCase() || 'pcs', quantity, remark: remark || undefined, imageKey: image?.key });
    }
  }
  return { rows, customer };
}
