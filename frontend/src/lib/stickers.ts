import type { jsPDF } from 'jspdf';
import qrcode from 'qrcode-generator';
import type { Product } from '@/services/workspace-api';

/** Product stickers on A4 sheets. Layouts are written as columns × rows. */
export const stickerLayouts = [
  { id: '2x5', cols: 2, rows: 5 },
  { id: '1x10', cols: 1, rows: 10 },
  { id: '2x10', cols: 2, rows: 10 },
  { id: '2x20', cols: 2, rows: 20 },
] as const;
export type LayoutId = (typeof stickerLayouts)[number]['id'];
export const maxStickers = 2000;
const A4 = { w: 210, h: 297 }, margin = 5, gap = 2;

export function stickerSize(id: LayoutId) {
  const { cols, rows } = stickerLayouts.find(l => l.id === id)!;
  return { cols, rows, perPage: cols * rows, w: (A4.w - 2 * margin - gap * (cols - 1)) / cols, h: (A4.h - 2 * margin - gap * (rows - 1)) / rows };
}

export type StickerProduct = Pick<Product, 'id' | 'name' | 'customer' | 'pi' | 'order' | 'vendor' | 'dimensions' | 'quantity' | 'unit'>;
export interface Sticker { product: StickerProduct; piece: number; of: number; box: number; boxes: number }
/** Boxes that one piece arrives in, by product ID. A product that is not listed comes in one box. */
export type BoxCounts = Record<string, number>;
export const maxBoxes = 50;
export type CopyMode = 'piece' | 'line';
const copies = (p: StickerProduct, mode: CopyMode) => mode === 'piece' ? Math.max(0, Math.floor(p.quantity)) : 1;
const boxCount = (p: StickerProduct, mode: CopyMode, boxes: BoxCounts) => mode === 'piece' ? Math.min(maxBoxes, Math.max(1, Math.floor(boxes[p.id]) || 1)) : 1;
export const countStickers = (products: StickerProduct[], mode: CopyMode, boxes: BoxCounts = {}) => products.reduce((n, p) => n + copies(p, mode) * boxCount(p, mode, boxes), 0);
/** One sticker per box of every piece (numbered 1 of N), or one per product line. */
export function expandStickers(products: StickerProduct[], mode: CopyMode, limit = maxStickers, boxCounts: BoxCounts = {}): Sticker[] {
  const out: Sticker[] = [];
  for (const product of products) {
    const of = copies(product, mode), boxes = boxCount(product, mode, boxCounts);
    for (let piece = 1; piece <= of && out.length < limit; piece++) for (let box = 1; box <= boxes && out.length < limit; box++) out.push({ product, piece, of, box, boxes });
  }
  return out;
}
/** Pages needed when the first `start - 1` places of the first sheet are already used. */
export const countPages = (stickers: number, layout: LayoutId, start = 1) => stickers ? Math.ceil((stickers + start - 1) / stickerSize(layout).perPage) : 0;
export const productLink = (origin: string, id: string) => `${origin}/orders?product=${encodeURIComponent(id)}`;

export interface StickerPhoto { data: string; width: number; height: number }
export interface StickerOptions { layout: LayoutId; mode: CopyMode; start: number; origin: string; showVendor: boolean; cutLines: boolean; photos?: Map<string, StickerPhoto> }

const PX = 10; // canvas pixels per millimetre for text the PDF fonts cannot draw
const MM = 25.4 / 72;
const latin = (text: string) => /^[\u0000-ÿ]*$/.test(text);

