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
export interface ExcelRow extends PiRow { imageKey?: string; required?: string; category?: string }
/** Something the user should know about the file. `text` is an i18n key, `params` fill its {placeholders}. */
export interface PiWarning { text: string; params?: Record<string, string | number> }

type Kind = 'no' | 'picture' | 'model' | 'desc' | 'size' | 'material' | 'colour' | 'unit' | 'qty' | 'remark' | 'vendor' | 'pi' | 'order' | 'customer' | 'date' | 'category';
/** Heading words for each column. The first match wins, so the narrower headings come before the wider ones. */
const words: [Kind, RegExp][] = [
  ['picture', /picture|图片|\bphoto|\bimage/i],
  ['pi', /^(final\s*)?(pi|proforma(\s*invoice)?)\s*(no\.?|number|#)?$/i],
  ['order', /^(order|po)\s*(ref(erence)?\.?|no\.?|number|#)(\s|$)/i],
  ['customer', /^(customer|client|buyer)(\s*name)?(\s|$)|客户/i],
  ['date', /(delivery|required|dispatch)\s*(by\s*)?date|^required\s*delivery|^delivery$|交货|交期/i],
  ['category', /categor|^product\s*type/i],
  ['desc', /description|particulars|品名/i],
  ['size', /\bsize\b|尺寸|dimension|l\s*[*x]\s*w\s*[*x]\s*h/i],
  ['material', /material|材质|specification|^specs?$/i],
  ['colour', /colou?r|颜色/i],
  ['unit', /^(unit|uom)\b|单\s*位/i],
  ['qty', /\bqty\b|quantity|数量|^nos\.?$/i],
  ['remark', /remark|备注|^notes?$|comment/i],
  ['model', /(product|item)\s*(name|code)|型号|^model|^(name|product|item|code)$/i],
  ['no', /^((s|sr|sl)\.?\s*no\.?|no\.?|#|序号)(\s|$)/i],
  ['vendor', /^(vendor|supplier|factory|brand)(\s*name)?(\s|$)|供应商|厂家|品牌/i],
];
/** Money columns are never product data ("Unit Price" is not the unit). */
const money = /price|amount|\brate\b|\bcost\b|\bvalue\b|单价|金额/i;
export const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
const kindOf = (text: string) => { const t = squash(text).replace(/\s*\*+$/, ''); return t && !money.test(t) ? words.find(([, re]) => re.test(t))?.[0] : undefined; };
export const total = /^(total|tatol|grand\s*total)\b|^(合计|总计|共计)/i;

/** The text a cell shows: a vertically merged cell shows its text on every row it covers; a horizontally merged one only in its first column. */
export function reader(sheet: ExcelSheet) {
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

interface Header { row: number; bodyStart: number; cols: Partial<Record<Kind, number>>; customer: string; ignored: string[] }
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
    // headings that were not recognised, so the user can be told what is not imported
    const used = new Set(Object.values(cols)), ignored: string[] = [];
    for (let c = 0; c < (sheet.cells[r]?.length || 0); c++) { const heading = read.at(r, c); if (heading && !used.has(c) && !kindOf(heading)) ignored.push(heading); }
    return { row: r, bodyStart: end + 1, cols, customer: /^(no\.?|序号|vendor|supplier)$/i.test(label) ? '' : label, ignored };
  }
  return undefined;
}

export function quantityOf(text: string) {
  const clean = text.replace(/(\d),(?=(\d{2},)*\d{3}\b)/g, '$1').trim(); // "1,000" and "1,00,000" are one number
  const parts = clean.match(/\d+(?:\.\d+)?/g) || [];
  if (!parts.length || clean.startsWith('-')) return 0;
  const sum = /^\d+(\s*\+\s*\d+)+$/.test(clean) ? parts.reduce((a, n) => a + Number(n), 0) : Number(parts[0]);
  return Number.isSafeInteger(Math.round(sum)) && sum > 0 && sum <= 1000000 ? Math.round(sum) : 0;
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A delivery date as yyyy-mm-dd, '' when it cannot be read. Accepts Excel's day number, 2027-01-15, 15/01/2027 (day first) and 15-Jan-2027. */
export function dateOf(text: string): string {
  const t = squash(text);
  const build = (y: number, m: number, d: number) => {
    const date = new Date(Date.UTC(y, m - 1, d));
    return y >= 2000 && y <= 2100 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : '';
  };
  const year = (y: string) => y.length === 2 ? 2000 + Number(y) : Number(y);
  let m: RegExpExecArray | null;
  if (/^\d{5}(\.\d+)?$/.test(t)) { const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 86400000); return build(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()); }
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t))) return build(Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t))) { const a = Number(m[1]), b = Number(m[2]); return b > 12 && a <= 12 ? build(year(m[3]), a, b) : build(year(m[3]), b, a); }
  if ((m = /^(\d{1,2})(?:st|nd|rd|th)?[-\s/]([a-z]{3})[a-z]*\.?[-\s/,]+(\d{4}|\d{2})$/i.exec(t))) return build(year(m[3]), months.indexOf(m[2].toLowerCase()) + 1, Number(m[1]));
  return '';
}

