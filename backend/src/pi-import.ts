/**
 * PI import support: duplicate detection, the data kept from the source file, verified-value protection and the
 * mapping memory. Everything is stored inside records the database already has (a product's JSON payload and the
 * append-only activity log), so no schema change is needed.
 */
import type { Activity, Product } from './operations.js';

/** The fields a PI import fills. `vendor`..`unit` and `required` map straight to product fields; the rest help find the right row. */
export const importFields = ['vendor', 'code', 'description', 'size', 'material', 'colour', 'unit', 'quantity', 'required', 'category', 'remark', 'picture', 'pi', 'order', 'customer'] as const;
export type ImportField = typeof importFields[number];
/** Product fields a person can correct after import, and the ones that count as "verified" once a person has checked them. */
export const correctableFields = ['vendor', 'name', 'dimensions', 'specs', 'unit', 'quantity', 'required', 'category'] as const;
export type CorrectableField = typeof correctableFields[number];

export interface SourceInfo {
  file: string; sheet: string; row: number;
  /** Source cells that were not mapped to any application field, kept as "heading: value". Never discarded. */
  extra: Record<string, string>;
  /** Fields a person checked (or typed) when the import was reviewed. A later correction of one of them needs an explicit confirmation. */
  verified: string[];
  importedAt: string;
}
export type ImportedProduct = Product & { source?: SourceInfo };

const clip = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : typeof value === 'number' && Number.isFinite(value) ? String(value).slice(0, max) : '');

/** Lower-case letters, digits and CJK only: "Sofa  SF-100" and "sofa sf100" are the same text. */
export const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9\u3400-\u9fff\u0900-\u097f]+/g, '');
/** Identity of a product line inside a PI. Two lines with the same PI, vendor, name, size and specification are the same line. */
export const fingerprint = (r: { pi: string; vendor: string; name: string; dimensions: string; specs: string }) => [r.pi, r.vendor, r.name, r.dimensions, r.specs].map(norm).join('|');

/** Rows of this import that repeat an existing line (or each other). Returns 1-based row numbers with what they repeat. */
export function findDuplicates(existing: Product[], pi: string, rows: { vendor: string; name: string; dimensions: string; specs: string; allowDuplicate?: boolean }[]) {
  const seen = new Map<string, string>(existing.filter(p => norm(p.pi) === norm(pi)).map(p => [fingerprint(p), p.id]));
  const found: { row: number; of: string }[] = [];
  rows.forEach((row, index) => {
    const key = fingerprint({ pi, ...row });
    const of = seen.get(key);
    if (of && !row.allowDuplicate) found.push({ row: index + 1, of });
    else if (!of) seen.set(key, `row ${index + 1}`);
  });
  return found;
}

/** The source data a row carries into the product: bounded, plain text only. */
export function cleanSource(raw: unknown, file: string, verified: unknown, importedAt: string): SourceInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>, extra: Record<string, string> = {};
  if (r.extra && typeof r.extra === 'object') for (const [k, v] of Object.entries(r.extra as Record<string, unknown>).slice(0, 30)) { const key = clip(k, 80), value = clip(v, 300); if (key && value) extra[key] = value; }
  const ok = new Set<string>([...correctableFields, 'code']);
  return { file: clip(file, 200), sheet: clip(r.sheet, 100), row: Number.isSafeInteger(Number(r.row)) ? Math.max(0, Number(r.row)) : 0, extra, verified: (Array.isArray(verified) ? verified : []).filter((v): v is string => typeof v === 'string' && ok.has(v)), importedAt };
}

/** Fields of a product that would change, with their old and new values. */
export function changes(p: Product, next: Partial<Record<CorrectableField, string | number>>) {
  const out: { field: CorrectableField; from: string; to: string }[] = [];
  for (const field of correctableFields) {
    if (next[field] === undefined) continue;
    const from = String(p[field] ?? ''), to = String(next[field]);
    if (from !== to) out.push({ field, from, to });
  }
  return out;
}
/** The changed fields a person has verified before, which need an explicit confirmation to overwrite. */
export const verifiedChanges = (p: ImportedProduct, list: { field: string }[]) => list.filter(c => p.source?.verified.includes(c.field)).map(c => c.field);

/* ---- mapping memory ---- */

/** A column heading reduced to its letters, so "Qty." and "QTY" and " qty " are one heading. */
export const normHeader = (heading: string) => heading.toLowerCase().replace(/\s+/g, ' ').replace(/[^a-z0-9 \u3400-\u9fff\u0900-\u097f\u00c0-\u024f]/g, '').trim().slice(0, 80);
/** `none` is an answer too: "this column is not a product field" (price, CBM...). Its data is kept as source data. */
const asFields = new Set<string>([...importFields, 'none']);

export interface ImportMemory {
  /** heading -> the field people mapped it to most often (the latest answer wins a tie), and how many times. */
  columns: Record<string, { field: string; count: number }>;
  /** field -> text as read -> text a person corrected it to. Only vendor, unit, category and customer are learned this way. */
  aliases: Record<string, Record<string, string>>;
  imports: number;
}
export const learnedFields = ['vendor', 'unit', 'category', 'customer'];

/** Reads the memory from the activity log (newest first). */
export function readMemory(activity: Activity[]): ImportMemory {
  const tally = new Map<string, Map<string, number>>(), latest = new Map<string, string>(), aliases: ImportMemory['aliases'] = {};
  let imports = 0;
  // oldest first, so the newest answer overwrites an older one
  for (const a of [...activity].reverse()) {
    if (a.action !== 'Import mapping verified' && a.action !== 'Import values corrected') continue;
    let note: { mapping?: Record<string, string>; corrections?: { field: string; from: string; to: string }[] };
    try { note = JSON.parse(a.notes); } catch { continue; }
    if (a.action === 'Import mapping verified') {
      imports++;
      for (const [heading, field] of Object.entries(note.mapping || {})) {
        if (!asFields.has(field)) continue;
        const h = normHeader(heading); if (!h) continue;
        const votes = tally.get(h) || new Map<string, number>(); votes.set(field, (votes.get(field) || 0) + 1); tally.set(h, votes); latest.set(h, field);
      }
    } else for (const c of note.corrections || []) {
      if (!learnedFields.includes(c.field) || !c.from || !c.to) continue;
      (aliases[c.field] ||= {})[norm(c.from)] = c.to;
    }
  }
  const columns: ImportMemory['columns'] = {};
  for (const [h, votes] of tally) {
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1] || (a[0] === latest.get(h) ? -1 : 1))[0];
    columns[h] = { field: best[0], count: best[1] };
  }
  return { columns, aliases, imports };
}

/** A mapping from a request: headings to known fields only. */
export function cleanMapping(raw: unknown) {
  const out: Record<string, string> = {};
  if (raw && typeof raw === 'object') for (const [heading, field] of Object.entries(raw as Record<string, unknown>).slice(0, 80)) { const h = normHeader(heading); if (h && typeof field === 'string' && asFields.has(field)) out[h] = field; }
  return out;
}
/** Value corrections from a request. */
export function cleanCorrections(raw: unknown) {
  return (Array.isArray(raw) ? raw : []).slice(0, 40).flatMap((c: Record<string, unknown>) => {
    const field = clip(c?.field, 30), from = clip(c?.from, 200), to = clip(c?.to, 200);
    return field && from !== to ? [{ field, from, to }] : [];
  });
}
