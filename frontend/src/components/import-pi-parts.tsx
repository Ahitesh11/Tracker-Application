import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { columnLetter, fieldLabels, fieldList, type DetectedTable, type ImportField } from '@/lib/pi-columns';
import type { ExcelSheet } from '@/lib/pi-excel';

const basisText: Record<string, string> = { learned: 'Remembered from an earlier import', heading: 'Matched from the heading', content: 'Guessed from the cells, please check', ai: 'AI suggestion, please check', manual: 'Set by you', none: 'Kept as source data' };

/** Which columns of each detected table mean what. The person can change any of them; columns that are not product fields stay as source data. */
export function MappingPanel({ tables, sheets, enabled, setEnabled, setField, addTable, ai }: {
  tables: DetectedTable[]; sheets: ExcelSheet[]; enabled: Record<number, boolean>; setEnabled: (id: number, on: boolean) => void;
  setField: (table: number, column: number, field: ImportField) => void; addTable: (sheet: number, headerRow: number) => void;
  ai: { available: boolean; busy: boolean; run: () => void; message: string };
}) {
  const { t } = useI18n(), [sheet, setSheet] = useState(0), [row, setRow] = useState('');
  return <section className="mapping-panel" aria-label={t('Column mapping')}>
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <strong>{t('Column mapping')}</strong>
      <span className="muted" style={{ flex: 1, minWidth: 220 }}>{t('Each column was matched to a field. Check the matches and change any that are wrong. Columns that are not product fields are kept with the product as source data.')}</span>
      <Button type="button" variant="ghost" disabled={!ai.available || ai.busy} onClick={ai.run} title={ai.available ? undefined : t('Needs OPENAI_API_KEY on the backend')}><Sparkles size={15}/>{ai.busy ? t('Asking the AI…') : t('Ask AI to suggest the mapping')}</Button>
    </div>
    {ai.message && <div className="info-banner" role="status">{t(ai.message)}</div>}
    {tables.length === 0 && <div className="error-banner" role="alert">{t('No table was found. Tell the app which row holds the column headings, below.')}</div>}
    {tables.map(table => <details key={table.id} open={tables.length === 1 || enabled[table.id]}>
      <summary><label style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={Boolean(enabled[table.id])} onChange={e => setEnabled(table.id, e.target.checked)}/>
        {t('Table {n}: sheet “{sheet}”, headings in row {row}, {rows} rows', { n: table.id + 1, sheet: table.sheetName, row: table.headerRow + 1, rows: table.dataRows.length })}</label></summary>
      <div className="table-wrap" style={{ maxHeight: 280 }}><table><thead><tr><th>{t('Column')}</th><th>{t('Heading in the file')}</th><th>{t('Example values')}</th><th>{t('Maps to')}</th><th/></tr></thead>
        <tbody>{table.columns.map(c => <tr key={c.index}>
          <td>{columnLetter(c.index)}</td><td>{c.heading || <span className="muted">{t('(no heading)')}</span>}</td><td className="samples" title={c.samples.join(' | ')}>{c.samples.slice(0, 3).join(' | ')}</td>
          <td><select value={c.field} onChange={e => setField(table.id, c.index, e.target.value as ImportField)} aria-label={t('Field for column {n}', { n: columnLetter(c.index) })}>{fieldList.map(f => <option key={f} value={f}>{t(fieldLabels[f])}</option>)}</select></td>
          <td><span className={`chip ${c.field !== 'none' && c.confidence < 0.8 ? 'warn' : c.basis === 'learned' || c.basis === 'manual' ? 'good' : ''}`}>{t(basisText[c.basis])}</span></td>
        </tr>)}</tbody></table></div>
    </details>)}
    <details><summary>{t('A table is missing or wrong? Choose its heading row')}</summary>
      <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap', marginTop: 8 }}>
        <label className="op-field"><span>{t('Sheet')}</span><select value={sheet} onChange={e => setSheet(Number(e.target.value))}>{sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select></label>
        <label className="op-field"><span>{t('Row number of the headings')}</span><input type="number" min="1" max="3000" value={row} onChange={e => setRow(e.target.value)} style={{ width: 110 }}/></label>
        <Button type="button" variant="ghost" disabled={!Number.isInteger(Number(row)) || Number(row) < 1} onClick={() => addTable(sheet, Number(row) - 1)}>{t('Read this table')}</Button>
      </div>
    </details>
  </section>;
}

/** The uploaded file, shown beside the data: an Excel sheet as a grid (merged cells kept), or the pages of a PDF or photo. */
export type SourceDoc = { kind: 'sheets'; sheets: ExcelSheet[] } | { kind: 'pages'; pages: string[] };
export type Focus = { sheet: number; row: number } | { page: number } | null;

function SheetGrid({ sheet, headerRows, focus }: { sheet: ExcelSheet; headerRows: number[]; focus: number | null }) {
  const rows = Math.min(sheet.cells.length, 600), cols = Math.min(Math.max(1, ...sheet.cells.slice(0, rows).map(r => r?.length || 0)), 40), focused = useRef<HTMLTableRowElement>(null);
  const covered = new Set<string>(), origin = new Map<string, [number, number]>();
  for (const [r0, c0, r1, c1] of sheet.merges) { origin.set(`${r0},${c0}`, [Math.min(r1, rows - 1) - r0 + 1, Math.min(c1, cols - 1) - c0 + 1]); for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (r !== r0 || c !== c0) covered.add(`${r},${c}`); }
  const pictures = new Set(sheet.images.map(i => `${i.row},${i.col}`));
  useEffect(() => { focused.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [focus]);
  return <table className="source-grid"><thead><tr><th/>{Array.from({ length: cols }, (_, c) => <th key={c}>{columnLetter(c)}</th>)}</tr></thead>
    <tbody>{Array.from({ length: rows }, (_, r) => <tr key={r} ref={r === focus ? focused : undefined} className={r === focus ? 'src-focus' : headerRows.includes(r) ? 'src-head' : undefined}>
      <th>{r + 1}</th>{Array.from({ length: cols }, (_, c) => { if (covered.has(`${r},${c}`)) return null; const span = origin.get(`${r},${c}`); const v = sheet.cells[r]?.[c] ?? '';
        return <td key={c} rowSpan={span?.[0]} colSpan={span?.[1]} title={v}>{v || (pictures.has(`${r},${c}`) ? '🖼' : '')}</td>; })}</tr>)}</tbody></table>;
}

export function SourceViewer({ doc, focus, headerRows, note }: { doc: SourceDoc; focus: Focus; headerRows: Record<number, number[]>; note?: string }) {
  const { t } = useI18n(), [tab, setTab] = useState(0), page = useRef<HTMLImageElement>(null);
  const focusSheet = focus && 'sheet' in focus ? focus.sheet : null;
  useEffect(() => { if (focusSheet !== null) setTab(focusSheet); }, [focusSheet, focus]);
  useEffect(() => { if (focus && 'page' in focus) page.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [focus]);
  return <aside className="source-pane" aria-label={t('Original document')}>
    <header><strong>{t('Original document')}</strong>
      {doc.kind === 'sheets' && doc.sheets.length > 1 && doc.sheets.map((s, i) => <button key={i} type="button" className={`chip ${i === tab ? 'good' : ''}`} onClick={() => setTab(i)}>{s.name}</button>)}
      {note && <span className="muted">{note}</span>}</header>
    {doc.kind === 'sheets' ? (doc.sheets[tab] ? <SheetGrid sheet={doc.sheets[tab]} headerRows={headerRows[tab] || []} focus={focusSheet === tab && focus && 'row' in focus ? focus.row : null}/> : null)
      : <div className="source-pages">{doc.pages.map((src, i) => <img key={i} src={src} alt={t('Page {n}', { n: i + 1 })} ref={focus && 'page' in focus && focus.page === i ? page : undefined}/>)}</div>}
  </aside>;
}
