import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/shipment-report.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { shipmentReport } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

const product = (id, over = {}) => ({ id, name: `P-${id}`, customer: 'Alok', pi: 'PI-1', vendor: 'V', specs: '', dimensions: '', unit: 'pcs', quarantined: 0, loaded: 0, india: 0, shipment: '', ...over });
const load = (productId, quantity, shipment = 'SHP-1') => ({ action: 'Container loading', productId, quantity, shipment });
const data = (over = {}) => ({ today: '2026-11-04', shipments: [{ Shipment_ID: 'SHP-1', Status: 'Arrived', Actual_Dispatch_Date: '2026-10-01', Expected_Arrival_India: '2026-10-20', Actual_Arrival_India: '2026-10-22' }], products: [], activity: [], drafts: [], loadingLists: [], ...over });

test('lists the products in a shipment and what is missing in India', () => {
  const d = data({ products: [product('a', { loaded: 10, india: 7, shipment: 'SHP-1' }), product('b', { loaded: 5, india: 5, shipment: 'SHP-1', customer: 'Mama' })], activity: [load('a', 10), load('b', 5)] });
  const r = shipmentReport(d, 'SHP-1');
  assert.deepEqual(r.rows.map(x => x.productId), ['a', 'b']);
  assert.equal(r.units, 15); assert.equal(r.received, 12);
  assert.deepEqual(r.rows[0].issues.map(i => i.params?.missing), [3]);
  assert.equal(r.rows[1].issues.length, 0);
  assert.deepEqual(r.customers.map(c => [c.name, c.units]), [['Alok', 10], ['Mama', 5]]);
});

test('container list differences, unmatched lines and unreviewed AI findings are problems', () => {
  const line = (productId, quantity, status = 'Matched') => ({ id: productId + quantity, productId, quantity, status, note: status === 'Matched' ? '' : 'check' });
  const d = data({
    products: [product('a', { loaded: 8, india: 8, shipment: 'SHP-1' })], activity: [load('a', 8)],
    loadingLists: [{ shipment: 'SHP-1', status: 'Approved', lines: [line('a', 10), line('', 4, 'Unmatched')] }],
    drafts: [{ productId: 'a', type: 'India receiving', document: 'REC-1', audit: { status: 'Mismatch', summary: 'Only 5 seen' } }],
  });
  const keys = shipmentReport(d, 'SHP-1').rows[0].issues.map(i => i.key);
  assert.ok(keys.includes('The container list says {listed} but {loaded} were loaded'));
  assert.ok(keys.includes('AI audit of {document}: {status}'));
  d.drafts[0].auditReview = { by: 'Ravi', note: 'ok' };
  assert.ok(!shipmentReport(d, 'SHP-1').rows[0].issues.some(i => i.key.startsWith('AI audit')));
});

test('shipment level mistakes: status against dates, lateness, empty shipment', () => {
  const planned = data({ shipments: [{ Shipment_ID: 'SHP-1', Status: 'Planned', Actual_Dispatch_Date: '2026-10-28', Expected_Arrival_India: '2026-10-29', Actual_Arrival_India: '2026-10-28' }] });
  const keys = shipmentReport(planned, 'SHP-1').issues.map(i => i.key);
  assert.ok(keys.includes('No products are attached to this shipment yet'));
  assert.ok(keys.some(k => k.startsWith('The status is Planned')));
  assert.ok(keys.some(k => k.startsWith('Late:')) === false); // it has an arrival date
  const late = data({ shipments: [{ Shipment_ID: 'SHP-1', Status: 'In Transit', Actual_Dispatch_Date: '2026-10-01', Expected_Arrival_India: '2026-11-01', Actual_Arrival_India: '' }] });
  assert.equal(shipmentReport(late, 'SHP-1').issues.find(i => i.key.startsWith('Late:')).params.n, 3);
});

test('a product spread over two shipments does not blame one of them for the India receipt', () => {
  const d = data({ products: [product('a', { loaded: 10, india: 4 })], activity: [load('a', 6), load('a', 4, 'SHP-2')] });
  const row = shipmentReport(d, 'SHP-1').rows[0];
  assert.equal(row.shared, true); assert.deepEqual(row.others, ['SHP-2']); assert.equal(row.issues.length, 0);
});
