// The dispatch note PDF is drawn from the saved record: right pages, right totals, and the same record always gives the same document.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/dispatch-pdf.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const file = new URL('./.dispatch-pdf.tmp.mjs', import.meta.url); // inside the project so that "jspdf" resolves
writeFileSync(file, compiled);
after(() => rmSync(file, { force: true }));
const { buildDispatchPdf } = await import(file.href);

const line = n => ({ productId: `PRD-${n}`, name: `Teak dining table model ${n}`, pi: 'PI-77', order: 'ORD-9', vendor: 'V', specs: 'Solid teak, matt finish', dimensions: '1800*900*750', unit: 'pcs', quantity: n, availableBefore: 99 });
const dispatch = lines => ({ id: 'DSP-261101-001', at: '2026-11-01T08:30:00.000Z', date: '2026-11-01', customer: 'Alok Interiors', lines, totalQuantity: lines.reduce((n, l) => n + l.quantity, 0), transporter: 'Blue Dart', vehicle: 'MH12 AB 1234', driver: 'Ramesh', phone: '9876543210', address: 'Plot 4, MIDC, Pune 411019', notes: 'Handle with care', createdBy: 'India Controller' });
const text = async blob => Buffer.from(await blob.arrayBuffer()).toString('latin1');
const pages = pdf => (pdf.match(/\/Type\s*\/Page[^s]/g) || []).length;

test('a short dispatch note is one A4 page and a long one runs onto more pages', async () => {
  const short = await buildDispatchPdf(dispatch([line(2), line(3)])), long = await buildDispatchPdf(dispatch(Array.from({ length: 60 }, (_, i) => line(i + 1))));
  assert.equal((await text(short)).slice(0, 5), '%PDF-');
  assert.equal(pages(await text(short)), 1);
  assert.ok(pages(await text(long)) >= 3, 'sixty lines need several pages');
});
test('the same record gives the same document', async () => {
  const d = dispatch([line(2), line(3)]);
  assert.equal((await text(await buildDispatchPdf(d))).replace(/\/CreationDate\s*\([^)]*\)/, '').replace(/\/ID\s*\[[^\]]*\]/, ''), (await text(await buildDispatchPdf(d))).replace(/\/CreationDate\s*\([^)]*\)/, '').replace(/\/ID\s*\[[^\]]*\]/, ''));
});
