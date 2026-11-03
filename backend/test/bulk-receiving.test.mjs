// Bulk India receiving: one document and one set of photos, one pending draft per product for the quantity still on the way.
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
const base = `http://127.0.0.1:${server.address().port}/api/workspace`;
const call = async (path, body) => { const r = await realFetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actor: 'Tester', ...body }) }); return { status: r.status, body: await r.json() }; };
const lead = defaultLeads[0], photos = ['receiving/aaaa1111.jpg', 'receiving/bbbb2222.jpg'];
const product = (name) => call('/products', { pi: 'PI-1', order: 'O-1', customer: 'Cust', vendor: 'V', name, category: lead.category, subcategory: lead.subcategory, quantity: 10, required: '2027-12-01' });

test('bulk receiving posts every product for what is still on the way, in one step', async () => {
  for (const name of ['Sofa', 'Bed', 'Desk']) await product(name);
  const [sofa, bed, desk] = state.products;
  Object.assign(sofa, { china: 10, loaded: 10, india: 4 });   // 6 on the way
  Object.assign(bed, { china: 10, loaded: 8, india: 0 });     // 8 on the way
  Object.assign(desk, { china: 10, loaded: 5, india: 5 });    // nothing on the way
  const ids = [sofa.id, bed.id, desk.id], requestId = 'bulk-receive-0001';

  assert.equal((await call('/drafts/bulk', { ids, document: 'REC-1', photos: [] })).status, 400); // photos are required
  assert.equal((await call('/drafts/bulk', { ids, document: '', photos })).status, 400);          // so is a document

  const done = await call('/drafts/bulk', { ids, document: 'REC-1', photos, shipment: 'SHP-1', requestId });
  assert.equal(done.status, 201); assert.equal(done.body.bulk.created, 2);
  assert.deepEqual(done.body.bulk.skipped.map(s => s.id), [desk.id]);
  const india = id => state.products.find(x => x.id === id).india;
  assert.deepEqual([india(sofa.id), india(bed.id), india(desk.id)], [10, 8, 5]); // posted at once: no approval step
  const records = state.drafts.filter(d => d.type === 'India receiving');
  assert.deepEqual(records.map(d => [d.productId, d.quantity, d.status]).sort(), [[bed.id, 8, 'Approved'], [sofa.id, 6, 'Approved']].sort());
  assert.deepEqual(records[0].photos, photos); assert.equal(records[0].shipment, 'SHP-1');
  assert.equal(state.activity.filter(a => a.action === 'India receiving').length, 2); assert.deepEqual(state.activity.find(a => a.action === 'India receiving').photos, photos);

  // sending the same request again (double click) posts nothing new
  await call('/drafts/bulk', { ids, document: 'REC-1', photos, requestId });
  assert.deepEqual([india(sofa.id), india(bed.id)], [10, 8]); assert.equal(state.drafts.length, 2);
  // the same document again: nothing is left on the way, and the document is already posted
  const again = await call('/drafts/bulk', { ids, document: 'REC-1', photos });
  assert.equal(again.body.bulk.created, 0); assert.equal(again.body.bulk.skipped.length, 3);
});
test.after(() => server.close());
