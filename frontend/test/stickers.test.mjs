// Product stickers: one per piece or per line, laid out on A4 sheets.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/stickers.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const file = new URL('./.stickers.tmp.mjs', import.meta.url); // inside the project so that the packages resolve
writeFileSync(file, compiled);
after(() => rmSync(file, { force: true }));
const { buildStickerPdf, countPages, countStickers, expandStickers, stickerLayouts, stickerSize, maxStickers } = await import(file.href);

const product = (n, quantity) => ({ id: `PRD-${n}`, name: `Teak dining table model ${n} with a very long descriptive name`, customer: 'Alok Interiors', pi: 'PI-77', order: 'ORD-9', vendor: 'V', dimensions: '1800*900*750', quantity, unit: 'pcs' });
const pages = async blob => (Buffer.from(await blob.arrayBuffer()).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;

test('one sticker per piece is numbered, or one per product line', () => {
  const products = [product(1, 3), product(2, 2)];
  assert.deepEqual(expandStickers(products, 'piece').map(s => `${s.product.id} ${s.piece}/${s.of}`), ['PRD-1 1/3', 'PRD-1 2/3', 'PRD-1 3/3', 'PRD-2 1/2', 'PRD-2 2/2']);
  assert.equal(expandStickers(products, 'line').length, 2);
  assert.equal(countStickers([product(1, 5000)], 'piece'), 5000);
  assert.equal(expandStickers([product(1, 5000)], 'piece').length, maxStickers);
});

test('every layout fits on A4 and fills the right number of sheets', async () => {
  for (const { id, cols, rows } of stickerLayouts) {
    const s = stickerSize(id);
    assert.ok(s.cols * s.w <= 200 && s.rows * s.h <= 287, `${id} fits on the sheet`);
    const stickers = expandStickers([product(1, cols * rows + 1)], 'piece');
    assert.equal(countPages(stickers.length, id), 2);
    assert.equal(await pages(await buildStickerPdf(stickers, { layout: id, mode: 'piece', start: 1, origin: 'https://example.com', showVendor: true, cutLines: true })), 2, id);
  }
});

test('used places on the first sheet are skipped', async () => {
  const stickers = expandStickers([product(1, 10)], 'piece');
  assert.equal(countPages(stickers.length, '2x5', 1), 1);
  assert.equal(countPages(stickers.length, '2x5', 5), 2);
  assert.equal(await pages(await buildStickerPdf(stickers, { layout: '2x5', mode: 'piece', start: 5, origin: 'https://example.com', showVendor: false, cutLines: false })), 2);
});

test('a piece that arrives in several boxes gets one sticker per box', () => {
  const products = [product(1, 1), product(2, 2)], boxes = { 'PRD-1': 3 };
  assert.deepEqual(expandStickers(products, 'piece', maxStickers, boxes).map(s => `${s.product.id} ${s.piece}/${s.of} ${s.box}/${s.boxes}`), ['PRD-1 1/1 1/3', 'PRD-1 1/1 2/3', 'PRD-1 1/1 3/3', 'PRD-2 1/2 1/1', 'PRD-2 2/2 1/1']);
  assert.equal(countStickers(products, 'piece', boxes), 5);
  assert.equal(countStickers(products, 'line', boxes), 2);
});
