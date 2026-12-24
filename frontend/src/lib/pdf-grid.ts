/**
 * Turns the text of a PDF page into a plain grid of cells without knowing what any column is called or where it is:
 * text is grouped into lines, columns are the vertical white-space channels the lines leave free, and wrapped text of one
 * table row is joined back into that row. The grid is then read like an Excel sheet (pi-columns.ts finds the tables
 * and the meaning of the columns). Pure functions.
 */
import { mergeFragments, type PiPage } from './pi-parser';
import { detectTables } from './pi-columns';
import type { ExcelImage, ExcelSheet } from './pi-excel';

export interface PdfPicture { page: number; box: [number, number, number, number] }
export interface PdfSheet { sheet: ExcelSheet; /** Page (0-based) each sheet row is on. */ rowPage: number[]; /** Where each picture key sits on its page, to cut it out. */ pictures: Map<string, PdfPicture> }

interface Seg { x0: number; x1: number; text: string }
interface Line { page: number; top: number; h: number; segs: Seg[] }
const median = (v: number[]) => { const s = v.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const numberish = (t: string) => /^-?[\d,]+(\.\d+)?%?$/.test(t);

function toLines(pages: PiPage[]): Line[] {
  const lines: Line[] = [];
  pages.forEach((page, pageIndex) => {
    const items = mergeFragments(page.items).filter(i => i.str.trim()).map(i => ({ ...i, yd: page.height - i.y })).sort((a, b) => a.yd - b.yd || a.x - b.x);
    const tol = Math.max(2.5, median(items.map(i => i.h)) * 0.5);
    let group: typeof items = [];
    const flush = () => {
      if (!group.length) return;
      const h = Math.max(...group.map(i => i.h), 6), sorted = group.slice().sort((a, b) => a.x - b.x), segs: Seg[] = [];
      for (const it of sorted) { const last = segs[segs.length - 1]; if (last && it.x - last.x1 < 0.7 * h) { last.text += (it.x - last.x1 > 0.15 * h ? ' ' : '') + it.str.trim(); last.x1 = Math.max(last.x1, it.x + it.w); } else segs.push({ x0: it.x, x1: it.x + it.w, text: it.str.trim() }); }
      lines.push({ page: pageIndex, top: group.reduce((n, i) => n + i.yd, 0) / group.length, h, segs }); group = [];
    };
    for (const it of items) { if (group.length && it.yd - group[0].yd > tol) flush(); group.push(it); }
    flush();
  });
  return lines.slice(0, 3000);
}

/** Column bands: x ranges where text appears on enough lines, separated by free channels. */
function bands(all: Line[]): [number, number][] {
  // titles and notes are one long piece of text across the page and would bridge the channels: columns come from lines with several cells
  const wide = all.filter(l => l.segs.length >= 3), lines = wide.length >= 2 ? wide : all;
  const width = Math.ceil(Math.max(1, ...lines.flatMap(l => l.segs.map(s => s.x1)))) + 2, cover = new Array<number>(width).fill(0);
  for (const l of lines) { const seen = new Set<number>(); for (const s of l.segs) for (let x = Math.max(0, Math.floor(s.x0)); x <= Math.min(width - 1, Math.ceil(s.x1)); x++) seen.add(x); for (const x of seen) cover[x]++; }
  const free = Math.floor(lines.length * 0.08), out: [number, number][] = [];
  let start = -1;
  for (let x = 0; x <= width; x++) {
    const used = x < width && cover[x] > free;
    if (used && start < 0) start = x; else if (!used && start >= 0) { out.push([start, x - 1]); start = -1; }
  }
  // channels narrower than 2 points are gaps between letters, not between columns
  return out.reduce<[number, number][]>((acc, b) => { const last = acc[acc.length - 1]; if (last && b[0] - last[1] < 3) last[1] = b[1]; else acc.push([...b]); return acc; }, []);
}

export function pdfToSheet(pages: PiPage[]): PdfSheet {
  const lines = toLines(pages), cols = bands(lines);
  const bandOf = (x: number) => { let at = 0; cols.forEach((b, i) => { if (x >= b[0] - 1) at = i; }); return at; };
  let cells = lines.map(l => { const row = Array<string>(Math.max(1, cols.length)).fill(''); for (const s of l.segs) { const c = bandOf(s.x0); row[c] = row[c] ? `${row[c]} ${s.text}` : s.text; } return row; });
  const rowPage = lines.map(l => l.page);
  // line -> final row: wrapped text of a table row (no number in it, few cells) is joined to the row above it
  let rowOf = lines.map((_, i) => i);
  const probe: ExcelSheet = { name: 'PDF', cells, merges: [], images: [] }, table = detectTables(probe).sort((a, b) => b.score - a.score)[0];
  if (table) {
    const width = cells[0]?.length || 1, keep: number[] = [], merged = cells.map(r => r.slice());
    rowOf = lines.map((_, i) => i);
    let previous = -1;
    for (let r = 0; r < cells.length; r++) {
      const filled = cells[r].filter(Boolean), sparse = filled.length <= Math.max(1, Math.floor(width * 0.4)) && !filled.some(numberish);
      const inside = r > table.bodyStart - 1 && r <= table.bodyEnd, sameRecord = previous >= 0 && lines[r].page === lines[previous].page && lines[r].top - lines[previous].top < lines[r].h * 2.6;
      if (inside && sparse && previous >= 0 && sameRecord) { cells[r].forEach((v, c) => { if (v) merged[previous][c] = merged[previous][c] ? `${merged[previous][c]} ${v}` : v; }); rowOf[r] = rowOf[previous]; continue; }
      rowOf[r] = keep.length; keep.push(r); if (inside) previous = r; else previous = -1;
    }
    cells = keep.map(r => merged[r]);
  }
  const finalPage = lines.length ? (() => { const out: number[] = []; lines.forEach((l, r) => { if (out[rowOf[r]] === undefined) out[rowOf[r]] = l.page; }); return out; })() : [];
  // pictures: the row under the middle of each picture, and the column band it is in
  const images: ExcelImage[] = [], pictures = new Map<string, PdfPicture>();
  pages.forEach((page, p) => (page.pictures || []).forEach((pic, i) => {
    const centre = page.height - (pic.y + pic.h / 2); let at = -1;
    lines.forEach((l, r) => { if (l.page === p && l.top - l.h <= centre) at = r; });
    if (at < 0 || !page.width) return;
    const key = `pdf:${p}:${i}`;
    pictures.set(key, { page: p, box: [pic.x / page.width, (page.height - pic.y - pic.h) / page.height, pic.w / page.width, pic.h / page.height] });
    images.push({ key, row: rowOf[at], col: bandOf(pic.x + pic.w / 2), area: pic.w * pic.h });
  }));
  return { sheet: { name: 'PDF', cells, merges: [], images }, rowPage: finalPage, pictures };
}
