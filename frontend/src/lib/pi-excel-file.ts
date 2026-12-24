import { strFromU8, unzipSync } from 'fflate';
import { jpeg, type PiResult } from '@/lib/pi-parser';
import { parseExcelSheets, type ExcelImage, type ExcelSheet } from '@/lib/pi-excel';
import { readCsv } from '@/lib/loading-list-file';
import { isXls, readXls } from '@/lib/xls-reader';

type Zip = Record<string, Uint8Array>;
/** Names of every file in the zip. Pictures are not unpacked up front: a 150 MB workbook would fill the browser's memory. */
let present = new Set<string>();
const isMedia = (name: string) => /^xl\/(media|embeddings)\//i.test(name);
const parse = (zip: Zip, path: string) => zip[path] ? new DOMParser().parseFromString(strFromU8(zip[path]), 'application/xml') : undefined;
const kids = (el: Element | Document | undefined | null) => el ? [...(el as Element).children] : [];
const named = (el: Element | Document | undefined, name: string) => [...(el?.getElementsByTagName('*') || [])].filter(e => e.localName === name);
const attr = (el: Element, name: string) => el.getAttribute(name) ?? [...el.attributes].find(a => a.localName === name)?.value ?? '';
const columnIndex = (ref: string) => [...ref.replace(/[^A-Z]/gi, '').toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const rowIndex = (ref: string) => Number(ref.replace(/\D/g, '')) - 1;
/** A path inside the zip: absolute ("/xl/media/a.png") or relative to the folder of the file that mentions it. */
const resolve = (from: string, target: string) => {
  const parts = target.startsWith('/') ? target.slice(1).split('/') : [...from.split('/').slice(0, -1), ...target.split('/')], out: string[] = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  return out.join('/');
};
const relsOf = (zip: Zip, file: string) => {
  const folder = file.split('/').slice(0, -1).join('/'), doc = parse(zip, `${folder ? folder + '/' : ''}_rels/${file.split('/').pop()}.rels`);
  return new Map(named(doc, 'Relationship').map(r => [attr(r, 'Id'), resolve(file, attr(r, 'Target'))]));
};
/** Text of a shared string or inline string: rich text runs are joined, phonetic guides (Japanese/Chinese reading aids) are left out. */
const richText = (si: Element) => kids(si).flatMap(k => k.localName === 't' ? [k.textContent || ''] : k.localName === 'r' ? kids(k).filter(t => t.localName === 't').map(t => t.textContent || '') : []).join('');
/** Numbers are shown the way Excel shows them: 9.0000000001 from a formula is 9. */
const plain = (v: string) => { const n = Number(v); return v.trim() !== '' && Number.isFinite(n) && !Number.isInteger(n) ? String(Number(n.toPrecision(12))) : v.trim() !== '' && Number.isFinite(n) && /^-?\d+\.0+$/.test(v) ? String(n) : v; };
const mime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

interface Placed { media: string; col: number; row: number; area: number }
/** Pictures floating over the sheet (the normal way Excel and WPS store them), placed by the row and column under their middle. */
function floating(zip: Zip, sheetFile: string, sheet: Document, heights: (r: number) => number, widths: (c: number) => number): Placed[] {
  const drawingRef = named(sheet, 'drawing')[0], rel = drawingRef ? relsOf(zip, sheetFile).get(attr(drawingRef, 'id')) : undefined, drawing = rel ? parse(zip, rel) : undefined;
  if (!rel || !drawing) return [];
  const media = relsOf(zip, rel), out: Placed[] = [];
  const point = (el: Element | undefined) => { const n = (name: string) => Number(kids(el).find(k => k.localName === name)?.textContent || 0); return { col: n('col'), row: n('row'), dx: n('colOff') / 9525, dy: n('rowOff') / 12700 }; };
  const along = (size: (i: number) => number, index: number, offset: number) => { let at = offset; for (let i = 0; i < index; i++) at += size(i); return at; };
  const find = (size: (i: number) => number, position: number) => { let i = 0; for (let at = 0; i < 100000; i++) { at += size(i); if (position < at) return i; } return i; };
  for (const anchor of kids(drawing.documentElement)) {
    if (!['twoCellAnchor', 'oneCellAnchor'].includes(anchor.localName)) continue;
    const blip = named(anchor, 'blip')[0], path = blip ? media.get(attr(blip, 'embed')) : undefined, from = point(kids(anchor).find(k => k.localName === 'from'));
    if (!path || !present.has(path)) continue;
    let x0 = along(widths, from.col, from.dx), y0 = along(heights, from.row, from.dy), x1: number, y1: number;
    if (anchor.localName === 'twoCellAnchor') { const to = point(kids(anchor).find(k => k.localName === 'to')); x1 = along(widths, to.col, to.dx); y1 = along(heights, to.row, to.dy); }
    else { const ext = named(anchor, 'ext')[0]; x1 = x0 + Number(ext ? attr(ext, 'cx') : 0) / 9525; y1 = y0 + Number(ext ? attr(ext, 'cy') : 0) / 12700; }
    out.push({ media: path, col: find(widths, (x0 + x1) / 2), row: find(heights, (y0 + y1) / 2), area: Math.max(0, x1 - x0) * Math.max(0, y1 - y0) });
  }
  return out;
}
/** WPS "picture in cell": the cell holds =DISPIMG("ID_…",1) and the picture is listed in xl/cellimages.xml. */
function cellPictures(zip: Zip) {
  const doc = parse(zip, 'xl/cellimages.xml'), media = relsOf(zip, 'xl/cellimages.xml'), byId = new Map<string, string>();
  for (const pic of named(doc, 'pic')) { const id = attr(named(pic, 'cNvPr')[0] || pic, 'name'), blip = named(pic, 'blip')[0], path = blip ? media.get(attr(blip, 'embed')) : undefined; if (id && path) byId.set(id, path); }
  return byId;
}

/** Every visible sheet of an .xlsx as plain data; picture bytes are returned by media path. */
function readWorkbook(zip: Zip) {
  const workbook = parse(zip, 'xl/workbook.xml');
  if (!workbook) throw new Error('This file is not a valid Excel (.xlsx) file.');
  const rels = relsOf(zip, 'xl/workbook.xml'), inWorkbook = named(workbook, 'sheet'), cellImages = cellPictures(zip);
  const shared = named(parse(zip, 'xl/sharedStrings.xml'), 'si').map(richText);
  const sheets: (ExcelSheet & { files: Map<string, string> })[] = [], files = new Map<string, string>();
  for (const entry of inWorkbook) {
    const file = rels.get(attr(entry, 'id')), doc = file ? parse(zip, file) : undefined;
    if (!file || !doc || (attr(entry, 'state') && attr(entry, 'state') !== 'visible')) continue;
    const cells: string[][] = [], hiddenRows: number[] = [], rowHeight = new Map<number, number>(), pending: { row: number; col: number; id: string }[] = [];
    const defaultHeight = Number(attr(named(doc, 'sheetFormatPr')[0] || doc.documentElement, 'defaultRowHeight')) || 15;
    const colWidth = new Map<number, number>(), defaultWidth = Number(attr(named(doc, 'sheetFormatPr')[0] || doc.documentElement, 'defaultColWidth')) || 8.43;
    for (const col of named(doc, 'col')) for (let c = Number(attr(col, 'min')) - 1; c < Math.min(Number(attr(col, 'max')), 2000); c++) colWidth.set(c, attr(col, 'hidden') === '1' || attr(col, 'hidden') === 'true' ? 0 : Number(attr(col, 'width')) || defaultWidth);
    let nextRow = 0;
    for (const row of named(doc, 'row')) {
      const r = attr(row, 'r') ? rowIndex(attr(row, 'r')) : nextRow; nextRow = r + 1;
      if (attr(row, 'hidden') === '1' || attr(row, 'hidden') === 'true') { hiddenRows.push(r); rowHeight.set(r, 0); } else if (attr(row, 'ht')) rowHeight.set(r, Number(attr(row, 'ht')));
      let nextCol = 0;
      for (const c of kids(row).filter(k => k.localName === 'c')) {
        const col = attr(c, 'r') ? columnIndex(attr(c, 'r')) : nextCol; nextCol = col + 1;
        const type = attr(c, 't'), v = kids(c).find(k => k.localName === 'v')?.textContent ?? '', formula = kids(c).find(k => k.localName === 'f')?.textContent || '';
        const picture = /DISPIMG\(\s*"([^"]+)"/i.exec(formula) || /DISPIMG\(\s*"([^"]+)"/i.exec(v);
        let value = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? richText(kids(c).find(k => k.localName === 'is') || c) : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : type === 'e' ? '' : type === 'str' ? v : plain(v);
        if (picture) { value = ''; pending.push({ row: r, col, id: picture[1] }); }
        (cells[r] ||= [])[col] = value;
      }
    }
    for (let r = 0; r < cells.length; r++) cells[r] = Array.from(cells[r] || [], v => v ?? '');
    const merges = named(doc, 'mergeCell').flatMap(m => { const [a, b = a] = attr(m, 'ref').split(':'); return a ? [[rowIndex(a), columnIndex(a), rowIndex(b), columnIndex(b)] as [number, number, number, number]] : []; });
    const heights = (r: number) => rowHeight.get(r) ?? defaultHeight, widths = (c: number) => { const w = colWidth.get(c) ?? defaultWidth; return w === 0 ? 0 : w * 7 + 5; };
    const images: ExcelImage[] = [];
    for (const p of floating(zip, file, doc, heights, widths)) { files.set(p.media, p.media); images.push({ key: p.media, row: p.row, col: p.col, area: p.area }); }
    for (const p of pending) { const media = cellImages.get(p.id); if (media && present.has(media)) { files.set(media, media); images.push({ key: media, row: p.row, col: p.col, area: 1e9 }); } }
    sheets.push({ name: attr(entry, 'name'), cells, merges, hiddenRows, images, files });
  }
  return { sheets, media: files };
}

/** A picture from the zip as a compact JPEG data URL, '' when the format cannot be drawn by the browser (EMF/WMF). Only this one picture is unpacked. */
async function toPhoto(data: Uint8Array, path: string) {
  const type = mime[path.split('.').pop()!.toLowerCase()];
  if (!type) return '';
  try {
    const bytes = unzipSync(data, { filter: f => f.name === path })[path];
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type })), url = jpeg(bitmap, bitmap.width, bitmap.height, 1_400_000); bitmap.close(); return url;
  } catch { return ''; }
}

