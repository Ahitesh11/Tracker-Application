// An AI audit that finds a problem raises an alert until somebody marks it as checked and says what was done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultLeads } from '../dist/default-leads.js';

process.env.SUPABASE_URL = 'https://fake.supabase.co'; process.env.SUPABASE_ANON_KEY = 'k'; process.env.SUPABASE_RPC_SECRET = 's';
for (const key of ['AUTH_PROVIDER', 'AUTH_USERS', 'APP_USERS', 'OPENAI_API_KEY']) process.env[key] = '';
let state = null, revision = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const name = String(url).split('/rpc/')[1], args = JSON.parse(init.body), json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (name === 'tracker_read') return json(state && { ...state, revision });
  if (name === 'tracker_save') { revision += 1; state = structuredClone(args.p_state); return json({ revision, newActivityIds: [] }); }
  return json({ initialized: Boolean(state) });
};
const { app } = await import('../dist/app.js');
const server = app.listen(0); await new Promise(r => server.once('listening', r));
const root = `http://127.0.0.1:${server.address().port}/api/workspace`;
const call = async (path, body) => { const r = await realFetch(root + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actor: 'Tester', ...body }) }); return { status: r.status, body: await r.json() }; };
const alerts = async () => (await (await realFetch(root)).json()).alerts.filter(a => /AI audit/.test(a.title));
const lead = defaultLeads[0], photo = 'receiving/aaaa1111.jpg';

test('a problem found by the AI stays an alert until it is checked', async () => {
  await call('/products', { pi: 'PI-1', order: 'O-1', customer: 'Cust', vendor: 'V', name: 'Sofa', category: lead.category, subcategory: lead.subcategory, quantity: 10, required: '2027-12-01' });
  Object.assign(state.products[0], { calledOut: 10, china: 10, loaded: 10 });
  assert.equal((await call('/drafts', { productId: state.products[0].id, type: 'India receiving', quantity: 5, document: 'REC-1', photos: [photo], notes: 'x' })).status, 201);
  assert.equal((await call('/drafts', { productId: state.products[0].id, type: 'India receiving', quantity: 5, document: 'REC-2', photos: [photo], notes: 'x' })).status, 201);
  const [first, second] = [state.drafts.find(d => d.document === 'REC-1'), state.drafts.find(d => d.document === 'REC-2')];
  const audit = (status) => ({ status, summary: 'Only 3 units are visible but 5 are being booked in.', findings: ['Only 3 units visible'], loadedSeen: 10, receivedSeen: 3, damageSeen: false, expectedQuantity: 5, shortfall: 2, model: 'm', at: new Date().toISOString() });
  first.audit = audit('Mismatch'); second.audit = audit('Match');

  const open = await alerts();
  assert.equal(open.length, 1); assert.equal(open[0].severity, 'Critical'); assert.match(open[0].detail, /REC-1/);

  assert.equal((await call(`/drafts/${first.id}/audit-review`, { note: '' })).status, 400);                 // what was done is required
  assert.equal((await call(`/drafts/${second.id}/audit-review`, { note: 'looked' })).status, 400);          // a Match needs no check
  const done = await call(`/drafts/${first.id}/audit-review`, { note: 'Counted again at the warehouse: 5 units are there' });
  assert.equal(done.status, 200);
  const saved = state.drafts.find(d => d.id === first.id);
  assert.equal(saved.auditReview.by, 'Tester'); assert.match(saved.auditReview.note, /Counted again/); assert.equal(saved.audit.status, 'Mismatch'); // the audit itself is not changed
  assert.ok(state.activity.some(a => a.action === 'AI audit reviewed' && a.document === 'REC-1'));
  assert.equal((await alerts()).length, 0);
  assert.equal((await call(`/drafts/${first.id}/audit-review`, { note: 'again' })).status, 400);            // only once
});
test.after(() => server.close());
