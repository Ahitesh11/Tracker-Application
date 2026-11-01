// Assistant answers: Markdown tables become real tables; sorting, CSV and status colours are rule based.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/chat-markdown.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { parseBlocks, parseInline, sortRows, toCsv, toTsv, cellTone, isNumeric } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

const answer = String.raw`Yeh rahe pending products:

| ID | Product | Ordered | Stage |
|:---|:---|---:|:---:|
| P-1 | Sofa | 10 | Pending |
| P-2 | Bed \| King | 120 | Delivered |
| P-3 | Desk | 7 |

Agla kadam: **India Controller** se confirm karao.
- pehla
- doosra`;

test('a table, text and a list are told apart', () => {
  const blocks = parseBlocks(answer);
  assert.deepEqual(blocks.map(b => b.kind), ['text', 'table', 'text', 'list']);
  const table = blocks[1];
  assert.deepEqual(table.header, ['ID', 'Product', 'Ordered', 'Stage']);
  assert.deepEqual(table.align, ['left', 'left', 'right', 'center']);
  assert.equal(table.rows.length, 3);
  assert.equal(table.rows[1][1], 'Bed | King'); // an escaped pipe stays inside its cell
  assert.deepEqual(table.rows[2], ['P-3', 'Desk', '7', '']); // a short row is padded
  assert.deepEqual(blocks[3].items, ['pehla', 'doosra']);
});
test('plain answers (local rules) stay readable', () => {
  assert.deepEqual(parseBlocks('Line one\nLine two'), [{ kind: 'text', text: 'Line one\nLine two' }]);
  assert.deepEqual(parseBlocks('a | b but no separator row'), [{ kind: 'text', text: 'a | b but no separator row' }]);
});
test('bold and code, never HTML', () => {
  assert.deepEqual(parseInline('a **b** `c` <script>'), [{ kind: 'text', text: 'a ' }, { kind: 'bold', text: 'b' }, { kind: 'text', text: ' ' }, { kind: 'code', text: 'c' }, { kind: 'text', text: ' <script>' }]);
});
test('numbers sort as numbers, text naturally, empty cells stay last', () => {
  const rows = [['A', '10'], ['B', '9'], ['C', ''], ['D', '1,200']];
  assert.deepEqual(sortRows(rows, 1, 'asc').map(r => r[0]), ['B', 'A', 'D', 'C']);
  assert.deepEqual(sortRows(rows, 1, 'desc').map(r => r[0]), ['D', 'A', 'B', 'C']);
  assert.deepEqual(sortRows([['P-10'], ['P-2']], 0, 'asc').map(r => r[0]), ['P-2', 'P-10']);
});
test('CSV neutralises spreadsheet formulas and quotes cells', () => {
  assert.equal(toCsv(['A', 'B'], [['=1+1', 'say "hi"'], ['-5', '-x']]), '"A","B"\n"\'=1+1","say ""hi"""\n"-5","\'-x"');
  assert.equal(toTsv(['A'], [['x\ty']]), 'A\nx y');
});
test('status words get a colour only when they are the whole cell', () => {
  assert.equal(cellTone('Delivered'), 'green'); assert.equal(cellTone(' overdue '), 'red'); assert.equal(cellTone('Pending'), 'amber');
  assert.equal(cellTone('Delivered to Mumbai'), undefined);
  assert.ok(isNumeric('1,200') && isNumeric('45%') && !isNumeric('PI-9'));
});

test('totals: only real quantity columns, never IDs, dates or percentages', async () => {
  const { columnTotals } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
  const rows = [['P-1', '10', '5', '2026'], ['P-2', '20', '', '2027'], ['P-3', '1,000', '7', '2028']];
  assert.deepEqual(columnTotals(['ID', 'Ordered', 'India', 'Year'], rows), [null, 1030, 12, null]);
  assert.equal(columnTotals(['ID', 'Ordered'], rows.slice(0, 2).map(r => r.slice(0, 2))), null); // fewer than 3 rows
  assert.equal(columnTotals(['ID', 'Ordered'], [['P-1', '1'], ['P-2', '2'], ['Total', '3']]), null); // the answer already has a total row
  assert.equal(columnTotals(['ID', 'Done %'], [['a', '10%'], ['b', '20%'], ['c', '30%']]), null);
});