/** An Excel (.xlsx) or CSV PI: the product rows and, for Excel, the photo that sits in each row. */
export async function readPiSheet(file: File): Promise<{ result: PiResult; pictures: string[] }> {
  let sheets: ExcelSheet[], data = new Uint8Array();
  if (/\.(csv|tsv|txt)$/i.test(file.name)) sheets = [{ name: file.name, cells: readCsv(await file.text()), merges: [], images: [] }];
  else {
    data = new Uint8Array(await file.arrayBuffer()); present = new Set();
    let zip: Zip;
    try { zip = unzipSync(data, { filter: f => { present.add(f.name); return !isMedia(f.name); } }); } catch { throw new Error('This file is not a valid Excel (.xlsx) file.'); }
    sheets = readWorkbook(zip).sheets;
  }
  const { rows, ...found } = parseExcelSheets(sheets), cache = new Map<string, string>(), pictures: string[] = [];
  for (const r of rows) { // one picture at a time, so a workbook with hundreds of large photos stays within memory
    if (r.imageKey && !cache.has(r.imageKey)) cache.set(r.imageKey, await toPhoto(data, r.imageKey));
    pictures.push(r.imageKey ? cache.get(r.imageKey) || '' : '');
  }
  return { result: { ...found, rows: rows.map(({ imageKey, ...row }) => row), pages: sheets.length }, pictures };
}

/**
 * Opens an Excel or CSV file as plain sheets (cells, merged ranges, picture positions) without deciding what any column means.
 * `photo` unpacks one picture on demand, so a workbook with hundreds of large photos stays within memory.
 */
export async function openPiWorkbook(file: File): Promise<{ sheets: ExcelSheet[]; photo: (key: string) => Promise<string> }> {
  if (/\.(csv|tsv|txt)$/i.test(file.name)) return { sheets: [{ name: file.name, cells: readCsv(await file.text()), merges: [], images: [] }], photo: async () => '' };
  const data = new Uint8Array(await file.arrayBuffer()); present = new Set();
  if (isXls(data)) return { sheets: readXls(data), photo: async () => '' }; // old .xls: cells and merged ranges (pictures inside .xls files are not read)
  let zip: Zip;
  try { zip = unzipSync(data, { filter: f => { present.add(f.name); return !isMedia(f.name); } }); } catch { throw new Error('This file is not a valid Excel (.xlsx) file.'); }
  const cache = new Map<string, string>();
  return { sheets: readWorkbook(zip).sheets, photo: async key => { if (!cache.has(key)) cache.set(key, await toPhoto(data, key)); return cache.get(key)!; } };
}
