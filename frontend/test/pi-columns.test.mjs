// Dynamic PI reading: no fixed column names, positions or header rows. Tables, columns, merged cells, source data and flags.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const bundle = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/pi-columns.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral' });
const { detectTables, classify, extractRows, documentFields, applySuggestions, missingColumns, mappingToLearn, lineKey, alias } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const sheet = (cells, merges = [], images = []) => ({ name: 'S', cells, merges, images });
const read = (s, memory) => detectTables(s).map(t => classify(t, s, memory));
const fields = t => Object.fromEntries(t.columns.map(c => [c.heading || `col${c.index}`, c.field]));

test('a Chinese layout with an info block, a two-line header, a merged vendor and a total row', () => {
  const s = sheet([
    ['形式发票 PI', '', '', '', '', '', ''],
    ['PI No: PI-2027-01', '', 'Customer: 张三家具', '', '', '', ''],
    [],
    ['供应商', '序号', '型号', '品名', '数量', '单位', '单价'],
    ['ACME', '1', 'SF-100', '沙发 Sofa', '10', '套', '120'],
    ['', '2', 'BD-200', '床 Bed', '2+3', '套', '300'],
    ['', '', '', '', '', '', ''],
    ['', '', '合计', '', '15', '', ''],
  ], [[4, 0, 5, 0]]);
  const [t] = read(s);
  assert.equal(t.headerRow, 3);
  assert.deepEqual(fields(t), { 供应商: 'vendor', 序号: 'none', 型号: 'code', 品名: 'description', 数量: 'quantity', 单位: 'unit', 单价: 'none' });
  const rows = extractRows(s, t);
  assert.equal(rows.length, 2); // the total row is not a product
  assert.equal(rows[1].values.vendor, 'ACME'); // merged cell covers both rows
  assert.equal(rows[0].values.unit, 'set');
  assert.deepEqual(rows[0].extra, { 序号: '1', 单价: '120' }); // not mapped, not lost
  assert.equal(rows[1].flags.quantity.level, 'uncertain'); assert.equal(rows[1].values.quantity, '5');
  assert.equal(documentFields(s, t).pi, 'PI-2027-01');
});

test('unknown headings in another language are guessed from the cells and flagged as low confidence', () => {
  const s = sheet([
    ['Posten', 'Bezeichnung', 'Stk', 'Maße', 'Termin'],
    ['1', 'Eichentisch mit Schublade und Ablage', '4', '120x60x75', '2027-05-01'],
    ['2', 'Stuhl aus Buche, gepolstert, grau', '16', '45x45x90', '2027-05-01'],
    ['3', 'Regal aus Holz mit vier Böden', '3', '80x30x180', '2027-05-15'],
  ]);
  const [t] = read(s), f = fields(t);
  assert.equal(f.Posten, 'none'); assert.equal(f.Stk, 'quantity'); assert.equal(f.Maße, 'size'); assert.equal(f.Termin, 'required');
  assert.equal(f.Bezeichnung, 'description');
  const qty = t.columns.find(c => c.field === 'quantity'); assert.ok(qty.confidence < 0.8 && qty.basis === 'content'); // not presented as certain
});

test('two tables in one sheet are both found, each with its own columns', () => {
  const s = sheet([
    ['Item', 'Qty', 'Colour'], ['Sofa', '2', 'Grey'], ['Bed', '1', 'White'], [], [],
    ['Model', 'Description', 'Quantity', 'Unit'], ['A1', 'Table', '5', 'pcs'], ['A2', 'Chair', '20', 'pcs'],
  ]);
  const tables = read(s);
  assert.equal(tables.length, 2);
  assert.deepEqual(tables.map(t => t.dataRows.length), [2, 2]);
  assert.equal(fields(tables[0]).Colour, 'colour'); assert.equal(fields(tables[1]).Unit, 'unit');
});

