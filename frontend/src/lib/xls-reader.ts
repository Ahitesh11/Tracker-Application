/**
 * Reads an old Excel 97-2003 (.xls, BIFF8) workbook into plain sheets: cell text, merged ranges and hidden rows.
 * No library: an .xls is an OLE2 container holding a "Workbook" stream of records. Pictures inside .xls files are not read.
 */
import type { ExcelSheet } from './pi-excel';

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const f64 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset + o, 8).getFloat64(0, true);
export const isXls = (data: Uint8Array) => data.length > 8 && data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0;

/** The named stream of an OLE2 compound file. */
function stream(data: Uint8Array, wanted: string[]): Uint8Array {
  const shift = u16(data, 0x1e), size = 1 << shift, miniSize = 1 << u16(data, 0x20), cutoff = u32(data, 0x38);
  const sector = (n: number) => data.subarray(512 + n * size, 512 + (n + 1) * size);
  // FAT: the sectors listed in the header and in the DIFAT chain
  const fatSectors: number[] = []; for (let i = 0; i < 109; i++) { const s = u32(data, 0x4c + i * 4); if (s < 0xfffffffa) fatSectors.push(s); }
  for (let d = u32(data, 0x44); d < 0xfffffffa;) { const s = sector(d); for (let i = 0; i < size / 4 - 1; i++) { const v = u32(s, i * 4); if (v < 0xfffffffa) fatSectors.push(v); } d = u32(s, size - 4); }
  const fat: number[] = []; for (const f of fatSectors) { const s = sector(f); for (let i = 0; i < size / 4; i++) fat.push(u32(s, i * 4)); }
  const chain = (start: number) => { const out: number[] = []; for (let s = start; s < 0xfffffffa && out.length < fat.length + 1; s = fat[s]) out.push(s); return out; };
  const read = (start: number, length: number) => { const out = new Uint8Array(length); let at = 0; for (const s of chain(start)) { const part = sector(s); out.set(part.subarray(0, Math.min(size, length - at)), at); at += size; if (at >= length) break; } return out; };
  const dir = read(u32(data, 0x30), chain(u32(data, 0x30)).length * size), entries: { name: string; type: number; start: number; size: number }[] = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) { const len = Math.max(0, u16(dir, o + 64) - 2); entries.push({ name: new TextDecoder('utf-16le').decode(dir.subarray(o, o + len)), type: dir[o + 66], start: u32(dir, o + 116), size: u32(dir, o + 120) }); }
  const entry = entries.find(e => e.type === 2 && wanted.includes(e.name));
  if (!entry) throw new Error('This file is not a readable Excel (.xls) workbook.');
  if (entry.size >= cutoff) return read(entry.start, entry.size);
  // small streams live in the mini stream (owned by the root entry)
  const root = entries.find(e => e.type === 5)!, mini = read(root.start, root.size), miniFatBytes = read(u32(data, 0x3c), chain(u32(data, 0x3c)).length * size), miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(u32(miniFatBytes, i));
  const out = new Uint8Array(entry.size); let at = 0;
  for (let s = entry.start; s < 0xfffffffa && at < entry.size; s = miniFat[s]) { out.set(mini.subarray(s * miniSize, s * miniSize + Math.min(miniSize, entry.size - at)), at); at += miniSize; }
  return out;
}

interface Rec { id: number; data: Uint8Array; parts: Uint8Array[] }
function records(book: Uint8Array, from = 0): Rec[] {
  const out: Rec[] = [];
  for (let o = from; o + 4 <= book.length;) {
    const id = u16(book, o), len = u16(book, o + 2), data = book.subarray(o + 4, o + 4 + len); o += 4 + len;
    if (id === 0x3c && out.length) out[out.length - 1].parts.push(data); else out.push({ id, data, parts: [data] });
  }
  return out;
}
const rk = (v: number) => { let n: number; if (v & 2) n = v >> 2; else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, (v & 0xfffffffc) >>> 0, true); n = b.getFloat64(0, true); } return v & 1 ? n / 100 : n; };
const show = (n: number) => Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(12)));

