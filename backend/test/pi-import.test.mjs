// PI import: unmapped source data is kept, duplicates are refused, corrections are recorded, verified values are protected,
// and confirmed column mappings are remembered. Through the real HTTP API with an in-memory Supabase stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultLeads } from '../dist/default-leads.js';

process.env.SUPABASE_URL = 'https://fake.supabase.co'; process.env.SUPABASE_ANON_KEY = 'k'; process.env.SUPABASE_RPC_SECRET = 's';
delete process.env.AUTH_PROVIDER; delete process.env.AUTH_USERS; delete process.env.OPENAI_API_KEY;
let state = null, revision = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const name = String(url).split('/rpc/')[1], args = JSON.parse(init.body), reply = (body) => new Response(JSON.stringify(body), { status: 200 });
  if (name === 'tracker_read') return reply(state && { ...state, revision });
  if (name === 'tracker_save') { revision += 1; state = structuredClone(args.p_state); return reply({ revision, newActivityIds: [] }); }
  return reply({ initialized: Boolean(state) });
};
const { app } = await import('../dist/app.js');
const server = app.listen(0); await new Promise(r => server.once('listening', r));
const api = `http://127.0.0.1:${server.address().port}/api`;
const send = async (path, body) => { const r = await realFetch(api + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actor: 'Tester', ...body }) }); return { status: r.status, body: await r.json() }; };
const get = async (path) => { const r = await realFetch(api + path); return { status: r.status, body: await r.json() }; };
const lead = defaultLeads[0], other = defaultLeads.find(l => l.category !== lead.category || l.subcategory !== lead.subcategory);
test.after(() => server.close());

const row = (name, extra = {}) => ({ vendor: 'ACME', name, dimensions: '200x90', specs: 'oak', quantity: 5, unit: 'pcs', category: lead.category, subcategory: lead.subcategory, required: '2027-06-01', ...extra });
const head = { pi: 'PI-X', order: 'O-X', customer: 'Cust' };

test('source columns that were not mapped are kept with the product, with the verified fields', async () => {
  const r = await send('/workspace/products/bulk', { ...head, importInfo: { file: 'supplier.xlsx', mapping: { 'Qty.': 'quantity', 'FOB Price': 'none', '品名': 'description' } }, rows: [
    row('Sofa SF-1', { source: { sheet: 'Sheet1', row: 7, extra: { 'FOB Price': 'USD 120', CBM: '0.8' } }, verified: ['vendor', 'name', 'quantity', 'bogus'], corrections: [{ field: 'vendor', from: 'acme ltd', to: 'ACME' }] }),
  ] });
  assert.equal(r.status, 201);
  const p = state.products.find(x => x.name === 'Sofa SF-1');
  assert.deepEqual(p.source.extra, { 'FOB Price': 'USD 120', CBM: '0.8' });
  assert.deepEqual(p.source.verified, ['vendor', 'name', 'quantity']); // only known fields
  assert.equal(p.source.file, 'supplier.xlsx'); assert.equal(p.source.row, 7);
  assert.ok(state.activity.some(a => a.action === 'Import values corrected' && a.productId === p.id));
  assert.ok(state.activity.some(a => a.action === 'Import mapping verified' && a.productId === ''));
});

test('a row that repeats an existing line is refused and nothing is imported; "import anyway" allows it', async () => {
  const before = state.products.length;
  const dup = await send('/workspace/products/bulk', { ...head, rows: [row('Chair CH-1'), row('Sofa SF-1')] });
  assert.equal(dup.status, 400); assert.match(dup.body.error, /row 2/); assert.match(dup.body.error, /Nothing was imported/);
  assert.equal(state.products.length, before); // atomic: the new Chair was not created either
  const inFile = await send('/workspace/products/bulk', { ...head, rows: [row('Table T-1'), row('table  t-1')] });
  assert.equal(inFile.status, 400); assert.match(inFile.body.error, /row 2/);
  const anyway = await send('/workspace/products/bulk', { ...head, rows: [row('Sofa SF-1', { allowDuplicate: true })] });
  assert.equal(anyway.status, 201);
  assert.equal(state.products.length, before + 1);
  const otherPi = await send('/workspace/products/bulk', { pi: 'PI-Y', order: 'O-Y', customer: 'Cust', rows: [row('Sofa SF-1')] });
  assert.equal(otherPi.status, 201); // the same product in another PI is a different line
});

