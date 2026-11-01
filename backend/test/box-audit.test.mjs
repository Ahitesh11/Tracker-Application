// Box audit: the verdict of each box and the PI-level result are decided by rules, not by the AI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeBox, summarizePi, validContainerId } from '../dist/box-audit.js';

const lists = [
  { containerId: 'Rahul-1', pi: 'PI-9', supplier: 'Rahul', lines: [{ material: 'Teak Dining Table', quantity: 5 }, { material: 'Oak Chair', quantity: 20 }] },
  { containerId: 'Rahul-10', pi: 'PI-9', supplier: 'Rahul', lines: [{ material: 'Steel Rack', quantity: 8 }] },
  { containerId: 'Anil-1', pi: 'PI-2', supplier: 'Anil', lines: [{ material: 'Sofa', quantity: 3 }] },
];
const read = (over) => ({ containerId: 'Rahul-1', material: 'Teak Dining Table', quantity: null, legible: true, note: '', ...over });

test('Container ID and material agree: MATCH', () => {
  const v = judgeBox(read({}), lists, 'PI-9');
  assert.equal(v.status, 'MATCH'); assert.equal(v.lineIndex, 0);
});
test('Rahul-1 is not Rahul-10', () => {
  assert.equal(judgeBox(read({ containerId: 'Rahul-10' }), lists, 'PI-9').status, 'MISMATCH'); // Rahul-10 exists but holds a steel rack
  assert.equal(judgeBox(read({ containerId: 'Rahul-100' }), lists, 'PI-9').status, 'UNKNOWN_ID');
  assert.equal(judgeBox(read({ containerId: 'rahul - 1' }), lists, 'PI-9').status, 'MATCH'); // only case and spaces around the hyphen are ignored
});
test('unknown ID, or an ID of another PI: UNKNOWN_ID', () => {
  assert.equal(judgeBox(read({ containerId: 'Rahul-6' }), lists, 'PI-9').status, 'UNKNOWN_ID');
  const other = judgeBox(read({ containerId: 'Anil-1', material: 'Sofa' }), lists, 'PI-9');
  assert.equal(other.status, 'UNKNOWN_ID'); assert.match(other.remarks, /PI-2/);
});
test('wrong material or quantity: MISMATCH', () => {
  assert.equal(judgeBox(read({ material: 'Glass Cabinet' }), lists, 'PI-9').status, 'MISMATCH');
  const q = judgeBox(read({ quantity: 4 }), lists, 'PI-9');
  assert.equal(q.status, 'MISMATCH'); assert.match(q.remarks, /qty 4.*says 5/);
  assert.equal(judgeBox(read({ quantity: 5 }), lists, 'PI-9').status, 'MATCH');
});
test('nothing is guessed: unclear label is UNREADABLE', () => {
  assert.equal(judgeBox(read({ legible: false, note: 'Label blurred' }), lists, 'PI-9').status, 'UNREADABLE');
  assert.equal(judgeBox(read({ containerId: '' }), lists, 'PI-9').status, 'UNREADABLE');
  assert.equal(judgeBox(read({ material: '' }), lists, 'PI-9').status, 'UNREADABLE');
  const twin = [{ containerId: 'Rahul-1', pi: 'PI-9', supplier: 'Rahul', lines: [{ material: 'Oak Chair Black', quantity: 4 }, { material: 'Oak Chair White', quantity: 4 }] }];
  assert.equal(judgeBox(read({ material: 'Oak Chair' }), twin, 'PI-9').status, 'UNREADABLE'); // fits two lines equally
});
test('container ID format', () => {
  for (const ok of ['Rahul-1', 'Rahul-10', 'Rahul - 6']) assert.ok(validContainerId(ok), ok);
  for (const bad of ['Rahul', 'Rahul-', '-6', 'Rahul-six']) assert.ok(!validContainerId(bad), bad);
});

test('PI result: received, pending, duplicates and the Unhatch list', () => {
  const items = [{ name: 'Teak Dining Table', quantity: 5 }, { name: 'Oak Chair', quantity: 20 }, { name: 'Steel Rack', quantity: 8 }, { name: 'Bookshelf', quantity: 10 }];
  const box = (boxNo, r) => { const v = judgeBox(read(r), lists, 'PI-9'); return { id: `PI-9:${boxNo}`, pi: 'PI-9', boxNo, photo: '', containerRead: r.containerId ?? 'Rahul-1', materialSeen: r.material ?? 'Teak Dining Table', quantitySeen: null, expectedMaterial: v.expectedMaterial, lineIndex: v.lineIndex, status: v.status, remarks: v.remarks, model: '', at: '' }; };
  const checks = [box('1', {}), box('2', { material: 'Oak Chair' }), box('3', {}), box('4', { material: 'Glass Cabinet' }), box('5', { containerId: 'Rahul-6', material: 'Garden Swing' }), box('6', { legible: false })];
  const s = summarizePi(items, lists.filter(l => l.pi === 'PI-9'), checks);
  assert.equal(s.totalBoxes, 6);
  assert.deepEqual(s.counts, { MATCH: 3, MISMATCH: 1, UNKNOWN_ID: 1, UNREADABLE: 1 });
  assert.deepEqual(s.items.map(i => i.received), [5, 20, 0, 0]);
  assert.equal(s.received, 25); assert.equal(s.ordered, 43); assert.equal(s.pending, 18);
  assert.equal(s.items[2].pending, 8); // Steel Rack is in Rahul-10, whose boxes have not arrived
  assert.equal(s.duplicates.length, 1); assert.equal(s.duplicates[0].boxNo, '3');
  assert.deepEqual(s.unexpected.map(u => u.materialSeen), ['Glass Cabinet', 'Garden Swing']);
});
