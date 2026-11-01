import { Router } from 'express';
import { getState, must } from '../operations.js';
import { HttpError, integer, text } from '../http.js';
import { actorOf, requirePermission } from '../auth.js';
import { uploadPhoto } from '../evidence.js';
import { aiReadBox, judgeBox, openaiModel, readBoxChecks, readContainerLists, saveBoxChecks, saveContainerLists, summarizePi, validContainerId, idKey, type BoxCheck, type ContainerList } from '../box-audit.js';
export const boxAuditRouter = Router();

const piOf = (value: unknown) => { const pi = text(value, 100); must(pi, 'Choose the PI first.'); return pi; };
const listsOf = async (pi: string) => (await readContainerLists()).filter(l => l.pi === pi);

boxAuditRouter.get('/lists', async (req, res) => res.json({ lists: await listsOf(piOf(req.query.pi)) }));
// The container lists of one PI are saved together, so a corrected list replaces the old one.
boxAuditRouter.post('/lists', async (req, res) => {
  requirePermission(req, 'shipment.manage');
  const pi = piOf(req.body.pi), raw = req.body.lists;
  must(Array.isArray(raw) && raw.length > 0 && raw.length <= 500, 'Send between 1 and 500 container lists.');
  const seen = new Set<string>(), lists: ContainerList[] = raw.map((l: Record<string, unknown>) => {
    const containerId = text(l.containerId, 80);
    must(validContainerId(containerId), `"${containerId}" is not a container ID. Use the form Supplier-Number, for example Rahul-6.`);
    must(!seen.has(idKey(containerId)), `${containerId} appears twice.`); seen.add(idKey(containerId));
    const lines = Array.isArray(l.lines) ? l.lines.map((x: Record<string, unknown>) => ({ material: text(x.material, 200), quantity: integer(x.quantity, 1, 1000000) })) : [];
    must(lines.length > 0 && lines.every(x => x.material), `${containerId} needs at least one material with a quantity.`);
    return { containerId, pi, supplier: text(l.supplier, 100) || containerId.replace(/\s*-\s*\d+$/, ''), lines };
  });
  const others = (await readContainerLists()).filter(l => l.pi !== pi && seen.has(idKey(l.containerId)));
  must(!others.length, `${others[0]?.containerId} already belongs to PI ${others[0]?.pi}.`);
  await saveContainerLists(pi, lists);
  res.status(201).json({ lists });
});

// One box photo per request (the screen shrinks it first and sends many in parallel), so a run of 1000+ boxes works on serverless too.
boxAuditRouter.post('/check', async (req, res) => {
  requirePermission(req, 'movement.India receiving');
  const pi = piOf(req.body.pi), boxNo = text(req.body.boxNo, 40), actor = actorOf(req, req.body.actor);
  must(/^[\w.-]{1,40}$/.test(boxNo), 'Give the box a number such as 17.');
  const lists = await listsOf(pi); must(lists.length > 0, `No container lists are saved for PI ${pi} yet.`);
  const image = req.body.image;
  const photo = await uploadPhoto('box', image), read = await aiReadBox(image), verdict = judgeBox(read, lists, pi);
  const check: BoxCheck = { id: `${pi}:${boxNo}`, pi, boxNo, photo, containerRead: read.containerId, materialSeen: read.material, quantitySeen: read.quantity, expectedMaterial: verdict.expectedMaterial, lineIndex: verdict.lineIndex, status: verdict.status, remarks: verdict.remarks, model: openaiModel(), at: new Date().toISOString(), checkedBy: actor };
  await saveBoxChecks([check]);
  res.status(201).json({ check });
});

boxAuditRouter.get('/summary', async (req, res) => {
  const pi = piOf(req.query.pi), s = await getState();
  const items = s.products.filter(p => p.pi === pi).map(p => ({ name: p.name, quantity: p.quantity }));
  if (!items.length) throw new HttpError(404, `PI ${pi} has no product lines.`);
  const [lists, checks] = await Promise.all([listsOf(pi), readBoxChecks(pi)]);
  res.json({ pi, lists: lists.map(l => ({ containerId: l.containerId, lines: l.lines.length })), checks, summary: summarizePi(items, lists, checks) });
});
