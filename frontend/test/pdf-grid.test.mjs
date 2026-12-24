// A PDF is read without fixed headers: lines -> columns -> table, wrapped text joined, pictures placed by row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const one = async (entry) => { const r = await build({ entryPoints: [fileURLToPath(new URL(entry, import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', external: ['pdfjs-dist', 'pdfjs-dist/*'] }); return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64')); };
const { pdfToSheet } = await one('../src/lib/pdf-grid.ts');
const cols = await one('../src/lib/pi-columns.ts');

const H = 800, t = (str, x, top) => ({ str, x, y: H - top, w: str.length * 4.2, h: 8 });
// columns at x = 40, 140, 330, 420, 480 ; headings are not any word the old parser knew
const heads = ['Fabrikant', 'Artikel', 'Maat', 'Aantal', 'Eenheid'];
const xs = [40, 140, 330, 420, 480];
const page = (rows, pictures = []) => ({ height: H, width: 600, pictures, items: [...heads.map((h, i) => t(h, xs[i], 100)), ...rows.flatMap((r, k) => r.flatMap((v, i) => v ? [t(v, xs[i], 130 + k * 30)] : []))] });

test('a PDF with unknown headings becomes a table with columns found from the data', () => {
  const rows = [['ACME', 'Bank Oak long table with drawer', '200x90x75', '12', 'stuk'], ['ACME', 'Chair grey fabric seat', '45x45x90', '48', 'stuk'], ['Beta', 'Shelf five levels', '80x30x180', '6', 'stuk']];
  const { sheet } = pdfToSheet([page(rows)]);
  const [table] = cols.detectTables(sheet).map(x => cols.classify(x, sheet));
  assert.ok(table, 'a table is found'); assert.equal(table.dataRows.length, 3);
  const f = Object.fromEntries(table.columns.map(c => [c.heading, c.field]));
  assert.equal(f.Aantal, 'quantity'); assert.equal(f.Maat, 'size');
  const out = cols.extractRows(sheet, table);
  assert.deepEqual(out.map(r => r.values.quantity), ['12', '48', '6']);
});

test('wrapped text of a row is joined to that row, not read as extra products', () => {
  const p = page([['ACME', 'Sofa three seater', '220x95x85', '4', 'stuk'], ['', 'with oak legs and grey', '', '', ''], ['ACME', 'Bed king size', '200x180', '2', 'stuk']]);
  p.items = p.items.map(i => i.str === 'with oak legs and grey' ? { ...i, y: i.y + 18 } : i); // wrapped line sits 12 pt under its row
  const { sheet } = pdfToSheet([p]);
  const [table] = cols.detectTables(sheet).map(x => cols.classify(x, sheet));
  const rows = cols.extractRows(sheet, table);
  assert.equal(rows.length, 2); assert.match(rows[0].values.description || rows[0].values.code, /Sofa three seater with oak legs/);
});

test('a picture is attached to the row under it', () => {
  const rows = [['ACME', 'Sofa three seater', '220x95x85', '4', 'stuk'], ['ACME', 'Bed king size', '200x180', '2', 'stuk']];
  const pic = { x: 100, y: H - 160 - 10, w: 30, h: 20 }; // beside the second row (top 160)
  const { sheet, pictures } = pdfToSheet([page(rows, [pic])]);
  assert.equal(pictures.size, 1); assert.equal(sheet.images.length, 1);
  const [table] = cols.detectTables(sheet).map(x => cols.classify(x, sheet)), out = cols.extractRows(sheet, table);
  assert.equal(out[0].imageKey, undefined); assert.ok(out[1].imageKey);
});

test('a title line across the page does not glue the columns together', () => {
  const rows = [['ACME', 'Sofa three seater', '220x95x85', '4', 'stuk'], ['ACME', 'Bed king size', '200x180', '2', 'stuk']];
  const p = page(rows); p.items.push(t('PROFORMA INVOICE No. PI-9 for buyer Kapoor Interiors, order PO-5521', 40, 40), t('Buyer: Kapoor Interiors   Order: PO-5521   Date: 2027-01-05', 40, 60));
  const { sheet } = pdfToSheet([p]);
  assert.equal(sheet.cells[2].length, 5); // five columns, not one
  const [table] = cols.detectTables(sheet).map(x => cols.classify(x, sheet));
  assert.deepEqual(cols.extractRows(sheet, table).map(r => r.values.quantity), ['4', '2']);
});