/** Text that always stays inside its box. Latin text is real PDF text; anything else (Chinese names) is drawn as a small image. */
function writer(doc: jsPDF) {
  const images = new Map<string, { data: string; width: number; height: number }>();
  const context = () => document.createElement('canvas').getContext('2d')!;
  const measure = (text: string, size: number, bold: boolean) => {
    if (latin(text)) { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); return doc.getTextWidth(text); }
    const c = context(); c.font = `${bold ? 'bold ' : ''}${size * MM * PX}px sans-serif`; return c.measureText(text).width / PX;
  };
  const clip = (text: string, width: number, size: number, bold: boolean) => {
    if (measure(text, size, bold) <= width) return text;
    const chars = [...text];
    while (chars.length && measure(chars.join('') + '...', size, bold) > width) chars.pop();
    return chars.join('').trimEnd() + '...';
  };
  const draw = (text: string, x: number, y: number, size: number, bold: boolean, align: 'left' | 'right') => {
    if (!text) return;
    const left = align === 'right' ? x - measure(text, size, bold) : x;
    if (latin(text)) { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(17, 24, 39); doc.text(text, left, y, { baseline: 'top' }); return; }
    const key = `${size}|${bold}|${text}`;
    let image = images.get(key);
    if (!image) {
      const px = size * MM * PX, canvas = document.createElement('canvas'), width = measure(text, size, bold);
      canvas.width = Math.max(1, Math.ceil(width * PX)); canvas.height = Math.ceil(px * 1.25);
      const c = canvas.getContext('2d')!; c.font = `${bold ? 'bold ' : ''}${px}px sans-serif`; c.textBaseline = 'top'; c.fillStyle = '#111827'; c.fillText(text, 0, px * 0.1);
      image = { data: canvas.toDataURL('image/png'), width: canvas.width / PX, height: canvas.height / PX }; images.set(key, image);
    }
    doc.addImage(image.data, 'PNG', left, y - size * MM * 0.1, image.width, image.height, `t${[...images.keys()].indexOf(key)}`);
  };
  return {
    /** One line: first made smaller (down to `min`), then cut with "...". */
    line(value: string, x: number, y: number, width: number, size: number, { bold = false, min = size, align = 'left' as 'left' | 'right' } = {}) {
      let s = size; const text = value.replace(/\s+/g, ' ').trim();
      while (s > min && measure(text, s, bold) > width) s -= 0.5;
      draw(clip(text, width, s, bold), x, y, s, bold, align);
    },
    /** Up to `max` lines, broken between words where possible. Returns the height used. */
    wrap(value: string, x: number, y: number, width: number, size: number, max: number, bold = false) {
      let rest = value.replace(/\s+/g, ' ').trim(), used = 0;
      const step = size * MM * 1.2;
      for (let i = 0; i < max && rest; i++) {
        if (i === max - 1 || measure(rest, size, bold) <= width) { draw(clip(rest, width, size, bold), x, y + used, size, bold, 'left'); return used + step; }
        const chars = [...rest]; let n = chars.length;
        while (n > 1 && measure(chars.slice(0, n).join(''), size, bold) > width) n--;
        const space = chars.slice(0, n + 1).lastIndexOf(' '); if (space > 0) n = space;
        draw(chars.slice(0, n).join('').trim(), x, y + used, size, bold, 'left'); rest = chars.slice(n).join('').trim(); used += step;
      }
      return used;
    },
  };
}

function drawQr(doc: jsPDF, value: string, x: number, y: number, size: number) {
  const qr = qrcode(0, 'M'); qr.addData(value); qr.make();
  const count = qr.getModuleCount(), cell = size / count;
  doc.setFillColor(0, 0, 0);
  for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) {
    if (!qr.isDark(row, col)) continue;
    let run = 1; while (col + run < count && qr.isDark(row, col + run)) run++;
    doc.rect(x + col * cell, y + row * cell, run * cell, cell + 0.01, 'F'); col += run - 1;
  }
}

function drawPhoto(doc: jsPDF, photo: StickerPhoto, alias: string, x: number, y: number, w: number, h: number) {
  const scale = Math.min(w / photo.width, h / photo.height), width = photo.width * scale, height = photo.height * scale;
  doc.addImage(photo.data, 'JPEG', x + (w - width) / 2, y + (h - height) / 2, width, height, alias);
}

