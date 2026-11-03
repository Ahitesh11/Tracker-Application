import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/pi-parser.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { parsePiPages } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
const item = (str, x, y) => ({ str, x, y: 800-y, w: 30, h: 10 });
test('explicit supplier columns stay mapped to their own product rows', () => {
  const items = [item('Supplier',0,50),item('Model',100,50),item('Description',200,50),item('Unit',300,50),item('Qty',400,50),
    item('Factory A',0,90),item('A1',100,90),item('Chair',200,90),item('pcs',300,90),item('12',400,90),
    item('Factory B',0,130),item('B1',100,130),item('Table',200,130),item('pcs',300,130),item('bad',400,130)];
  const { rows } = parsePiPages([{height:800,items}]);
  assert.deepEqual(rows.map(r=>r.vendor), ['Factory A','Factory B']);
  assert.deepEqual(rows.map(r=>r.quantity), [12,0]);
});

// ---- PDFs from WPS Office: every letter is its own text item, every cell is a rectangle (no border lines), blank cells have no rectangle ----
const { mergeFragments } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
test('letters written one by one are joined back into words', () => {
  const items = ['De', 's', 'c', 'ription'].map((str, i) => ({ str, x: [100, 105, 107, 109][i], y: 700, w: [5, 2, 2, 12][i], h: 8 })).concat([{ str: 'Qty', x: 300, y: 700, w: 12, h: 8 }]);
  assert.deepEqual(mergeFragments(items).map(i => i.str), ['Description', 'Qty']);
  const spaced = [{ str: 'Side', x: 10, y: 5, w: 16, h: 8 }, { str: 'table', x: 28, y: 5, w: 20, h: 8 }];
  assert.deepEqual(mergeFragments(spaced).map(i => i.str), ['Side', 'table']); // a real space keeps two words
});
test('cell-rectangle tables: rows with blank cells, a merged vendor cell, and a package of components', () => {
  const H = 800, W = 600, columns = { vendor: [50, 30], no: [80, 20], model: [100, 40], pic: [140, 30], desc: [170, 60], size: [230, 50], material: [280, 50], unit: [330, 30], qty: [360, 25] };
  const rect = (x, w, top, h) => ({ x, y: H - top - h, w, h });
  const cells = [], items = [];
  const put = (str, col, cy) => items.push(...[...str].map((ch, i) => ({ str: ch, x: columns[col][0] + 2 + i * 4, y: H - cy - 2.4, w: 4, h: 8 }))); // one item per letter
  [['vendor', 'ALOK'], ['no', 'No.'], ['model', 'Product name'], ['pic', 'pictures'], ['desc', 'Description'], ['size', 'Size'], ['material', 'material'], ['unit', 'Unit'], ['qty', 'Qty']].forEach(([col, label]) => { cells.push(rect(...columns[col], 50, 20)); put(label, col, 60); });
  // three product rows (size and material are blank: no rectangle) and a vendor cell merged over all of them
  cells.push(rect(...columns.vendor, 70, 60)); put('Ven A', 'vendor', 100);
  [['A1', 'Chair', '2'], ['A2', 'Table', '1'], ['A3', 'Sofa', '3']].forEach(([code, desc, qty], i) => {
    const top = 70 + 20 * i, cy = top + 10;
    for (const col of ['model', 'desc', 'unit', 'qty']) cells.push(rect(...columns[col], top, 20));
    put(code, 'model', cy); put(desc, 'desc', cy); put('PCS', 'unit', cy); put(qty, 'qty', cy);
  });
  // a package: one merged cell in the No. column named Kit, four component rows without a unit
  cells.push(rect(...columns.vendor, 130, 80), rect(...columns.no, 130, 80)); put('Ven B', 'vendor', 170); put('Kit', 'no', 170);
  ['carcase', 'door', 'hinge', 'light'].forEach((desc, i) => { const top = 130 + 20 * i; cells.push(rect(...columns.desc, top, 20), rect(...columns.qty, top, 20)); put(desc, 'desc', top + 10); put('5', 'qty', top + 10); });
  const { rows } = parsePiPages([{ height: H, width: W, items, cells, pictures: [] }]);
  assert.deepEqual(rows.map(r => [r.description, r.quantity, r.vendor]), [['Chair', 2, 'Ven A'], ['Table', 1, 'Ven A'], ['Sofa', 3, 'Ven A'], ['Kit', 1, 'Ven B']]);
  assert.equal(rows[3].unit, 'set'); assert.match(rows[3].remark, /^4 components: carcase, door, hinge, light$/);
});
test('merging fragments keeps the order the PDF wrote the text in', () => {
  // a row's cells are written one after the other; a later line of an earlier cell must not jump ahead of the next cell
  const items = [item('A1', 10, 100), item('upper', 100, 110), item('lower', 100, 120), item('pcs', 200, 100), item('B1', 10, 140)];
  assert.deepEqual(mergeFragments(items).map(i => i.str), ['A1', 'upper', 'lower', 'pcs', 'B1']);
});
