/** The few Markdown shapes the assistant uses: headings, lists, tables and plain text. Nothing is ever rendered as HTML. */
export type Align = 'left' | 'right' | 'center';
export type Block =
  | { kind: 'text'; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'table'; header: string[]; align: Align[]; rows: string[][] };

const splitRow = (line: string) => {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
};
const isSeparator = (line: string | undefined) => line !== undefined && line.includes('|') && line.includes('-') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line);
const bullet = /^\s*(?:[-*•])\s+(.*)$/, numbered = /^\s*\d+[.)]\s+(.*)$/, heading = /^\s*(#{1,4})\s+(.*)$/;

export function parseBlocks(input: string): Block[] {
  const lines = input.replace(/\r\n?/g, '\n').split('\n'), blocks: Block[] = [];
  let text: string[] = [];
  const flush = () => { if (text.length) { blocks.push({ kind: 'text', text: text.join('\n') }); text = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    if (line.includes('|') && isSeparator(lines[i + 1])) {
      flush();
      const header = splitRow(line), align = splitRow(lines[i + 1]).map((c): Align => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left');
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { const cells = splitRow(lines[i]); rows.push(header.map((_, n) => cells[n] ?? '')); i++; }
      i--;
      blocks.push({ kind: 'table', header, align: header.map((_, n) => align[n] ?? 'left'), rows });
      continue;
    }
    const h = heading.exec(line);
    if (h) { flush(); blocks.push({ kind: 'heading', level: h[1].length, text: h[2] }); continue; }
    const ordered = numbered.exec(line), plain = bullet.exec(line);
    if (ordered || plain) {
      flush();
      const items: string[] = [], pattern = ordered ? numbered : bullet;
      while (i < lines.length) { const m = pattern.exec(lines[i]); if (!m) break; items.push(m[1]); i++; }
      i--;
      blocks.push({ kind: 'list', ordered: Boolean(ordered), items });
      continue;
    }
    text.push(line);
  }
  flush();
  return blocks;
}

/** **bold**, `code` and plain text. */
export function parseInline(text: string): { kind: 'text' | 'bold' | 'code'; text: string }[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map(part => part.startsWith('**') && part.endsWith('**') && part.length > 4 ? { kind: 'bold' as const, text: part.slice(2, -2) } : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? { kind: 'code' as const, text: part.slice(1, -1) } : { kind: 'text' as const, text: part });
}

const numberLike = /^[-+]?[\d,]*\.?\d+%?$/;
export const isNumeric = (value: string) => numberLike.test(value.trim());
const numberOf = (value: string) => Number(value.trim().replace(/[,%]/g, ''));
/** Numbers sort as numbers; dates (YYYY-MM-DD) and text sort as text. */
export function compareCells(a: string, b: string) {
  const x = a.trim(), y = b.trim();
  if (isNumeric(x) && isNumeric(y)) return numberOf(x) - numberOf(y);
  return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
}
const isEmpty = (value: string) => !value.trim() || value.trim() === '—' || value.trim() === '-';
/** Sorts by one column; empty cells stay at the bottom in both directions. */
export function sortRows(rows: string[][], column: number, direction: 'asc' | 'desc') {
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((p, q) => { const a = isEmpty(p[column]), b = isEmpty(q[column]); return a || b ? Number(a) - Number(b) : sign * compareCells(p[column], q[column]); });
}

/** Column totals for a table of 3+ rows: only columns where every filled cell is a number, and not IDs, years, dates or percentages. null when no column qualifies or the table already ends with its own total row. */
export function columnTotals(header: string[], rows: string[][]): (number | null)[] | null {
  if (rows.length < 3 || /^(total|sum|kul|कुल|合计)/i.test(rows[rows.length - 1][0].trim())) return null;
  const totals = header.map((h, n) => {
    const cells = rows.map(r => r[n].trim()).filter(c => c && c !== '—' && c !== '-');
    if (!cells.length || /(^|\W)(id|no|number|year|date|pi|%|percent|days?|due|rate|price)(\W|$)/i.test(h) || !cells.every(c => isNumeric(c) && !c.endsWith('%'))) return null;
    return cells.reduce((sum, c) => sum + numberOf(c), 0);
  });
  return totals.some((v, n) => v !== null && n > 0) ? totals : null;
}

/** CSV with every cell quoted; a leading = + - @ is neutralised so a spreadsheet never runs the text as a formula. */
export const toCsv = (header: string[], rows: string[][]) => [header, ...rows].map(row => row.map(value => { const safe = /^[=+@]/.test(value) || /^-[^\d.]/.test(value) ? `'${value}` : value; return `"${safe.replace(/"/g, '""')}"`; }).join(',')).join('\n');
export const toTsv = (header: string[], rows: string[][]) => [header, ...rows].map(row => row.map(v => v.replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');

/** Status words that get a coloured pill in a table cell. Only a cell that is exactly one of these words. */
const tones: Record<string, string> = { critical: 'red', overdue: 'red', 'at risk': 'red', mismatch: 'red', rejected: 'red', high: 'red', late: 'red', delivered: 'green', completed: 'green', approved: 'green', 'on track': 'green', match: 'green', closed: 'green', pending: 'amber', warning: 'amber', open: 'amber', medium: 'amber', 'needs review': 'amber', 'in transit': 'blue', 'in production': 'blue', low: 'blue' };
export const cellTone = (value: string) => tones[value.trim().toLowerCase()];
