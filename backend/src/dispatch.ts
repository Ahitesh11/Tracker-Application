import { must, today, type Product } from './operations.js';
import { rpc } from './supabase-rpc.js';

/** One product line of a dispatch note, copied at the moment of dispatch: later changes to the product never change an issued note. */
export interface DispatchLine { productId: string; name: string; pi: string; order: string; vendor: string; specs: string; dimensions: string; unit: string; quantity: number; availableBefore: number }
export interface Dispatch {
  id: string; at: string; date: string; customer: string; lines: DispatchLine[]; totalQuantity: number;
  transporter: string; vehicle: string; driver: string; phone: string; address: string; notes: string; createdBy: string; requestId?: string;
}
export interface DispatchInput { lines: { productId: string; quantity: number }[]; date: string; transporter: string; vehicle: string; driver: string; phone: string; address: string; notes: string; actor: string; requestId?: string }

/** Units that are in the India warehouse and not yet delivered. */
export const availableToDispatch = (p: Product) => p.india - p.delivered;

/** Builds the dispatch note of one customer. Every product must belong to that customer, be open, and have the quantity in stock in India. */
export function buildDispatch(products: Product[], input: DispatchInput, id: string, now = new Date()): Dispatch {
  must(input.lines.length >= 1 && input.lines.length <= 200, 'Select between 1 and 200 products.');
  must(new Set(input.lines.map(l => l.productId)).size === input.lines.length, 'A product is listed twice.');
  must(input.actor, 'Your name is required.');
  must(/^\d{4}-\d{2}-\d{2}$/.test(input.date) && input.date <= today(), 'Enter the dispatch date (not in the future).');
  const lines = input.lines.map((line, n) => {
    const p = products.find(x => x.id === line.productId);
    must(p, `Row ${n + 1}: product not found.`);
    must(!p.closed, `${p.name}: this product line is closed.`);
    const available = availableToDispatch(p);
    must(Number.isSafeInteger(line.quantity) && line.quantity >= 1, `${p.name}: quantity must be a whole number above zero.`);
    must(line.quantity <= available, `${p.name}: only ${Math.max(available, 0)} ${p.unit} are in the India warehouse, you entered ${line.quantity}.`);
    return { productId: p.id, name: p.name, pi: p.pi, order: p.order, vendor: p.vendor, specs: p.specs, dimensions: p.dimensions, unit: p.unit, quantity: line.quantity, availableBefore: available } satisfies DispatchLine;
  });
  const customers = new Set(lines.map(l => products.find(p => p.id === l.productId)!.customer));
  must(customers.size === 1, 'A dispatch note is for one customer. Select the products of one customer.');
  return { id, at: now.toISOString(), date: input.date, customer: [...customers][0], lines, totalQuantity: lines.reduce((n, l) => n + l.quantity, 0), transporter: input.transporter, vehicle: input.vehicle, driver: input.driver, phone: input.phone, address: input.address, notes: input.notes, createdBy: input.actor, requestId: input.requestId };
}

/** DSP-YYMMDD-001, 002, ... counted per dispatch date. */
export const nextDispatchId = (existing: Dispatch[], date: string, skip = 0) => {
  const prefix = `DSP-${date.slice(2).replaceAll('-', '')}-`, used = existing.filter(d => d.id.startsWith(prefix)).length;
  return `${prefix}${String(used + 1 + skip).padStart(3, '0')}`;
};

const call = <T>(name: string, args: Record<string, unknown>) => rpc<T>(name, args, 'dispatch.sql');
export const listDispatches = () => call<Dispatch[]>('tracker_dispatch_list', {});
export const saveDispatch = (dispatch: Dispatch) => call<null>('tracker_dispatch_save', { p_dispatch: dispatch });
