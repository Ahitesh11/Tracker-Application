import { Router } from 'express';
import { getState, must, today } from '../operations.js';
import { HttpError, integer, text } from '../http.js';
import { actorOf, requirePermission } from '../auth.js';
import { buildDispatch, listDispatches, nextDispatchId, saveDispatch } from '../dispatch.js';
export const dispatchRouter = Router();

dispatchRouter.get('/', async (_req, res) => res.json({ dispatches: await listDispatches() }));
// Issues one dispatch note for one customer. It does not move stock: deliveries are still recorded and approved as before.
dispatchRouter.post('/', async (req, res) => {
  requirePermission(req, 'movement.Customer delivery');
  const raw = req.body.lines;
  must(Array.isArray(raw) && raw.length >= 1 && raw.length <= 200, 'Select between 1 and 200 products.');
  const requestId = typeof req.body.requestId === 'string' && /^[\w-]{8,100}$/.test(req.body.requestId) ? req.body.requestId : undefined;
  const input = { lines: raw.map((l: Record<string, unknown>) => ({ productId: text(l.productId, 100), quantity: integer(l.quantity, 1, 1000000) })), date: text(req.body.date, 10) || today(), transporter: text(req.body.transporter, 200), vehicle: text(req.body.vehicle, 100), driver: text(req.body.driver, 100), phone: text(req.body.phone, 40), address: text(req.body.address, 500), notes: text(req.body.notes, 1000), actor: actorOf(req, req.body.actor), requestId };
  const existing = await listDispatches();
  // the same request sent twice (double click) answers with the note that was already issued
  const again = requestId && existing.find(d => d.requestId === requestId);
  if (again) { res.json({ dispatch: again }); return; }
  const s = await getState();
  for (let skip = 0; skip < 4; skip++) {
    const dispatch = buildDispatch(s.products, input, nextDispatchId(existing, input.date, skip));
    try { await saveDispatch(dispatch); res.status(201).json({ dispatch }); return; }
    catch (error) { if (!(error instanceof HttpError && error.status === 409)) throw error; } // someone issued the same number a moment ago: take the next one
  }
  throw new HttpError(409, 'Could not get a free dispatch number. Try again.');
});
