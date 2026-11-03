// End-to-end test: 50 products go through the whole journey through the real HTTP API, and a report says what each step updated.
// The database is an in-memory stand-in for Supabase (same functions, and the same constraints as supabase/schema.sql), so your real data is never touched.
// Run from the backend folder:   npm run build && node scripts/e2e-50.mjs [report.json]
import { writeFileSync } from 'node:fs';
import { defaultLeads } from '../dist/default-leads.js';
import { today, shift } from '../dist/operations.js';

process.env.SUPABASE_URL = 'https://fake.supabase.co'; process.env.SUPABASE_ANON_KEY = 'k'; process.env.SUPABASE_RPC_SECRET = 's';
// empty (not deleted) so that backend/.env cannot switch sign-in or the AI back on
for (const key of ['AUTH_PROVIDER', 'AUTH_USERS', 'APP_USERS', 'OPENAI_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) process.env[key] = '';

// ---- in-memory Supabase: revision check (HTTP 409) and the CHECK constraints of tracker_products ----
let state = null, revision = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const name = String(url).split('/rpc/')[1], args = JSON.parse(init.body), json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (name === 'tracker_read') return json(state && { ...state, revision });
  if (name === 'tracker_save') {
    if (args.p_expected_revision !== revision) return json({ message: 'CONFLICT: workspace changed' }, 409);
    for (const p of args.p_state.products) if (!(p.quantity > 0 && p.china >= 0 && p.china <= p.quantity && p.loaded >= 0 && p.loaded <= p.china && p.india >= 0 && p.india <= p.loaded && p.delivered >= 0 && p.delivered <= p.india)) return json({ message: `DB constraint violated for ${p.id}: ordered ${p.quantity}, China ${p.china}, loaded ${p.loaded}, India ${p.india}, delivered ${p.delivered}` }, 400);
    revision += 1; state = structuredClone(args.p_state); return json({ revision, newActivityIds: [] });
  }
  return json({ initialized: Boolean(state) });
};
const { app } = await import('../dist/app.js');
const server = app.listen(0); await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/api/workspace`;
const actor = 'E2E Tester', calls = { total: 0 };
const post = async (path, body = {}) => { calls.total++; const r = await realFetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actor, ...body }) }); return { status: r.status, body: await r.json() }; };

{ const w = await realFetch(base + '/'); if (!w.ok) throw new Error('warm-up failed: HTTP ' + w.status + ' ' + (await w.text())); } // the first read creates the empty workspace
// ---- report helpers: what changed in the data during one step ----
const report = [], negatives = [];
const countBy = (list, key) => list.reduce((m, x) => (m[x[key]] = (m[x[key]] || 0) + 1, m), {});
const snap = () => ({ products: new Map(state.products.map(p => [p.id, JSON.stringify(p)])), activity: state.activity.length, drafts: new Map(state.drafts.map(d => [d.id, d.status])), exceptions: new Map(state.exceptions.map(e => [e.Exception_ID, e.Status])), shipments: new Map(state.shipments.map(s => [s.Shipment_ID, s.Status])) });
async function step(name, how, fn) {
  const before = snap(), t0 = Date.now(), c0 = calls.total; let rejected = 0;
  const ok = async (res, label = '') => { if (res.status >= 400) { rejected++; throw new Error(`${name} ${label}: HTTP ${res.status} ${res.body.error}`); } return res; };
  await fn(ok);
  const after = snap(), fields = {}; let touched = 0;
  for (const [id, json] of after.products) { const old = before.products.get(id); if (old === json) continue; touched++; const a = old ? JSON.parse(old) : {}, b = JSON.parse(json); for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) fields[k] = (fields[k] || 0) + 1; }
  const events = countBy(state.activity.slice(0, after.activity - before.activity), 'action');
  const draftsNew = [...after.drafts].filter(([id]) => !before.drafts.has(id)).length, draftsApproved = [...after.drafts].filter(([id, s]) => s === 'Approved' && before.drafts.get(id) !== 'Approved').length;
  report.push({ step: name, how, calls: calls.total - c0, seconds: +((Date.now() - t0) / 1000).toFixed(1), productsTouched: touched, fieldsUpdated: fields, activityEvents: events, draftsCreated: draftsNew, draftsApproved, shipments: [...after.shipments].filter(([id, s]) => before.shipments.get(id) !== s).map(([id, s]) => `${id}: ${s}`), exceptions: [...after.exceptions].filter(([id, s]) => before.exceptions.get(id) !== s).length, rejected });
}
// a request that MUST be refused
async function refused(name, expected, res, match) { const good = res.status === expected && (!match || match.test(res.body.error || '')); negatives.push({ test: name, expected, got: res.status, message: res.body.error || '', pass: good }); }

// ---- the 50 products ----
const lead = defaultLeads.find(l => l.category === 'Furniture' && l.subcategory === 'Default') || defaultLeads[0];
const names = ['Sofa', 'Bed', 'Dining Table', 'Wardrobe', 'Coffee Table', 'Chair', 'Desk', 'Cabinet', 'Bench', 'Shelf'];
const group = n => (n <= 30 ? 'A' : n <= 40 ? 'B' : n <= 45 ? 'C' : 'D'); // A full, B in parts, C a return and a second delivery, then short-closed; D damaged goods removed, then short-closed
const items = Array.from({ length: 50 }, (_, i) => ({ n: i + 1, g: group(i + 1), pi: `TEST-E2E-${Math.floor(i / 10) + 1}`, name: `TEST ${names[i % 10]} ${String(i + 1).padStart(2, '0')}` }));
const photos = { product: ['product/e2e00001.jpg'], loading: ['loading/e2e00001.jpg'], receiving: ['receiving/e2e00001.jpg', 'receiving/e2e00002.jpg'] };
const find = n => state.products.find(p => p.name === items[n - 1].name);
const ids = list => list.map(i => find(i.n).id);
const pick = (...gs) => items.filter(i => gs.includes(i.g));
// a movement is checked and posted in one step: there is no approval
const draft = async (ok, i, type, quantity, document, extra = {}) => ok(await post('/drafts', { productId: find(i.n).id, type, quantity, document, notes: 'E2E', ...extra }), `${i.name} ${type}`);
// the quantity rules refuse a movement right away
async function approvalRefused(name, productId, type, quantity, document, match, extra = {}) { await refused(name, 400, await post('/drafts', { productId, type, quantity, document, notes: 'x', ...extra }), match); }
const bulk = async (ok, body) => { const r = await ok(await post('/products/bulk-update', body)); if (r.body.bulk.skipped.length) throw new Error(`${body.action}: ${r.body.bulk.skipped.length} skipped: ${r.body.bulk.skipped[0].error}`); };
const required = shift(today(), 120), shp = { A: ['TEST-SHP-1', 'TEST-CONT-1'], other: ['TEST-SHP-2', 'TEST-CONT-2'] };

// 1. products
await step('1. Create products', 'POST /products/bulk (5 PIs x 10 rows)', async ok => {
  for (let k = 1; k <= 5; k++) await ok(await post('/products/bulk', { pi: `TEST-E2E-${k}`, order: `TEST-ORDER-${k}`, customer: 'TEST Customer', required, rows: items.filter(i => i.pi === `TEST-E2E-${k}`).map(i => ({ vendor: 'TEST Vendor', name: i.name, category: lead.category, subcategory: lead.subcategory, quantity: 10, unit: 'pcs' })) }));
});
// negative checks on the first product
const first = find(1);
await refused('Authorize before measurement', 400, await post(`/products/${first.id}/update`, { action: 'Authorize production', notes: 'x' }), /measurement/i);
await refused('Start production without a proof photo', 400, await post(`/products/${first.id}/update`, { action: 'Start production', notes: 'x', photos: [] }), /photo/i);
await refused('Same PI for another customer', 400, await post('/products', { pi: 'TEST-E2E-1', order: 'OTHER', customer: 'Someone else', vendor: 'V', name: 'x', category: lead.category, subcategory: lead.subcategory, quantity: 1, required }), /already belongs/i);

// 2. production
const all = items.map(i => find(i.n).id);
await step('2a. Finalise measurement', 'POST /products/bulk-update (50 ids)', async ok => { await bulk(ok, { action: 'Finalise measurement', ids: all, notes: 'E2E measurement', date: today() }); });
await step('2b. Authorize production', 'POST /products/bulk-update (50 ids)', async ok => { await bulk(ok, { action: 'Authorize production', ids: all, notes: 'E2E authorize' }); });
await step('2c. Start production (with proof photo)', 'POST /products/bulk-update (50 ids)', async ok => { await bulk(ok, { action: 'Start production', ids: all, notes: 'E2E start', date: today(), photos: photos.product }); });
await step('2d. Complete production (with proof photo)', 'POST /products/bulk-update (50 ids)', async ok => { await bulk(ok, { action: 'Complete production', ids: all, notes: 'E2E complete', date: today(), photos: photos.product }); });

// 3. vendor call-out (B in two parts)
await refused('Call-out larger than the order', 400, await post(`/products/${first.id}/update`, { action: 'Record vendor call-out', quantity: 11, notes: 'x' }), /exceeds/i);
await step('3. Vendor call-out', 'POST /products/:id/update (A, C, D: 10 once; B: 6 then 4)', async ok => {
  for (const i of items) for (const q of i.g === 'B' ? [6, 4] : [10]) await ok(await post(`/products/${find(i.n).id}/update`, { action: 'Record vendor call-out', quantity: q, vendorCommitDate: shift(today(), 3), notes: 'E2E call-out' }), i.name);
});

// 4. China warehouse
await step('4. China receiving (posted at once)', 'POST /drafts (A, D: 10; B: 6 + 4; C: 8)', async ok => {
  for (const i of items) for (const [k, q] of (i.g === 'B' ? [6, 4] : i.g === 'C' ? [8] : [10]).entries()) await draft(ok, i, 'China receiving', q, `E2E-CN-${i.n}-${k + 1}`);
});
await approvalRefused('Receive more than was called out', first.id, 'China receiving', 1, 'E2E-CN-OVER', /called-out|exceeds/i);
await refused('Same receipt document twice', 400, await post('/drafts', { productId: first.id, type: 'China receiving', quantity: 1, document: 'E2E-CN-1-1', notes: 'x' }), /already/i);

// 5. exceptions on D: damaged units are quarantined, then removed from stock
await step('5. Exception: damage, quarantine, resolve (D)', 'POST /exceptions + /exceptions/:id/resolve', async ok => {
  for (const i of pick('D')) {
    const p = find(i.n); await ok(await post('/exceptions', { productId: p.id, type: 'Damage', description: 'Two units broken on receipt', quarantine: true, quantity: 2, owner: 'China Controller', deadline: shift(today(), 3) }), i.name);
    const e = state.exceptions.find(e => e.Product_ID === p.id && e.Status === 'Open'); if (i.n === 46) await refused('Close with an open exception', 400, await post(`/products/${p.id}/update`, { action: 'Close product line', notes: 'x', shortClose: true }), /exception/i);
    await ok(await post(`/exceptions/${e.Exception_ID}/resolve`, { notes: 'Replacement not needed; 2 units written off', disposition: 'Remove from stock' }), i.name);
  }
});

// 6. shipments and container loading
await step('6a. Create shipments', 'POST /shipments (2 shipments, planned)', async ok => {
  for (const [id] of [shp.A, shp.other]) await ok(await post('/shipments', { id, carrier: 'TEST Carrier', tracking: `${id}-TRK`, status: 'Planned', expectedArrival: shift(today(), 25), notes: 'E2E planned' }), id);
});
await step('6b. Container loading (with photo)', 'POST /drafts (A: 10; B: 6 + 4; C: 8; D: 8)', async ok => {
  for (const i of items) { const [sh, ct] = i.g === 'A' ? shp.A : shp.other; for (const [k, q] of (i.g === 'B' ? [6, 4] : i.g === 'C' || i.g === 'D' ? [8] : [10]).entries()) await draft(ok, i, 'Container loading', q, `E2E-LD-${i.n}-${k + 1}`, { shipment: sh, container: ct, photos: photos.loading }); }
});
await refused('Load without a photo', 400, await post('/drafts', { productId: first.id, type: 'Container loading', quantity: 1, document: 'E2E-LD-NOPHOTO', shipment: 'S', container: 'C', notes: 'x' }), /photo/i);
await step('6c. Shipments dispatched, then arrived', 'POST /shipments (In Transit, Arrived)', async ok => {
  for (const [id] of [shp.A, shp.other]) { await ok(await post('/shipments', { id, carrier: 'TEST Carrier', tracking: `${id}-TRK`, status: 'In Transit', actualDispatch: today(), notes: 'E2E dispatched' }), id); await ok(await post('/shipments', { id, carrier: 'TEST Carrier', tracking: `${id}-TRK`, status: 'Arrived', actualDispatch: today(), actualArrival: today(), notes: 'E2E arrived' }), id); }
});

// 7. India receiving: A in one bulk action with shared photos; the rest as single drafts
await step('7a. India receiving, bulk (A, 30 products)', 'POST /drafts/bulk (shared document and photos, 30 products in one call)', async ok => {
  await ok(await post('/drafts/bulk', { ids: ids(pick('A')), document: 'E2E-IN-BULK', photos: photos.receiving, shipment: shp.A[0], container: shp.A[1], notes: 'E2E bulk receiving', requestId: 'e2e-bulk-in-0001' }));
});
await refused('Bulk receiving sent twice (same request key)', 200, await post('/drafts/bulk', { ids: ids(pick('A')), document: 'E2E-IN-BULK', photos: photos.receiving, requestId: 'e2e-bulk-in-0001' }), null);
await step('7b. India receiving, single (B: 7 + 3, C: 8, D: 8)', 'POST /drafts (with photos)', async ok => {
  for (const i of pick('B', 'C', 'D')) for (const [k, q] of (i.g === 'B' ? [7, 3] : [8]).entries()) await draft(ok, i, 'India receiving', q, `E2E-IN-${i.n}-${k + 1}`, { photos: photos.receiving });
});
await approvalRefused('India receipt above what was loaded', find(31).id, 'India receiving', 1, 'E2E-IN-OVER', /exceeds|loaded/i, { photos: photos.receiving });

// 8. customer delivery and a return
await step('8a. Customer delivery (with photo)', 'POST /drafts (A, B: 10; C, D: 8)', async ok => {
  for (const i of items) await draft(ok, i, 'Customer delivery', i.g === 'C' || i.g === 'D' ? 8 : 10, `E2E-DL-${i.n}`, { photos: photos.receiving });
});
await step('8b. Customer return and second delivery (C, 1 unit)', 'POST /drafts (return, then deliver again)', async ok => { for (const i of pick('C')) { await draft(ok, i, 'Customer return', 1, `E2E-RT-${i.n}`); await draft(ok, i, 'Customer delivery', 1, `E2E-DL2-${i.n}`, { photos: photos.receiving }); } });

// 9. close the product lines
await refused('Close with an undelivered balance, without "short close"', 400, await post(`/products/${find(41).id}/update`, { action: 'Close product line', notes: 'x' }), /never delivered|remaining balance/i);
await step('9. Close product lines', 'POST /products/:id/update (A, B: in full; C, D: short close with a reason)', async ok => {
  for (const i of items) await ok(await post(`/products/${find(i.n).id}/update`, { action: 'Close product line', shortClose: i.g === 'C' || i.g === 'D', notes: i.g === 'C' ? 'One unit was returned and delivered again, customer accepts 8' : i.g === 'D' ? 'Two units damaged and written off' : 'E2E closed in full' }), i.name);
});
await refused('Movement on a closed product', 400, await post('/drafts', { productId: find(1).id, type: 'Customer delivery', quantity: 1, document: 'E2E-AFTER-CLOSE', photos: photos.receiving, notes: 'x' }), /closed/i);
await step('10. Reopen and close again (Management)', 'POST /products/:id/update (Reopen, then Close)', async ok => { const id = find(1).id; await ok(await post(`/products/${id}/update`, { action: 'Reopen product line', notes: 'E2E reopen' })); await ok(await post(`/products/${id}/update`, { action: 'Close product line', notes: 'E2E closed again' })); });
await refused('Stale screen (old revision) is refused', 409, await post('/drafts', { revision: 1, productId: find(1).id, type: 'Customer delivery', quantity: 1, document: 'E2E-STALE', notes: 'x' }), null);

// ---- final checks on every product ----
const mine = state.products.filter(p => p.name.startsWith('TEST '));
const problems = [];
for (const i of items) {
  const p = find(i.n), expected = { A: 10, B: 10, C: 8, D: 8 }[i.g];
  const events = state.activity.filter(a => a.productId === p.id).map(a => a.action);
  if (!p.closed) problems.push(`${p.name} is not closed`);
  if (!(p.china === p.loaded && p.loaded === p.india && p.india === p.delivered && p.delivered === expected && p.quarantined === 0)) problems.push(`${p.name}: China ${p.china}, loaded ${p.loaded}, India ${p.india}, delivered ${p.delivered}, expected ${expected}`);
  for (const need of ['Product created', 'Finalise measurement', 'Authorize production', 'Start production', 'Complete production', 'Record vendor call-out', 'China receiving', 'Container loading', 'India receiving', 'Customer delivery', 'Close product line']) if (!events.includes(need)) problems.push(`${p.name}: no "${need}" in the activity log`);
}
if (state.drafts.some(d => d.status === 'Pending')) problems.push('pending drafts are left');
if (state.drafts.filter(d => d.document === 'E2E-IN-BULK').length !== 30) problems.push('bulk receiving sent twice created ' + state.drafts.filter(d => d.document === 'E2E-IN-BULK').length + ' drafts instead of 30');
if (state.exceptions.some(e => e.Status === 'Open')) problems.push('open exceptions are left');
const summary = { products: mine.length, calls: calls.total, closed: mine.filter(p => p.closed).length, shortClosed: mine.filter(p => /Short-closed/.test(p.closedReason)).length, deliveredUnits: mine.reduce((n, p) => n + p.delivered, 0), activityEvents: state.activity.length, drafts: countBy(state.drafts, 'status'), negativePassed: negatives.filter(n => n.pass).length, negativeTotal: negatives.length, problems };

console.log(JSON.stringify({ summary, report, negatives }, null, 1));
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ summary, report, negatives }, null, 1));
server.close();
process.exit(problems.length || negatives.some(n => !n.pass) ? 1 : 0);
