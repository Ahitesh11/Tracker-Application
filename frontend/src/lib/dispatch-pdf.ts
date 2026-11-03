import type { jsPDF } from 'jspdf';
import type { Dispatch } from '@/services/workspace-api';

const MM = 25.4 / 72; // one point in millimetres
const PX = 8;         // canvas pixels per millimetre for text the PDF fonts cannot draw
/** The built-in PDF fonts draw Latin-1 only; names in Chinese (from a PI) are drawn as small images so they still print. */
const plain = (text: string) => /^[\u0000-ÿ]*$/.test(text);
const date = (value: string) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(value.length === 10 ? `${value}T12:00:00+05:30` : value));
const dateTime = (value: string) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(value));

interface Block { height: number; draw: (x: number, y: number) => void }
/** A piece of wrapped text that knows its height before it is drawn, so rows and pages can be laid out. */
function block(doc: jsPDF, text: string, width: number, size: number, bold = false, color: [number, number, number] = [20, 30, 25]): Block {
  const value = text.trim() || '—', lineHeight = size * MM * 1.25;
  if (plain(value)) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size);
    const lines = doc.splitTextToSize(value, width) as string[];
    return { height: lines.length * lineHeight, draw: (x, y) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); doc.setLineHeightFactor(1.25); doc.text(lines, x, y, { baseline: 'top' }); } };
  }
  const fontPx = size * MM * PX, measure = document.createElement('canvas').getContext('2d')!, font = `${bold ? 'bold ' : ''}${fontPx}px sans-serif`;
  measure.font = font;
  const lines: string[] = [];
  for (const paragraph of value.split(/\r?\n/)) {
    let line = '';
    for (const ch of [...paragraph]) { if (line && measure.measureText(line + ch).width > width * PX) { lines.push(line.trimEnd()); line = ch === ' ' ? '' : ch; } else line += ch; }
    lines.push(line);
  }
  const lineHeightPx = fontPx * 1.25, canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * PX); canvas.height = Math.ceil(lines.length * lineHeightPx);
  const ctx = canvas.getContext('2d')!; ctx.font = font; ctx.textBaseline = 'top'; ctx.fillStyle = `rgb(${color.join(',')})`;
  lines.forEach((line, i) => ctx.fillText(line, 0, i * lineHeightPx + (lineHeightPx - fontPx) / 2));
  return { height: canvas.height / PX, draw: (x, y) => doc.addImage(canvas.toDataURL('image/png'), 'PNG', x, y, canvas.width / PX, canvas.height / PX) };
}

