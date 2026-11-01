// Container list upload: one row per material, Container ID like Rahul-6, bad rows are reported and never guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/container-list-file.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { parseContainerTable, isContainerId } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

test('rows are grouped into container lists; a blank Container ID continues the container above', () => {
  const { lists, problems } = parseContainerTable([
    ['Packing list'], ['Container ID', 'Material', 'Qty'],
    ['Rahul-1', 'Teak Dining Table', '5'], ['', 'Oak Chair', '20'],
    ['Rahul - 10', 'Steel Rack', '1,200'],
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(lists.map(l => [l.containerId, l.supplier, l.lines.length]), [['Rahul-1', 'Rahul', 2], ['Rahul-10', 'Rahul', 1]]);
  assert.equal(lists[1].lines[0].quantity, 1200);
});
test('Chinese headers and a Supplier column are understood', () => {
  const { lists } = parseContainerTable([['集装箱号', '品名', '数量', '供应商'], ['Li-3', '沙发', '4', 'Li Furniture']]);
  assert.equal(lists[0].supplier, 'Li Furniture'); assert.equal(lists[0].lines[0].material, '沙发');
});
test('unusable rows are reported, not guessed', () => {
  const { lists, problems } = parseContainerTable([['Container ID', 'Material', 'Quantity'], ['Rahul', 'Chair', '2'], ['Rahul-2', '', '2'], ['Rahul-3', 'Desk', '0'], ['Rahul-4', 'Desk', '2']]);
  assert.equal(problems.length, 3); assert.deepEqual(lists.map(l => l.containerId), ['Rahul-4']);
});
test('a file without the three columns is refused', () => {
  const { lists, problems } = parseContainerTable([['Name', 'Price'], ['Chair', '5']]);
  assert.equal(lists.length, 0); assert.equal(problems.length, 1);
});
test('container ID format', () => {
  for (const ok of ['Rahul-1', 'Rahul-10', 'Rahul - 6']) assert.ok(isContainerId(ok), ok);
  for (const bad of ['Rahul', 'Rahul-', '-6', 'Rahul-six']) assert.ok(!isContainerId(bad), bad);
});