/** A BIFF8 string at `o`: length field of `lenBytes`, then flags, then characters. Continuations re-send the flag byte, which `parts` handles. */
function readString(parts: Uint8Array[], part: number, o: number, lenBytes: number): { text: string; part: number; o: number } {
  let cur = parts[part];
  const len = lenBytes === 1 ? cur[o] : u16(cur, o); o += lenBytes;
  const flags = cur[o++]; let wide = (flags & 1) !== 0; const rich = (flags & 8) !== 0, ext = (flags & 4) !== 0;
  let runs = 0, extLen = 0; if (rich) { runs = u16(cur, o); o += 2; } if (ext) { extLen = u32(cur, o); o += 4; }
  let text = '', left = len;
  while (left > 0) {
    if (o >= cur.length) { part++; cur = parts[part]; if (!cur) break; wide = (cur[0] & 1) !== 0; o = 1; continue; }
    const take = Math.min(left, Math.floor((cur.length - o) / (wide ? 2 : 1))); if (take <= 0) { o = cur.length; continue; }
    text += wide ? new TextDecoder('utf-16le').decode(cur.subarray(o, o + take * 2)) : String.fromCharCode(...cur.subarray(o, o + take)); o += take * (wide ? 2 : 1); left -= take;
  }
  o += runs * 4;
  while (extLen > 0) { if (o >= cur.length) { part++; cur = parts[part]; if (!cur) break; o = 0; } const t = Math.min(extLen, cur.length - o); o += t; extLen -= t; }
  return { text, part, o };
}

export function readXls(data: Uint8Array): ExcelSheet[] {
  const book = stream(data, ['Workbook', 'Book']), all = records(book);
  if (all[0]?.id !== 0x809 || u16(all[0].data, 0) < 0x600) throw new Error('This is an older Excel format (before Excel 97). Open it in Excel and save it as .xlsx.');
  const shared: string[] = [], sheets: { name: string; pos: number; hidden: boolean }[] = [];
  for (const r of all) {
    if (r.id === 0x85) { const d = r.data; if (d[5] === 0) { const s = readString([d], 0, 6, 1); sheets.push({ name: s.text, pos: u32(d, 0), hidden: d[4] !== 0 }); } }
    else if (r.id === 0xfc) { let part = 0, o = 8; const count = u32(r.parts[0], 4); for (let i = 0; i < count && part < r.parts.length; i++) { if (o >= r.parts[part].length) { part++; o = 0; if (part >= r.parts.length) break; } const s = readString(r.parts, part, o, 2); shared.push(s.text); part = s.part; o = s.o; } }
    else if (r.id === 0x0a && shared.length) break;
  }
  const out: ExcelSheet[] = [];
  for (const sh of sheets) {
    if (sh.hidden) continue;
    const cells: string[][] = [], merges: [number, number, number, number][] = [], hiddenRows: number[] = [], put = (r: number, c: number, v: string) => { if (r < 20000 && c < 512) (cells[r] ||= [])[c] = v; };
    let depth = 0, pendingString: [number, number] | null = null;
    for (const r of records(book, sh.pos)) {
      const d = r.data;
      if (r.id === 0x809) { depth++; continue; }
      if (r.id === 0x0a) { if (--depth <= 0) break; continue; }
      if (depth !== 1) continue;
      switch (r.id) {
        case 0xfd: put(u16(d, 0), u16(d, 2), shared[u32(d, 6)] ?? ''); break;
        case 0x203: put(u16(d, 0), u16(d, 2), show(f64(d, 6))); break;
        case 0x27e: put(u16(d, 0), u16(d, 2), show(rk(u32(d, 6)))); break;
        case 0xbd: { const row = u16(d, 0), first = u16(d, 2), last = u16(d, d.length - 2); for (let c = first; c <= last; c++) put(row, c, show(rk(u32(d, 4 + (c - first) * 6 + 2)))); break; }
        case 0x204: put(u16(d, 0), u16(d, 2), readString([d], 0, 6, 2).text); break;
        case 0x06: if (d[12] === 0xff && d[13] === 0xff) { if (d[6] === 0) pendingString = [u16(d, 0), u16(d, 2)]; else if (d[6] === 1) put(u16(d, 0), u16(d, 2), d[8] ? 'TRUE' : 'FALSE'); } else put(u16(d, 0), u16(d, 2), show(f64(d, 6))); break;
        case 0x207: if (pendingString) { put(pendingString[0], pendingString[1], readString([d], 0, 0, 2).text); pendingString = null; } break;
        case 0xe5: { const n = u16(d, 0); for (let i = 0; i < n; i++) merges.push([u16(d, 2 + i * 8), u16(d, 6 + i * 8), u16(d, 4 + i * 8), u16(d, 8 + i * 8)]); break; }
        case 0x208: if (u16(d, 12) & 0x20) hiddenRows.push(u16(d, 0)); break;
      }
    }
    for (let r = 0; r < cells.length; r++) cells[r] = Array.from(cells[r] || [], v => (v ?? '').trim());
    out.push({ name: sh.name, cells, merges, hiddenRows, images: [] });
  }
  return out;
}