test('a mapping people confirmed earlier wins over the heading guess, and "not a product field" is remembered too', () => {
  const s = sheet([['Ref', 'Goods', 'Pcs', 'Weight'], ['X1', 'Sofa', '4', '30'], ['X2', 'Bed', '6', '45']]);
  const memory = { columns: { goods: { field: 'description', count: 2 }, ref: { field: 'code', count: 1 }, weight: { field: 'none', count: 1 } }, aliases: {}, imports: 3 };
  const [t] = read(s, memory);
  assert.equal(fields(t).Goods, 'description'); assert.equal(fields(t).Ref, 'code');
  assert.equal(t.columns.find(c => c.heading === 'Goods').basis, 'learned');
  assert.deepEqual(mappingToLearn([t]).Goods, 'description');
});

test('a person can change a mapping and the rows follow; a field is never given to two columns', () => {
  const s = sheet([['Name', 'Name 2', 'Qty'], ['Sofa', 'Sofá', '3'], ['Bed', 'Cama', '4']]);
  let [t] = read(s);
  assert.equal(t.columns.filter(c => c.field === 'code' || c.field === 'description').length >= 1, true);
  t = { ...t, columns: t.columns.map(c => c.heading === 'Name 2' ? { ...c, field: 'description', basis: 'manual', confidence: 1 } : c.heading === 'Name' ? { ...c, field: 'code', basis: 'manual', confidence: 1 } : c) };
  const rows = extractRows(s, t);
  assert.equal(rows[0].values.description, 'Sofá'); assert.equal(rows[0].values.code, 'Sofa');
  assert.deepEqual(missingColumns(t), []);
});

test('nothing is assumed: missing quantity, unit, date and vendor are flagged and left empty', () => {
  const s = sheet([['Description', 'Qty', 'Colour'], ['Sofa', '', 'Grey'], ['Bed', 'TBD', 'Red'], ['Desk', '7', 'Blue']]);
  const [t] = read(s), rows = extractRows(s, t);
  assert.equal(rows[0].values.quantity, ''); assert.equal(rows[0].flags.quantity.level, 'missing');
  assert.equal(rows[1].values.quantity, ''); assert.equal(rows[1].flags.quantity.level, 'missing');
  assert.equal(rows[2].values.quantity, '7'); assert.equal(rows[2].flags.quantity, undefined);
  for (const r of rows) { assert.equal(r.values.unit, undefined); assert.equal(r.flags.unit.level, 'missing'); assert.equal(r.flags.vendor.level, 'missing'); assert.equal(r.flags.required.level, 'missing'); }
});

test('an empty vendor cell that is not merged is flagged, not silently filled', () => {
  const s = sheet([['Vendor', 'Description', 'Qty'], ['ACME', 'Sofa', '1'], ['', 'Bed', '2'], ['Beta', 'Desk', '3']]);
  const [t] = read(s), rows = extractRows(s, t);
  assert.equal(rows[1].values.vendor, 'ACME'); assert.equal(rows[1].flags.vendor.level, 'uncertain');
  assert.equal(rows[2].flags.vendor, undefined);
});

test('a repeated header on a new page and a section title do not become products', () => {
  const s = sheet([['Description', 'Qty', 'Colour'], ['BEDROOM'], ['Bed', '2', 'Grey'], ['Description', 'Qty', 'Colour'], ['Chair', '8', 'Red']]);
  const [t] = read(s), rows = extractRows(s, t);
  assert.deepEqual(rows.map(r => r.values.description), ['Bed', 'Chair']);
});

test('the AI suggestion only fills columns the app was unsure about', () => {
  const s = sheet([['Alpha', 'Beta', 'Qty'], ['Sofa set deluxe model grand', 'ZX-1', '4'], ['Bed frame solid oak large', 'ZX-2', '6']]);
  let [t] = read(s);
  t = applySuggestions(t, [{ index: 0, field: 'description', confidence: 'High' }, { index: 1, field: 'code', confidence: 'Medium' }, { index: 2, field: 'colour', confidence: 'High' }]);
  assert.equal(t.columns[2].field, 'quantity'); // the heading was sure; the AI does not override it
  assert.equal(t.columns[0].field, 'description'); assert.equal(t.columns[0].basis, 'ai');
});

