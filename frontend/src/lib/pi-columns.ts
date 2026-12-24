/**
 * Reads the tables of a PI sheet without knowing its layout. Nothing here relies on a fixed column name, column
 * position or header row: the header row of each table is found from the shape of the data, every column is
 * matched to an application field (from what people confirmed before, then the heading in many languages, then
 * the cells themselves), and every column that is not a product field is kept as source data. Pure functions.
 */
import { dateOf, quantityOf, reader, squash, total, unitOf, type ExcelSheet } from './pi-excel';

export type ImportField = 'vendor' | 'code' | 'description' | 'size' | 'material' | 'colour' | 'unit' | 'quantity' | 'required' | 'category' | 'remark' | 'picture' | 'pi' | 'order' | 'customer' | 'none';
/** Texts shown in the mapping dropdown (i18n keys). */
export const fieldLabels: Record<ImportField, string> = {
  vendor: 'Vendor', code: 'Product code / model', description: 'Description', size: 'Size / dimensions', material: 'Material / specifications', colour: 'Colour', unit: 'Unit', quantity: 'Quantity',
  required: 'Required delivery date', category: 'Category', remark: 'Remark', picture: 'Photo', pi: 'PI number', order: 'Order reference', customer: 'Customer', none: 'Not a product field (keep as source data)',
};
export const fieldList = Object.keys(fieldLabels) as ImportField[];

/** What earlier imports taught the app (GET /workspace/import-memory). */
export interface ImportMemory { columns: Record<string, { field: string; count: number }>; aliases: Record<string, Record<string, string>>; imports: number }
export const emptyMemory: ImportMemory = { columns: {}, aliases: {}, imports: 0 };

export type Basis = 'learned' | 'heading' | 'content' | 'ai' | 'manual' | 'none';
export interface ColumnInfo { index: number; heading: string; samples: string[]; field: ImportField; confidence: number; basis: Basis }
export interface DetectedTable {
  id: number; sheet: number; sheetName: string; headerRow: number; bodyStart: number; bodyEnd: number;
  /** The data rows (0-based sheet rows); section titles, repeated headers and totals are not in it. */
  dataRows: number[]; columns: ColumnInfo[]; score: number;
}

export const normHeader = (heading: string) => heading.toLowerCase().replace(/\s+/g, ' ').replace(/[^a-z0-9 \u3400-\u9fff\u0900-\u097f\u00c0-\u024f]/g, '').trim().slice(0, 80);
export const columnLetter = (index: number) => { let n = index + 1, out = ''; while (n > 0) { out = String.fromCharCode(65 + (n - 1) % 26) + out; n = Math.floor((n - 1) / 26); } return out; };