test('mapping memory: the confirmed headings and the corrected values come back', async () => {
  const memory = (await get('/workspace/import-memory')).body;
  assert.equal(memory.columns['qty'].field, 'quantity');
  assert.equal(memory.columns['fob price'].field, 'none');
  assert.equal(memory.columns['品名'].field, 'description');
  assert.equal(memory.aliases.vendor['acmeltd'], 'ACME');
  assert.ok(memory.imports >= 1);
});

test('correcting after import: reason required, before/after recorded, verified values need a confirmation', async () => {
  const p = state.products.find(x => x.name === 'Sofa SF-1' && x.source.verified.length);
  const noReason = await send(`/workspace/products/${p.id}/correct`, { vendor: 'ACME Furniture' });
  assert.equal(noReason.status, 400);
  const locked = await send(`/workspace/products/${p.id}/correct`, { vendor: 'ACME Furniture', notes: 'full name' });
  assert.equal(locked.status, 400); assert.match(locked.body.error, /verified/); assert.equal(state.products.find(x => x.id === p.id).vendor, 'ACME');
  const done = await send(`/workspace/products/${p.id}/correct`, { vendor: 'ACME Furniture', notes: 'full name', confirmOverwrite: true });
  assert.equal(done.status, 200);
  assert.equal(state.products.find(x => x.id === p.id).vendor, 'ACME Furniture');
  const log = state.activity.find(a => a.action === 'Product details corrected' && a.productId === p.id);
  assert.deepEqual(JSON.parse(log.notes), { reason: 'full name', before: { vendor: 'ACME' }, after: { vendor: 'ACME Furniture' } });
  // a field nobody verified (unit was not in the verified list) changes without the confirmation
  const free = await send(`/workspace/products/${p.id}/correct`, { unit: 'SET', notes: 'sold as sets' });
  assert.equal(free.status, 200); assert.equal(state.products.find(x => x.id === p.id).unit, 'set');
  const nothing = await send(`/workspace/products/${p.id}/correct`, { unit: 'set', notes: 'again' });
  assert.equal(nothing.status, 400); assert.match(nothing.body.error, /Nothing was changed/);
});

test('correcting quantity, category and date follows the quantity and lead-time rules', async () => {
  const p = state.products.find(x => x.name === 'Chair CH-1') || state.products.find(x => x.pi === 'PI-Y');
  state.products.find(x => x.id === p.id).china = 3; // 3 already received in China
  const low = await send(`/workspace/products/${p.id}/correct`, { quantity: 2, notes: 'typo', confirmOverwrite: true });
  assert.equal(low.status, 400); assert.match(low.body.error, /already/);
  const bad = await send(`/workspace/products/${p.id}/correct`, { category: 'Nope', subcategory: 'Nope', notes: 'x', confirmOverwrite: true });
  assert.equal(bad.status, 400);
  const date = await send(`/workspace/products/${p.id}/correct`, { required: '2027-13-40', notes: 'x', confirmOverwrite: true });
  assert.equal(date.status, 400);
  const ok = await send(`/workspace/products/${p.id}/correct`, { quantity: 8, required: '2027-07-15', ...(other ? { category: other.category, subcategory: other.subcategory } : {}), notes: 'PI revised', confirmOverwrite: true });
  assert.equal(ok.status, 200);
  const after = state.products.find(x => x.id === p.id);
  assert.equal(after.quantity, 8); assert.equal(after.required, '2027-07-15');
  if (other) { assert.equal(after.category, other.category); assert.equal(after.subcategory, other.subcategory); }
});

test('the AI column mapping needs the OpenAI key and checks its input', async () => {
  assert.equal((await send('/assistant/map-columns', { columns: [] })).status, 400);
  const r = await send('/assistant/map-columns', { columns: [{ index: 0, heading: 'Qty', samples: ['1'] }] });
  assert.equal(r.status, 400); assert.match(r.body.error, /OPENAI_API_KEY/);
});