test('line identity and learned value aliases', () => {
  assert.equal(lineKey({ pi: 'PI-1', vendor: 'ACME', name: 'Sofa SF-100', dimensions: '200x90', specs: 'Oak' }), lineKey({ pi: 'pi 1', vendor: 'acme', name: 'sofa  sf100', dimensions: '200X90', specs: 'oak' }));
  assert.equal(alias({ columns: {}, aliases: { vendor: { acmeltd: 'ACME' } }, imports: 1 }, 'vendor', 'ACME Ltd.'), 'ACME');
});

test('a sparse real-world sheet: heading in row 1, merged vendor, empty code and photo cells, wrapped cells', () => {
  const s = sheet([
    ['AHUJA VILLA', 'No.', 'Product name 型号', 'pictures 图片', 'Description 英文品名', 'Size L*W*H', 'material 材质', '颜色Colour', 'Unit 单位', 'Qty 数量', 'CBM立方米', 'Remark 备注'],
    ['AIIURE', '1', '', '', '1.KITCHEN', '', '', '', 'PCS', '1', '', ''],
    ['', '', '', '', '2.KITCHEN', '', '', '', 'PCS', '1', '', ''],
    ['MANINLEE', '2', 'MD', '', 'MAIN DOOR', '1200*3600*225', '1.material', '', 'PCS', '3', '', ''],
    ['BBORR', '3', 'JQS-2409', '', '沙发', '按展厅尺寸', '', '布艺', 'PCS', '1', '', ''],
  ]);
  const tables = read(s);
  assert.equal(tables.length, 1); assert.equal(tables[0].headerRow, 0); assert.equal(tables[0].dataRows.length, 4);
  const f = fields(tables[0]);
  assert.equal(f['Qty 数量'], 'quantity'); assert.equal(f['Unit 单位'], 'unit'); assert.equal(f['Description 英文品名'], 'description'); assert.equal(f['Size L*W*H'], 'size');
});

test('PI number, order and buyer are found in free text, also when they share one line', () => {
  const s = sheet([['PROFORMA INVOICE  No. PI-TEXT-9', '', ''], ['Buyer: Kapoor Interiors   Order: PO-5521', '', ''], ['Item', 'Qty', 'Colour'], ['Sofa', '2', 'Grey'], ['Bed', '1', 'Red']]);
  const [t] = read(s), d = documentFields(s, t);
  assert.deepEqual([d.pi, d.order, d.customer], ['PI-TEXT-9', 'PO-5521', 'Kapoor Interiors']);
});

test('a weak guess of one column never takes a field from the column that fits it; a loading date is not the delivery date', () => {
  const head = ['Aman', 'Item', 'Description', 'Qty', 'Remark', 'Remark', 'LOADED DATE', 'Delivery'];
  const row = (vendor, name, qty, date, delivery) => [vendor, name, 'Chair ' + name, qty, 'check', 'qty wrong', date, delivery];
  const s = sheet([head, row('ACME 工厂', 'A1', '4', '2027-02-01', '2027-03-01'), row('', 'A2', '2', '2027-02-02', '2027-03-02'), row('', 'A3', '8', '2027-02-02', '2027-03-02'), row('Beta Wood', 'B1', '1', '2027-02-03', '2027-03-03')], [[1, 0, 3, 0]]);
  const [t] = read(s);
  const by = i => t.columns.find(c => c.index === i).field;
  assert.equal(by(0), 'vendor'); // the merged names, not the repeated "qty wrong" note
  assert.equal(by(5), 'none'); assert.equal(by(6), 'none'); // loading date stays source data
  assert.equal(by(7), 'required');
  const rows = extractRows(s, t);
  assert.equal(rows[0].values.required, '2027-03-01'); assert.equal(rows[0].extra['LOADED DATE'], '2027-02-01');
});

test('a delivery date in the past is flagged for a check, not changed', () => {
  const s = sheet([['Item', 'Description', 'Qty', 'Delivery date'], ['A1', 'Chair oak', '4', '2020-01-05'], ['A2', 'Table oak', '2', '2090-01-05'], ['A3', 'Bed oak', '1', '2090-01-06']]);
  const rows = extractRows(s, read(s)[0]);
  assert.equal(rows[0].values.required, '2020-01-05'); assert.equal(rows[0].flags.required.level, 'uncertain');
  assert.equal(rows[1].flags.required, undefined);
});