const units: Record<string, string> = { pc: 'pcs', piece: 'pcs', pieces: 'pcs', nos: 'pcs', no: 'pcs', sets: 'set', pairs: 'pair', 套: 'set', 个: 'pcs', 件: 'pcs', 只: 'pcs', 张: 'pcs', 台: 'pcs', 对: 'pair' };
export const unitOf = (text: string) => { const u = text.toLowerCase().replace(/\.+$/, ''); return units[u] || u || 'pcs'; };

export function parseExcelSheets(sheets: ExcelSheet[]): { rows: ExcelRow[]; customer: string; pi: string; order: string; warnings: PiWarning[] } {
  const rows: ExcelRow[] = [], warnings: PiWarning[] = []; let customer = '';
  const ignored = new Set<string>(), pis = new Set<string>(), orders = new Set<string>(), customers = new Set<string>(), badDates = new Set<string>();
  for (const sheet of sheets) {
    const read = reader(sheet), header = findHeader(sheet, read);
    if (!header) continue;
    customer ||= header.customer;
    header.ignored.forEach(h => ignored.add(h));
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
      const code = text(r, 'model'), own = text(r, 'desc'), size = text(r, 'size'), material = text(r, 'material'), colour = text(r, 'colour'), unit = text(r, 'unit'), qtyText = text(r, 'qty'), dateText = text(r, 'date'), category = text(r, 'category');
      const quantity = quantityOf(qtyText);
      // a row with only a title in it ("BEDROOM") is a section heading, not a product
      if (!code && !own) continue;
      if (!qtyText && !unit && !size && !material && !colour && !dateText && !category) continue;
      const [from, to] = cols.picture !== undefined ? read.span(r, cols.picture) : [r, r];
      const image = sheet.images.filter(i => i.row >= from && i.row <= to && pictureCols.includes(i.col)).sort((a, b) => b.area - a.area)[0];
      const remark = [text(r, 'remark'), qtyText && !/^\d[\d,]*(\.0+)?$/.test(qtyText) ? `Qty: ${qtyText}` : ''].filter(Boolean).join(' · ');
      const required = dateOf(dateText); if (dateText && !required) badDates.add(dateText);
      if (text(r, 'pi')) pis.add(text(r, 'pi'));
      if (text(r, 'order')) orders.add(text(r, 'order'));
      if (text(r, 'customer')) customers.add(text(r, 'customer'));
      rows.push({ vendor: vendor || carried, code, description: own, size, material, colour, unit: unitOf(unit), quantity, remark: remark || undefined, imageKey: image?.key, required, category });
    }
  }
  const list = (set: Set<string>) => [...set].slice(0, 8).join(', ');
  if (ignored.size) warnings.push({ text: 'These columns are not imported: {columns}', params: { columns: list(ignored) } });
  if (badDates.size) warnings.push({ text: 'These delivery dates could not be read, enter them below: {dates}', params: { dates: list(badDates) } });
  for (const [set, name] of [[pis, 'PI number'], [orders, 'Order reference'], [customers, 'Customer name']] as const)
    if (set.size > 1) warnings.push({ text: `The file has more than one ${name}: {values}. Import one PI at a time.`, params: { values: list(set) } });
  if (rows.length > 200) warnings.push({ text: 'The file has {n} rows. One import takes at most 200; split the file.', params: { n: rows.length } });
  const only = (set: Set<string>) => set.size === 1 ? [...set][0] : '';
  return { rows, customer: only(customers) || (customers.size ? '' : customer), pi: only(pis), order: only(orders), warnings };
}