/** Heading words in several languages. The first match wins, so narrower headings come before wider ones. */
const hints: [ImportField, RegExp][] = [
  ['picture', /picture|photo|image|\bpic\b|图片|照片|चित्र|तस्वीर|imagen|foto|bild/i],
  ['pi', /^(final\s*)?(pi|proforma(\s*invoice)?)\s*(no\.?|number|#)?$/i],
  ['order', /^(order|po|purchase\s*order)\s*(ref(erence)?\.?|no\.?|number|#)?$|订单|ऑर्डर/i],
  ['customer', /^(customer|client|buyer|consignee)(\s*name)?$|客户|买方|ग्राहक|cliente|kunde/i],
  ['required', /(delivery|required|dispatch|ship(ment)?|etd|eta)\s*(by\s*)?date|^required\s*delivery|^delivery$|交货|交期|货期|डिलीवरी|fecha\s*de\s*entrega|liefertermin/i],
  ['category', /categor|^(product\s*)?type$|分类|类别|श्रेणी|categoría/i],
  ['description', /description|particulars|品名|名称|描述|विवरण|descripci|beschreibung|désignation|designation/i],
  ['size', /\bsize\b|尺寸|dimension|l\s*[*x×]\s*w\s*[*x×]\s*h|आकार|medidas|abmessung/i],
  ['material', /material|材质|材料|specification|^specs?$|规格|सामग्री|especificaci|werkstoff|matériau/i],
  ['colour', /colou?r|颜色|रंग|farbe|couleur/i],
  ['unit', /^(unit|uom)\b|单位|इकाई|unidad|einheit|unité/i],
  ['quantity', /\bqty\b|quantity|数量|मात्रा|cantidad|menge|quantité|^nos\.?$/i],
  ['remark', /remark|备注|说明|^notes?$|comment|टिप्पणी|observ|bemerkung/i],
  ['code', /^(product|item|model|article)\s*(name|code|no\.?|number|#)?$|^(sku|code|name|product|item)$|型号|货号|编码|मॉडल|modelo|artikel/i],
  ['vendor', /^(vendor|supplier|factory|manufacturer|brand|maker)(\s*name)?$|供应商|厂家|工厂|品牌|आपूर्तिकर्ता|proveedor|lieferant|fournisseur/i],
];
/** Columns that are about money, weight or packing are never product fields, and the serial number is not either. */
const notProduct = /price|amount|\brate\b|\bcost\b|\bvalue\b|单价|金额|总价|价格|कीमत|precio|preis|\bfob\b|\bcif\b|usd|rmb|weight|\bgw\b|\bnw\b|\bcbm\b|volume|carton|packing|净重|毛重|体积|装箱|hs\s*code|^((s|sr|sl)\.?\s*no\.?|no\.?|#|序号|क्र\.?\s*सं\.?)$/i;

/** A date that belongs to another event (loading, order, payment...) is not the delivery date, whatever the cells look like. */
const otherDate = /(load(ed|ing)?|receiv(ed|ing)?|order(ed)?|invoice|\bpi\b|issu(e|ed)|creat(e|ed)|payment|paid|arriv(al|ed)|book(ing|ed)?|pack(ing|ed)?|inspect(ion)?|sample|production|start(ed)?|sign(ed)?|装柜|装货|下单|收货|付款|开工|开始)\s*(date|day|日期|时间)|装柜日期|下单日期|付款日期|装柜时间/i;
const numberish = (t: string) => /^-?[\d,]+(\.\d+)?%?$/.test(t);
const labelLike = (t: string) => Boolean(t) && !numberish(t) && t.length <= 60 && !dateOf(t);
const keywordHit = (heading: string) => Boolean(heading) && !notProduct.test(heading) && hints.some(([, re]) => re.test(heading));

/** Data row / section title / repeated header, told apart from the cells of the row. */
function rowKind(cells: string[], header: Set<string>) {
  const filled = cells.filter(Boolean);
  if (!filled.length) return 'blank' as const;
  if (filled.some(c => total.test(c))) return 'total' as const;
  const labels = filled.filter(labelLike);
  if (filled.length >= 3 && labels.length >= filled.length * 0.7) {
    const same = labels.filter(l => header.has(l.toLowerCase())).length;
    return same >= labels.length * 0.5 ? 'repeat' as const : 'header' as const;
  }
  return filled.length === 1 ? 'title' as const : 'data' as const;
}

/** Every table of one sheet. Needs no keyword: a header is a row of labels followed by rows of values. */
export function detectTables(sheet: ExcelSheet, sheetIndex = 0, firstId = 0, forcedHeader?: number): DetectedTable[] {
  const read = reader(sheet), width = Math.max(0, ...sheet.cells.map(r => r?.length || 0)), hidden = new Set(sheet.hiddenRows || []);
  const rowCells = (r: number) => Array.from({ length: width }, (_, c) => read.at(r, c));
  const tables: DetectedTable[] = [];
  const limit = Math.min(sheet.cells.length, 3000);
  for (let r = 0; r < limit; r++) {
    if (forcedHeader !== undefined && r !== forcedHeader) continue;
    const top = rowCells(r), filled = top.filter(Boolean), labels = top.filter(labelLike);
    if (forcedHeader === undefined && (labels.length < 3 || labels.length < filled.length * 0.85)) continue; // a header is (almost) all words: a line with several numbers in it is data
    let bodyStart = Math.max(r, ...top.map((_, c) => read.mergeEnd(r, c))) + 1;
    let heading = top.slice();
    // a second header line ("Size" over "L / W / H") with no numbers in it
    const sub = bodyStart < sheet.cells.length ? rowCells(bodyStart) : [], subFilled = sub.filter(Boolean);
    if (subFilled.length >= 2 && subFilled.every(labelLike) && bodyStart + 1 < sheet.cells.length && rowCells(bodyStart + 1).some(numberish)) { heading = heading.map((h, c) => [h, sub[c]].filter(Boolean).join(' ')); bodyStart++; }
    const headerSet = new Set(heading.filter(Boolean).map(h => h.toLowerCase()));
    const dataRows: number[] = []; let blank = 0, end = bodyStart - 1;
    for (let rr = bodyStart; rr < limit; rr++) {
      const cells = rowCells(rr), kind = rowKind(cells, headerSet);
      if (hidden.has(rr)) { end = rr; continue; }
      if (kind === 'blank') { if (++blank >= 2) break; continue; }
      blank = 0;
      if (kind === 'total') break;
      // a line of recognisable headings followed by a line with numbers starts the next table; any other text-only line is a product line ("TBD" in the quantity cell)
      if (kind === 'header' && !cells.some(numberish) && cells.filter(keywordHit).length >= 2 && rowCells(Math.min(rr + 1, limit - 1)).some(numberish)) break;
      end = rr;
      if (kind === 'data' || kind === 'header') dataRows.push(rr);
      else if (kind === 'repeat') end = rr;
    }
    // a header-looking line needs real rows below it: several cells, some of them numbers
    const sample = dataRows.slice(0, 6).map(rr => rowCells(rr)), headWidth = heading.filter(Boolean).length; // product rows are often sparse (merged vendor, empty photo or code cells)
    if (!dataRows.length || (forcedHeader === undefined && (sample.every(c => !c.some(numberish)) || sample.reduce((n, c) => n + c.filter(Boolean).length, 0) / sample.length < Math.max(2, headWidth * 0.3)))) continue;
    const columns: ColumnInfo[] = [];
    for (let c = 0; c < width; c++) {
      const values = dataRows.map(rr => read.at(rr, c)).filter(Boolean);
      if (!heading[c] && !values.length && !sheet.images.some(i => i.col === c && dataRows.includes(i.row))) continue;
      columns.push({ index: c, heading: heading[c] || '', samples: values.slice(0, 5), field: 'none', confidence: 0, basis: 'none' });
    }
    const hits = columns.filter(c => keywordHit(c.heading)).length;
    tables.push({ id: firstId + tables.length, sheet: sheetIndex, sheetName: sheet.name, headerRow: r, bodyStart, bodyEnd: end, dataRows, columns, score: labels.length + 2 * hits + Math.log2(1 + dataRows.length) });
    r = end; // the next table starts below this one
  }
  return tables;
}

/* ---- column classification ---- */
const unitWord = /^(pcs?|pieces?|sets?|pairs?|nos\.?|units?|个|套|件|只|张|台|对)\.?$/i;
const dimension = /\d+(\.\d+)?\s*(mm|cm|m)?\s*[x*×]\s*\d+(\.\d+)?/i;
const share = (values: string[], test: (v: string) => boolean) => values.length ? values.filter(test).length / values.length : 0;

/** Guesses a column's field from its cells alone (confidence stays low). */
function fromContent(values: string[], pictureColumn: boolean, merged: boolean): { field: ImportField; confidence: number } | undefined {
  if (pictureColumn) return { field: 'picture', confidence: 0.8 };
  if (values.length < 2) return undefined;
  const nums = values.map(v => v.replace(/,/g, '')).filter(v => /^\d+(\.0+)?$/.test(v)).map(Number);
  if (share(values, v => dateOf(v) !== '' && !/^\d{1,5}$/.test(v)) >= 0.7) return { field: 'required', confidence: 0.6 };
  if (share(values, v => dimension.test(v)) >= 0.6) return { field: 'size', confidence: 0.6 };
  if (share(values, v => unitWord.test(v)) >= 0.7) return { field: 'unit', confidence: 0.6 };
  if (nums.length >= values.length * 0.8) {
    if (nums.every((n, i) => n === nums[0] + i)) return { field: 'none', confidence: 0.6 }; // 1, 2, 3 ... is the serial number
    if (nums.every(n => n >= 1 && n <= 100000)) return { field: 'quantity', confidence: 0.45 };
    return { field: 'none', confidence: 0.4 };
  }
  const texts = values.filter(v => !numberish(v)), distinct = new Set(texts.map(v => v.toLowerCase())).size;
  if (texts.length < values.length * 0.7) return undefined;
  const avg = texts.reduce((n, v) => n + v.length, 0) / texts.length;
  if (distinct > 1 && (merged || distinct <= texts.length * 0.5)) return { field: 'vendor', confidence: 0.35 }; // the same words on every row are a note, not a vendor
  if (avg >= 18) return { field: 'description', confidence: 0.4 };
  if (/\d/.test(texts.join('')) && distinct >= texts.length * 0.7) return { field: 'code', confidence: 0.4 };
  return undefined;
}

/** Sets the field of every column of a table: learned mapping, then heading, then cells. One column per field. */
export function classify(table: DetectedTable, sheet: ExcelSheet, memory: ImportMemory = emptyMemory): DetectedTable {
  const read = reader(sheet), rows = new Set(table.dataRows);
  const options = table.columns.map(col => {
    const list: { field: ImportField; confidence: number; basis: Basis }[] = [], nh = normHeader(col.heading), learned = nh ? memory.columns[nh] : undefined;
    if (learned && (learned.field === 'none' || fieldList.includes(learned.field as ImportField))) list.push({ field: learned.field as ImportField, confidence: learned.count > 1 ? 0.97 : 0.93, basis: 'learned' });
    if (col.heading && (notProduct.test(col.heading) || (otherDate.test(col.heading) && !/(deliver|required|交货|交期)/i.test(col.heading)))) list.push({ field: 'none', confidence: 0.9, basis: 'heading' });
    else { const hit = hints.find(([, re]) => re.test(col.heading)); if (hit) list.push({ field: hit[0], confidence: 0.85, basis: 'heading' }); }
    const values = table.dataRows.map(r => read.at(r, col.index)).filter(Boolean), pictured = sheet.images.some(i => i.col === col.index && rows.has(i.row));
    const merged = sheet.merges.some(m => col.index >= m[1] && col.index <= m[3] && m[2] > m[0] && table.dataRows.includes(m[0]));
    const guess = list.some(o => o.basis === 'heading') ? undefined : fromContent(values, pictured, merged); // a heading that names the field is not second-guessed from the cells
    if (guess) list.push({ ...guess, basis: 'content' });
    return list.sort((a, b) => b.confidence - a.confidence);
  });
  // one column per field: every (column, field) choice competes on confidence, so a column's weak fallback guess never takes a field from a column that fits it better
  const taken = new Set<ImportField>(), chosen: ({ field: ImportField; confidence: number; basis: Basis } | undefined)[] = table.columns.map(() => undefined);
  const bids = options.flatMap((list, i) => list.map(o => ({ i, o }))).sort((a, b) => b.o.confidence - a.o.confidence || a.i - b.i);
  for (const { i, o } of bids) {
    if (chosen[i] || (o.field !== 'none' && taken.has(o.field))) continue;
    chosen[i] = o; if (o.field !== 'none') taken.add(o.field);
  }
  return { ...table, columns: table.columns.map((col, i) => ({ ...col, field: chosen[i]?.field ?? 'none', confidence: chosen[i]?.confidence ?? 0, basis: chosen[i]?.basis ?? 'none' })) };
}

/** Adds the AI's column suggestions where the app itself was not sure. A person's choice and a learned mapping are never replaced. */
export function applySuggestions(table: DetectedTable, suggestions: { index: number; field: string; confidence: string }[]): DetectedTable {
  const taken = new Set(table.columns.filter(c => c.field !== 'none' && c.confidence >= 0.8).map(c => c.field));
  const columns = table.columns.map(col => {
    const s = suggestions.find(x => x.index === col.index);
    if (!s || col.basis === 'manual' || col.basis === 'learned' || col.confidence >= 0.8 || !fieldList.includes(s.field as ImportField) || s.field === 'none' || taken.has(s.field as ImportField)) return col;
    taken.add(s.field as ImportField);
    return { ...col, field: s.field as ImportField, confidence: s.confidence === 'High' ? 0.8 : s.confidence === 'Medium' ? 0.65 : 0.45, basis: 'ai' as const };
  });
  // a column the AI took the field from loses it
  return { ...table, columns: columns.map(c => c.basis !== 'ai' && c.field !== 'none' && columns.some(o => o !== c && o.basis === 'ai' && o.field === c.field) ? { ...c, field: 'none' as const, confidence: 0, basis: 'none' as const } : c) };
}

/** What is still missing for rows to be read at all. */
export function missingColumns(table: DetectedTable): string[] {
  const has = (f: ImportField) => table.columns.some(c => c.field === f);
  return [...(has('description') || has('code') ? [] : ['a product name (Description or Product code)']), ...(has('quantity') ? [] : ['Quantity'])];
}

/* ---- rows ---- */
export type Flag = { level: 'missing' | 'uncertain'; reason: string; params?: Record<string, string | number> };
export interface SourceRow {
  values: Partial<Record<ImportField, string>>;
  /** Source cells that no application field took, as heading -> text. Kept with the product. */
  extra: Record<string, string>;
  table: number; sheet: number; sheetName: string; row: number;
  imageKey?: string; flags: Partial<Record<ImportField, Flag>>;
}

/** The product rows of a table under the table's current mapping. */
export function extractRows(sheet: ExcelSheet, table: DetectedTable): SourceRow[] {
  const read = reader(sheet), by = (f: ImportField) => table.columns.find(c => c.field === f)?.index;
  const col = Object.fromEntries((['vendor', 'code', 'description', 'size', 'material', 'colour', 'unit', 'quantity', 'required', 'category', 'remark', 'picture'] as const).map(f => [f, by(f)])) as Record<string, number | undefined>;
  const text = (r: number, f: string) => col[f] === undefined ? '' : read.at(r, col[f]!);
  const pictureCols = col.picture !== undefined ? [col.picture] : [col.description, col.code].filter((c): c is number => c !== undefined);
  const rows: SourceRow[] = []; let carried = '';
  for (const r of table.dataRows) {
    const code = text(r, 'code'), description = text(r, 'description');
    if (!code && !description) continue; // a title or an empty line, not a product
    const values: SourceRow['values'] = {}, flags: SourceRow['flags'] = {}, extra: SourceRow['extra'] = {};
    for (const f of ['code', 'description', 'size', 'material', 'colour', 'category', 'remark'] as const) values[f] = text(r, f);
    // the other cells of the row: anything not mapped is kept, nothing is dropped
    for (const c of table.columns) if (c.field === 'none') { const v = read.at(r, c.index); if (v) extra[c.heading || `Column ${columnLetter(c.index)}`] = v; }
    // vendor: an empty cell below a vendor is not assumed to belong to it, it is flagged
    const vendor = text(r, 'vendor');
    if (col.vendor !== undefined) {
      if (vendor) { carried = vendor; values.vendor = vendor; }
      else if (carried) { values.vendor = carried; flags.vendor = { level: 'uncertain', reason: 'Vendor cell is empty; the vendor of the row above is shown' }; }
      else flags.vendor = { level: 'missing', reason: 'No vendor in the file' };
    } else flags.vendor = { level: 'missing', reason: 'No vendor column in the file' };
    // quantity
    const qtyText = text(r, 'quantity'), quantity = quantityOf(qtyText);
    if (col.quantity === undefined) flags.quantity = { level: 'missing', reason: 'No quantity column in the file' };
    else if (!qtyText) flags.quantity = { level: 'missing', reason: 'Quantity is empty in the file' };
    else if (!quantity) flags.quantity = { level: 'missing', reason: 'Quantity could not be read: “{text}”', params: { text: qtyText.slice(0, 40) } };
    else if (!/^\d[\d,]*(\.0+)?$/.test(qtyText)) flags.quantity = { level: 'uncertain', reason: 'Quantity read as {n} from “{text}”', params: { n: quantity, text: qtyText.slice(0, 40) } };
    values.quantity = quantity ? String(quantity) : '';
    // unit
    const unitText = text(r, 'unit');
    if (unitText) values.unit = unitOf(unitText); else flags.unit = { level: 'missing', reason: col.unit === undefined ? 'No unit column in the file' : 'Unit is empty in the file' };
    // delivery date
    const dateText = text(r, 'required'), required = dateOf(dateText);
    if (dateText && !required) flags.required = { level: 'missing', reason: 'Date could not be read: “{text}”', params: { text: dateText.slice(0, 40) } };
    else if (required) {
      values.required = required;
      if (required < new Date().toISOString().slice(0, 10)) flags.required = { level: 'uncertain', reason: '“{text}” is a date in the past; check it is the delivery date', params: { text: dateText.slice(0, 40) } };
      const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/.exec(dateText);
      if (m && Number(m[1]) <= 12 && Number(m[2]) <= 12 && m[1] !== m[2]) flags.required = { level: 'uncertain', reason: '“{text}” could be day/month or month/day; read as day first', params: { text: dateText } };
    } else flags.required = { level: 'missing', reason: col.required === undefined ? 'No delivery date column in the file' : 'Date is empty in the file' };
    const [from, to] = col.picture !== undefined ? read.span(r, col.picture) : [r, r];
    const image = sheet.images.filter(i => i.row >= from && i.row <= to && pictureCols.includes(i.col)).sort((a, b) => b.area - a.area)[0];
    rows.push({ values, extra, table: table.id, sheet: table.sheet, sheetName: table.sheetName, row: r, imageKey: image?.key, flags });
  }
  return rows;
}

/** PI / order / customer: from their own columns, else from "PI No: 123" style lines anywhere in the first rows of the sheet. */
export function documentFields(sheet: ExcelSheet, table?: DetectedTable) {
  const read = reader(sheet), found: Record<'pi' | 'order' | 'customer', Set<string>> = { pi: new Set(), order: new Set(), customer: new Set() };
  if (table) for (const f of ['pi', 'order', 'customer'] as const) { const c = table.columns.find(x => x.field === f); if (c) for (const r of table.dataRows) { const v = read.at(r, c.index); if (v) found[f].add(v); } }
  // "PI No: X", "Order: Y" and "Buyer: Z" may share one cell, so each label is searched anywhere in the text; a label alone in a cell takes the cell to its right
  const words: [keyof typeof found, string][] = [['pi', '(?:final\\s*)?(?:pi|proforma\\s*invoice)'], ['order', '(?:order|po|purchase\\s*order|订单号?)'], ['customer', '(?:customer|buyer|client|consignee|客户|买方)(?:\\s*name)?']];
  const next = '(?=\\s(?:order|po|date|pi|customer|buyer|client)\\b\\s*(?:no\\.?|number|#)?\\s*[:：#]|$)', tail = '(?:\\s*(?:no\\.?|number|#|ref(?:erence)?\\.?))?';
  const stop = table ? table.headerRow : 40;
  for (let r = 0; r < Math.min(stop, 60, sheet.cells.length); r++) for (let c = 0; c < (sheet.cells[r]?.length || 0); c++) {
    const t = read.at(r, c);
    for (const [f, w] of words) {
      const inline = new RegExp(`(?:^|\\s)${w}${tail}\\s*[:：#]\\s*(.+?)${next}`, 'i').exec(t), bare = f === 'pi' ? new RegExp(`(?:^|\\s)${w}\\s*(?:no\\.?|number|#)\\s*([A-Za-z0-9][\\w\\-/]*)`, 'i').exec(t) : null;
      if (inline?.[1]) found[f].add(inline[1].trim());
      else if (bare?.[1]) found[f].add(bare[1]);
      else if (new RegExp(`^${w}${tail}\\s*[:：]?$`, 'i').test(t)) for (let k = c + 1; k < Math.min((sheet.cells[r]?.length || 0), c + 6); k++) { const v = read.at(r, k); if (v) { found[f].add(v); break; } }
    }
  }
  const one = (set: Set<string>) => set.size === 1 ? [...set][0] : '';
  return { pi: one(found.pi), order: one(found.order), customer: one(found.customer), several: (Object.entries(found) as [string, Set<string>][]).filter(([, s]) => s.size > 1).map(([k, s]) => ({ field: k, values: [...s].slice(0, 6) })) };
}

/** The mapping to remember: every heading with the field it was given (a person has looked at it). */
export function mappingToLearn(tables: DetectedTable[]) {
  const out: Record<string, string> = {};
  for (const t of tables) for (const c of t.columns) if (c.heading) out[c.heading.slice(0, 80)] = c.field;
  return out;
}

/** Same identity as the server: a line is the same line when PI, vendor, name, size and specifications agree. */
export const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9\u3400-\u9fff\u0900-\u097f]+/g, '');
export const lineKey = (r: { pi: string; vendor: string; name: string; dimensions: string; specs: string }) => [r.pi, r.vendor, r.name, r.dimensions, r.specs].map(norm).join('|');

/** A value corrected before ("acme ltd" -> "ACME") is offered again, but only as a suggestion. */
export const alias = (memory: ImportMemory, field: string, value: string) => value ? memory.aliases[field]?.[norm(value)] : undefined;

export { squash };