export async function buildStickerPdf(stickers: Sticker[], options: StickerOptions): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true }), size = stickerSize(options.layout), text = writer(doc);
  const offset = Math.min(Math.max(1, Math.floor(options.start) || 1), size.perPage) - 1;
  stickers.forEach(({ product: p, piece, of, box, boxes }, i) => {
    const at = i + offset, slot = at % size.perPage;
    if (i && slot === 0) doc.addPage();
    const x = margin + (slot % size.cols) * (size.w + gap), y = margin + Math.floor(slot / size.cols) * (size.h + gap), { w, h } = size;
    if (options.cutLines) { doc.setDrawColor(170, 180, 175); doc.setLineWidth(0.15); doc.roundedRect(x, y, w, h, 1.5, 1.5, 'S'); }
    const photo = options.photos?.get(p.id), link = productLink(options.origin, p.id), part = boxes > 1 ? `BOX ${box}/${boxes}` : '', count = options.mode === 'piece' ? [`${piece} / ${of}`, part].filter(Boolean).join('  ·  ') : `Qty ${of === 1 ? p.quantity : of} ${p.unit}`;
    const pi = [p.pi && `PI: ${p.pi}`, p.order && p.order !== p.pi && `Order: ${p.order}`].filter(Boolean).join('   ');
    if (h >= 40) { // large: 2 × 5
      const pad = 3.5, qr = 24, left = x + pad, right = x + w - pad, narrow = w - 3 * pad - qr;
      drawQr(doc, link, right - qr, y + pad, qr);
      if (photo) drawPhoto(doc, photo, p.id, right - qr, y + pad + qr + 2, qr, h - qr - 2 * pad - 11);
      // the customer name is never cut short while a second line is free
      let next = y + pad + text.wrap(p.customer, left, y + pad, narrow, 15, 2, true) + 1.5;
      next += text.wrap(p.name, left, next, narrow, 11, 2) + 1.5;
      if (p.dimensions) next += text.wrap(`Size: ${p.dimensions}`, left, next, narrow, 9.5, 2) + 0.8;
      const vendor = options.showVendor && p.vendor ? `Vendor: ${p.vendor}` : '', tight = next + 4.5 > y + h - 15.5; // no room for two lines: share one
      for (const row of tight ? [[pi, vendor].filter(Boolean).join('   ')] : [pi, vendor]) if (row) { text.line(row, left, next, narrow, 9.5, { min: 7 }); next += 4.5; }
      doc.setDrawColor(210, 220, 214); doc.setLineWidth(0.2); doc.line(left, y + h - 11, right, y + h - 11);
      text.line(p.id, left, y + h - 8, w / 2 - pad, 9);
      text.line(options.mode === 'piece' ? `PIECE ${count}` : count, right, y + h - 8.8, w / 2 - pad, 13, { bold: true, min: 9, align: 'right' });
    } else if (h >= 20) { // medium: 1 × 10 and 2 × 10
      const pad = 2, qr = h - 2 * pad, right = x + w - pad;
      let left = x + pad + 0.5;
      if (photo && w > 150) { drawPhoto(doc, photo, p.id, left, y + pad, qr, qr); left += qr + 3; }
      drawQr(doc, link, right - qr, y + pad, qr);
      const width = right - qr - 3 - left;
      text.line(p.customer, left, y + 2.4, width, 12, { bold: true, min: 9 });
      text.line(p.name, left, y + 8.4, width, 9, { min: 7.5 });
      text.line([p.dimensions && `Size: ${p.dimensions}`, pi, options.showVendor && p.vendor].filter(Boolean).join('   '), left, y + 13.2, width, 7.5, { min: 6.5 });
      text.line(p.id, left, y + h - 6, width * (part ? 0.4 : 0.55), 8);
      text.line(count, left + width, y + h - 6.6, width * (part ? 0.58 : 0.43), 11, { bold: true, min: 7.5, align: 'right' });
    } else { // small: 2 × 20 has room for the customer, the product ID and the number only
      const qr = h - 1.6, right = x + w - 0.8, left = x + 2, width = right - qr - 2 - left;
      drawQr(doc, link, right - qr, y + 0.8, qr);
      text.line(p.customer, left, y + 2, width, 10, { bold: true, min: 7 });
      text.line(p.id, left, y + h - 5, width * (part ? 0.4 : 0.62), 8, { min: 6 });
      text.line(count, left + width, y + h - 5.2, width * (part ? 0.58 : 0.36), 9, { bold: true, min: 6, align: 'right' });
    }
  });
  return doc.output('blob');
}
