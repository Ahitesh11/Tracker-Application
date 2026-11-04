import type { WorkspaceData } from '@/services/workspace-api';

/** One thing that is wrong with a shipment or with one product in it. `key` is the English message (with {placeholders}); the screen translates it. */
export interface ShipmentIssue { severity: 'red' | 'amber'; key: string; params?: Record<string, string | number>; detail?: string }
export interface ShipmentRow {
  productId: string; name: string; specs: string; dimensions: string; customer: string; pi: string; vendor: string; unit: string;
  /** Units on the container list(s) of this shipment, units recorded as loaded into it, and units received in India (for a product spread over several shipments the receipt cannot be split, so `shared` is set). */
  listed: number; loaded: number; india: number; shared: boolean; others: string[]; issues: ShipmentIssue[];
}
export interface ShipmentReport { rows: ShipmentRow[]; issues: ShipmentIssue[]; customers: { name: string; products: number; units: number }[]; units: number; received: number; problems: number }

const days = (from: string, to: string) => Math.round((Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10)) - Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))) / 86400000);
const date = (value: string | undefined) => (value || '').slice(0, 10);

/** Everything about one shipment: which products are in it, how much of each, and what is wrong. Pure, so the same numbers appear on the card and in the detail. */
export function shipmentReport(data: Pick<WorkspaceData, 'shipments' | 'products' | 'activity' | 'drafts' | 'loadingLists' | 'today'>, id: string): ShipmentReport {
  const shipment = data.shipments.find(s => s.Shipment_ID === id);
  if (!shipment) return { rows: [], issues: [], customers: [], units: 0, received: 0, problems: 0 };
  const lists = data.loadingLists.filter(l => l.shipment === id && l.status !== 'Rejected');
  const loads = data.activity.filter(a => a.action === 'Container loading' && a.shipment === id);
  const arrived = shipment.Status === 'Arrived' || Boolean(shipment.Actual_Arrival_India);
  const ids = new Set([...loads.map(a => a.productId), ...lists.flatMap(l => l.lines.map(x => x.productId)).filter(Boolean), ...data.products.filter(p => p.shipment === id).map(p => p.id)]);

  const rows: ShipmentRow[] = [];
  for (const p of data.products) {
    if (!ids.has(p.id)) continue;
    const lines = lists.flatMap(l => l.lines.filter(x => x.productId === p.id).map(x => ({ line: x, list: l })));
    const listed = lines.reduce((sum, x) => sum + x.line.quantity, 0);
    const recorded = loads.filter(a => a.productId === p.id).reduce((sum, a) => sum + a.quantity, 0), loaded = recorded || (p.shipment === id ? p.loaded : 0);
    const others = [...new Set(data.activity.filter(a => a.productId === p.id && a.action === 'Container loading' && a.shipment && a.shipment !== id).map(a => a.shipment!))];
    const shared = others.length > 0, issues: ShipmentIssue[] = [];

    for (const { line } of lines) if (line.status !== 'Matched') issues.push({ severity: line.status === 'Unmatched' || line.status === 'Quantity issue' ? 'red' : 'amber', key: 'Container list line: {status}', params: { status: line.status }, detail: line.note || undefined });
    if (lines.some(x => x.list.status === 'Pending approval')) issues.push({ severity: 'amber', key: 'The container list is waiting for the controller’s approval' });
    else if (listed > 0 && loaded === 0) issues.push({ severity: 'amber', key: '{listed} are on the container list but nothing is recorded as loaded', params: { listed } });
    if (listed > 0 && loaded > 0 && listed !== loaded) issues.push({ severity: 'red', key: 'The container list says {listed} but {loaded} were loaded', params: { listed, loaded } });
    if (arrived && !shared && p.india < loaded) issues.push({ severity: 'red', key: p.india === 0 ? 'The shipment has arrived but nothing is received in India yet ({loaded} loaded)' : '{missing} missing in India: {loaded} loaded, {india} received', params: { missing: loaded - p.india, loaded, india: p.india } });
    if (!shared) for (const d of data.drafts.filter(x => x.productId === p.id && x.type === 'India receiving' && x.audit && (x.audit.status === 'Mismatch' || x.audit.status === 'Needs review') && !x.auditReview)) issues.push({ severity: d.audit!.status === 'Mismatch' ? 'red' : 'amber', key: 'AI audit of {document}: {status}', params: { document: d.document, status: d.audit!.status }, detail: d.audit!.summary });
    if (p.quarantined > 0) issues.push({ severity: 'amber', key: '{n} units in quarantine', params: { n: p.quarantined } });
    rows.push({ productId: p.id, name: p.name, specs: p.specs, dimensions: p.dimensions, customer: p.customer, pi: p.pi, vendor: p.vendor, unit: p.unit, listed, loaded, india: p.india, shared, others, issues });
  }
  rows.sort((a, b) => a.customer.localeCompare(b.customer) || a.pi.localeCompare(b.pi) || a.name.localeCompare(b.name));

  const issues: ShipmentIssue[] = [], dispatched = date(shipment.Actual_Dispatch_Date), expected = date(shipment.Expected_Arrival_India), actual = date(shipment.Actual_Arrival_India);
  if (!rows.length) issues.push({ severity: 'amber', key: 'No products are attached to this shipment yet' });
  if (shipment.Status === 'Planned' && (dispatched || actual)) issues.push({ severity: 'amber', key: 'The status is Planned, but a dispatch or arrival date is recorded: update the status' });
  if (dispatched && expected && expected < dispatched) issues.push({ severity: 'amber', key: 'The expected arrival is before the dispatch date' });
  if (dispatched && actual && actual < dispatched) issues.push({ severity: 'red', key: 'The arrival date is before the dispatch date' });
  if (!arrived && expected && expected < data.today) issues.push({ severity: 'red', key: 'Late: expected {n} days ago and not arrived', params: { n: days(expected, data.today) } });
  const unlisted = rows.filter(r => r.loaded > 0 && r.listed === 0);
  if (lists.length && unlisted.length) issues.push({ severity: 'amber', key: '{n} loaded products are not on any container list', params: { n: unlisted.length } });

  const customers = [...rows.reduce((map, r) => map.set(r.customer, { name: r.customer, products: (map.get(r.customer)?.products || 0) + 1, units: (map.get(r.customer)?.units || 0) + (r.loaded || r.listed) }), new Map<string, { name: string; products: number; units: number }>()).values()];
  return { rows, issues, customers, units: rows.reduce((s, r) => s + (r.loaded || r.listed), 0), received: rows.filter(r => !r.shared).reduce((s, r) => s + Math.min(r.india, r.loaded), 0), problems: issues.length + rows.reduce((s, r) => s + r.issues.length, 0) };
}
