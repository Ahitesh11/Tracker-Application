// Puts 5 simple DEMO products at every step of the journey, so each screen has pending work to try.
// Run from the backend folder (it reads backend/.env):   npm run build && node scripts/seed-demo-steps.mjs
//   --dry   shows what would be added and changes nothing
// Everything it adds sits in PIs named DEMO-STEP-01 ... DEMO-STEP-10 (customer "DEMO Customer"), and is skipped when it already exists.
// To remove it: supabase/cleanup.sql, block A, with these PI numbers.
import '../dist/config/env.js';
import { randomUUID } from 'node:crypto';
import { getState, commit, today, shift } from '../dist/operations.js';

const dry = process.argv.includes('--dry'), COUNT = 5, QUANTITY = 10, actor = 'Demo data';
const names = ['Sofa', 'Bed', 'Dining Table', 'Wardrobe', 'Coffee Table'];
const steps = [
  ['Awaiting measurement', p => p],
  ['Awaiting authorization', p => ({ ...p, measurementDate: shift(today(), -3), nextAction: 'Review specifications and authorize production' })],
  ['Awaiting production', p => ({ ...p, measurementDate: shift(today(), -6), authorization: 'Approved for Production', owner: 'China Controller', nextAction: 'Start production and send the proof photo' })],
  ['In production', p => ({ ...steps[2][1](p), startDate: shift(today(), -5), production: 'In Production', expectedCompletion: shift(today(), 10), nextAction: 'Monitor production completion' })],
  ['Ready at vendor', p => ({ ...steps[3][1](p), completionDate: shift(today(), -1), production: 'Production Completed', nextAction: 'Record the vendor call-out for the ready goods' })],
  ['Called out, not yet collected', p => ({ ...steps[4][1](p), calledOut: QUANTITY, calloutDate: shift(today(), -1), vendorCommitDate: shift(today(), 3), nextAction: 'Collect the called-out goods from the vendor and receive them in the China warehouse' })],
  ['China warehouse', p => ({ ...steps[5][1](p), china: QUANTITY, nextAction: 'Add these goods to a container loading list' })],
  ['Container loading', p => ({ ...steps[6][1](p), loaded: QUANTITY, shipment: 'DEMO-SHP-PLANNED', container: 'DEMO-CONT-1', nextAction: 'Dispatch the shipment' })],
  ['In transit', p => ({ ...steps[6][1](p), loaded: QUANTITY, shipment: 'DEMO-SHP-TRANSIT', container: 'DEMO-CONT-2', owner: 'India Controller', nextAction: 'Receive the goods in India' })],
  ['India warehouse', p => ({ ...steps[8][1](p), india: QUANTITY, nextAction: 'Deliver to the customer' })],
];

const s = await getState();
if (s.products.some(p => p.pi.startsWith('DEMO-STEP-'))) { console.log('DEMO-STEP products already exist. Nothing added.'); process.exit(0); }
const lead = s.leads.find(l => l.category === 'Furniture' && l.subcategory === 'Default') || s.leads[0];
const at = new Date().toISOString(), added = [];
for (const [index, [label, build]] of steps.entries()) {
  const pi = `DEMO-STEP-${String(index + 1).padStart(2, '0')}`;
  for (let n = 1; n <= COUNT; n++) {
    const id = `PRD-DEMO${String(index + 1).padStart(2, '0')}${n}`;
    const base = { id, pi, order: 'DEMO-ORDER', customer: 'DEMO Customer', vendor: 'DEMO Vendor', name: `DEMO ${names[n - 1]} (${label})`, specs: '', dimensions: '', category: lead.category, subcategory: lead.subcategory, quantity: QUANTITY, unit: 'pcs', authorization: 'Not Reviewed', production: 'Not Started', required: shift(today(), 120), originalRequired: shift(today(), 120), expectedCompletion: '', instructionDate: '', ackDate: '', startDate: '', completionDate: '', china: 0, loaded: 0, india: 0, delivered: 0, calledOut: 0, owner: 'India Controller', nextAction: 'Finalise measurement', deadline: shift(today(), 7), shipment: '', container: '', notes: 'Demo data for step testing', issues: [], calloutDate: '', vendorCommitDate: '', quarantined: 0, closed: '', closedBy: '', closedReason: '', measurementDate: '', hold: '', holdAt: '', holdBy: '', destination: '' };
    const p = build(base);
    s.products.push(p); added.push(p);
    const log = (action, quantity, document, extra = {}) => s.activity.unshift({ id: randomUUID(), productId: id, action, quantity, document, notes: 'Demo data', actor, at, source: 'Demo data', ...extra });
    log('Product created', QUANTITY, pi);
    if (p.calledOut) log('Record vendor call-out', p.calledOut, `${pi}-CALLOUT`);
    if (p.china) log('China receiving', p.china, `DEMO-CN-${id}`);
    if (p.loaded) log('Container loading', p.loaded, `DEMO-LD-${id}`, { shipment: p.shipment, container: p.container });
    if (p.india) log('India receiving', p.india, `DEMO-IN-${id}`, { shipment: p.shipment, container: p.container });
  }
}
// shipments for the "Container loading" (planned) and "In transit" steps
const shipment = (id, status, extra) => ({ Shipment_ID: id, Carrier: 'DEMO Carrier', Tracking_Ref: `${id}-TRK`, Status: status, Expected_Arrival_India: shift(today(), 25), Actual_Dispatch_Date: '', Actual_Arrival_India: '', Notes: 'Demo data', Confirmed_By: actor, ...extra });
for (const sh of [shipment('DEMO-SHP-PLANNED', 'Planned', {}), shipment('DEMO-SHP-TRANSIT', 'In Transit', { Actual_Dispatch_Date: shift(today(), -4) })]) if (!s.shipments.some(x => x.Shipment_ID === sh.Shipment_ID)) s.shipments.push(sh);
console.log(`${dry ? 'Would add' : 'Adding'} ${added.length} products (${COUNT} at each of ${steps.length} steps) and 2 shipments.`);
steps.forEach(([label], i) => console.log(`  DEMO-STEP-${String(i + 1).padStart(2, '0')}  ${label}`));
if (dry) process.exit(0);
await commit(s);
console.log('Done. Refresh the app. To remove: supabase/cleanup.sql, block A, PIs DEMO-STEP-01 to DEMO-STEP-10.');