/** The dispatch note as a PDF, drawn only from the saved record: the same record always gives the same document. */
export async function buildDispatchPdf(d: Dispatch): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' }), W = 210, H = 297, M = 14, CW = W - 2 * M, GREEN: [number, number, number] = [22, 163, 74], GRAY: [number, number, number] = [110, 125, 118];
  const label = (text: string, x: number, y: number) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...GRAY); doc.text(text.toUpperCase(), x, y, { baseline: 'top' }); };
  let y = M;

  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(20, 30, 25); doc.text('DISPATCH NOTE', M, y, { baseline: 'top' });
  doc.setFontSize(12); doc.setTextColor(...GREEN); doc.text(d.id, W - M, y + 1, { align: 'right', baseline: 'top' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRAY); doc.text(`Dispatch date: ${date(d.date)}`, W - M, y + 8, { align: 'right', baseline: 'top' });
  y += 14; doc.setDrawColor(...GREEN); doc.setLineWidth(0.6); doc.line(M, y, W - M, y); y += 5;

  const pis = [...new Set(d.lines.map(l => l.pi))].join(', '), orders = [...new Set(d.lines.map(l => l.order))].join(', ');
  const fields: [string, string][] = [['Customer', d.customer], ['PI / Order', `${pis}${orders ? ` / ${orders}` : ''}`], ['Transporter', d.transporter], ['Vehicle number', d.vehicle], ['Driver', [d.driver, d.phone].filter(Boolean).join(' · ')], ['Issued by', d.createdBy]];
  const half = CW / 2 - 3;
  for (let i = 0; i < fields.length; i += 2) {
    const cells = fields.slice(i, i + 2).map(([name, value], k) => ({ name, x: M + k * (half + 6), b: block(doc, value, half, 10, name === 'Customer') }));
    for (const c of cells) { label(c.name, c.x, y); c.b.draw(c.x, y + 3.6); }
    y += 3.6 + Math.max(...cells.map(c => c.b.height)) + 3;
  }
  label('Delivery address', M, y); const address = block(doc, d.address, CW, 10); address.draw(M, y + 3.6); y += 3.6 + address.height + 5;

  const columns = [{ title: '#', w: 9 }, { title: 'Product', w: 64 }, { title: 'PI / Order', w: 36 }, { title: 'Size / Specification', w: 40 }, { title: 'Qty', w: 18 }, { title: 'Unit', w: 15 }], pad = 1.8;
  const header = () => {
    doc.setFillColor(240, 253, 244); doc.setDrawColor(190, 220, 200); doc.setLineWidth(0.2); doc.rect(M, y, CW, 7.5, 'FD');
    let x = M; doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(40, 70, 55);
    for (const c of columns) { doc.text(c.title.toUpperCase(), c.title === 'Qty' ? x + c.w - pad : x + pad, y + 2.4, { align: c.title === 'Qty' ? 'right' : 'left', baseline: 'top' }); x += c.w; }
    y += 7.5;
  };
  header();
  d.lines.forEach((line, n) => {
    const cells = [String(n + 1), line.name, [line.pi, line.order].filter(Boolean).join(' / '), [line.dimensions, line.specs].filter(Boolean).join('\n'), String(line.quantity), line.unit];
    const blocks = cells.map((text, k) => block(doc, text, columns[k].w - 2 * pad, 9, k === 1));
    const height = Math.max(...blocks.map(b => b.height)) + 2 * pad;
    if (y + height > H - 22) { doc.addPage(); y = M; header(); }
    let x = M; doc.setDrawColor(190, 220, 200); doc.setLineWidth(0.2);
    blocks.forEach((b, k) => {
      doc.rect(x, y, columns[k].w, height);
      if (k === 4) { doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(20, 30, 25); doc.text(cells[k], x + columns[k].w - pad, y + pad, { align: 'right', baseline: 'top' }); } else b.draw(x + pad, y + pad);
      x += columns[k].w;
    });
    y += height;
  });
  if (y + 10 > H - 22) { doc.addPage(); y = M; }
  const qtyX = M + columns.slice(0, 4).reduce((n, c) => n + c.w, 0);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(20, 30, 25); doc.text(`Total (${d.lines.length} ${d.lines.length === 1 ? 'product' : 'products'})`, qtyX - pad, y + 2.4, { align: 'right', baseline: 'top' }); doc.text(String(d.totalQuantity), qtyX + columns[4].w - pad, y + 2.4, { align: 'right', baseline: 'top' });
  y += 9;
  if (d.notes.trim()) { const notes = block(doc, d.notes, CW, 9.5); if (y + 4 + notes.height > H - 22) { doc.addPage(); y = M; } label('Notes', M, y); notes.draw(M, y + 3.6); y += 3.6 + notes.height + 4; }

  // signatures at the bottom of the last page
  if (y > H - 52) { doc.addPage(); y = M; }
  const signY = H - 40; doc.setDrawColor(120, 135, 128); doc.setLineWidth(0.3);
  doc.line(M, signY, M + 70, signY); doc.line(W - M - 70, signY, W - M, signY);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GRAY);
  doc.text(`Dispatched by: ${plain(d.createdBy) ? d.createdBy : ''}`, M, signY + 1.5, { baseline: 'top' }); doc.text('Received by (name, signature, date)', W - M - 70, signY + 1.5, { baseline: 'top' });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GRAY);
    doc.text(`${d.id} · issued ${dateTime(d.at)}`, M, H - 9, { baseline: 'top' }); doc.text(`Page ${p} of ${pages}`, W - M, H - 9, { align: 'right', baseline: 'top' });
  }
  return doc.output('blob');
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const downloadDispatchPdf = async (d: Dispatch) => downloadBlob(await buildDispatchPdf(d), `${d.id}.pdf`);
