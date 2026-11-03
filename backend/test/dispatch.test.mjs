// Dispatch notes: one per customer, limited to what is in the India warehouse, numbered per day, never changed afterwards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultLeads } from '../dist/default-leads.js';
import { today } from '../dist/operations.js';

process.env.SUPABASE_URL = 'https://fake.supabase.co'; process.env.SUPABASE_ANON_KEY = 'k'; process.env.SUPABASE_RPC_SECRET = 's';
for (const key of ['AUTH_PROVIDER', 'AUTH_USERS', 'APP_USERS', 'OPENAI_API_KEY']) process.env[key] = '';
let state = null, revision = 0; const saved = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const name = String(url).split('/rpc/')[1], args = JSON.parse(init.body), json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (name === 'tracker_read') return json(state && { ...state, revision });
  if (name === 'tracker_save') { revision += 1; state = structuredClone(args.p_state); return json({ revision, newActivityIds: [] }); }
  if (name === 'tracker_dispatch_save') { if (saved.some(d => d.id === args.p_dispatch.id)) return json({ message: 'duplicate key value violates unique constraint' }, 409); saved.unshift(args.p_dispatch); return json(null); }
  if (name === 'tracker_dispatch_list') return json(structuredClone(saved));
  return json({ initialized: Boolean(state) });
};
const { app } = await import('../dist/app.js');
const server = app.listen(0); await new Promise(r => server.once('listening', r));
const root = `http://127.0.0.1:${server.address().port}/api`;
const call = async (path, body) => { const r = await realFetch(root + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actor: 'Tester', ...body }) }); return { status: r.status, body: await r.json() }; };
const lead = defaultLeads[0];
const product = (customer, name) => call('/workspace/products', { pi: `PI-${customer}`, order: 'O-1', customer, vendor: 'V', name, specs: 'Teak', category: lead.category, subcategory: lead.subcategory, quantity: 10, required: '2027-12-01' });

test('a dispatch note keeps what was dispatched, numbered per day', async () => {
  await product('Alpha', 'Sofa'); await product('Alpha', 'Bed'); await product('Beta', 'Desk');
  const [sofa, bed, desk] = state.products;
  Object.assign(sofa, { china: 10, loaded: 10, india: 6, delivered: 1 }); // 5 available
  Object.assign(bed, { china: 10, loaded: 10, india: 10 });                // 10 available
  Object.assign(desk, { china: 10, loaded: 10, india: 10 });
  const lines = [{ productId: sofa.id, quantity: 5 }, { productId: bed.id, quantity: 4 }];

  assert.equal((await call('/dispatches', { lines: [{ productId: sofa.id, quantity: 6 }] })).status, 400);                  // more than is in India
  assert.equal((await call('/dispatches', { lines: [{ productId: sofa.id, quantity: 1 }, { productId: desk.id, quantity: 1 }] })).status, 400); // two customers
  assert.equal((await call('/dispatches', { lines: [{ productId: sofa.id, quantity: 1 }, { productId: sofa.id, quantity: 1 }] })).status, 400); // listed twice

  const first = await call('/dispatches', { lines, transporter: 'Blue Dart', vehicle: 'MH12 AB 1234', requestId: 'dispatch-0001' });
  assert.equal(first.status, 201);
  const d = first.body.dispatch, day = today().slice(2).replaceAll('-', '');
  assert.equal(d.id, `DSP-${day}-001`); assert.equal(d.customer, 'Alpha'); assert.equal(d.totalQuantity, 9);
  assert.deepEqual(d.lines.map(l => [l.name, l.quantity, l.availableBefore]), [['Sofa', 5, 5], ['Bed', 4, 10]]);
  assert.equal(d.createdBy, 'Tester'); assert.equal(d.vehicle, 'MH12 AB 1234');
  assert.equal(sofa.delivered, 1); // a dispatch note does not move stock

  const again = await call('/dispatches', { lines, requestId: 'dispatch-0001' }); // double click: the same note, not a second one
  assert.equal(again.body.dispatch.id, d.id); assert.equal(saved.length, 1);
  assert.equal((await call('/dispatches', { lines: [{ productId: desk.id, quantity: 2 }] })).body.dispatch.id, `DSP-${day}-002`);

  sofa.name = 'Renamed sofa'; // later changes never alter an issued note
  const list = await (await realFetch(root + '/dispatches')).json();
  assert.deepEqual(list.dispatches.map(x => x.id), [`DSP-${day}-002`, `DSP-${day}-001`]); // newest first
  assert.equal(list.dispatches[1].lines[0].name, 'Sofa');

  bed.closed = today();
  assert.equal((await call('/dispatches', { lines: [{ productId: bed.id, quantity: 1 }] })).status, 400); // closed product
});
test.after(() => server.close());
