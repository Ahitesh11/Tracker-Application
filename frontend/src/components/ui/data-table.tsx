import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
export interface Column<T> {
  key: string; title: string; render: (row: T) => ReactNode;
  /** Provide a value to make the column sortable. */ sort?: (row: T) => string | number;
  /** Numbers read best right-aligned. */ align?: 'left' | 'right' | 'center';
  /** A fixed width (photo, icon and tick columns) or the narrowest width a text column may shrink to. */ width?: number; minWidth?: number;
  /** Stays in view while the table is scrolled sideways (give it a width or minWidth). */ sticky?: boolean;
}
const sizes = [25, 50, 100, 200], selectWidth = 44;
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window: the choice just is not remembered */ } };

/**
 * The one table of the app: sticky header, a first column that stays in view while scrolling sideways, numbers aligned to the right,
 * a remembered row density, and pages of rows so that hundreds of products stay quick.
 */
export function DataTable<T>({ columns: given, rows, rowKey, emptyMessage = 'No records to display.', selection }: { columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; emptyMessage?: string; /** Adds a checkbox column. */ selection?: { selected: Set<string>; onChange: (selected: Set<string>) => void } }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null), { t } = useI18n();
  const [compact, setCompact] = useState(() => read('tracker.density') === 'compact'), [size, setSize] = useState(() => { const saved = Number(read('tracker.pageSize')); return sizes.includes(saved) ? saved : 50; }), [page, setPage] = useState(0);
  // the first column identifies the row, so it is pinned unless the page picked its own pinned columns
  const columns = useMemo(() => given.some(c => c.sticky) ? given : given.map((c, i) => i ? c : { ...c, sticky: true }), [given]);
  const sorted = useMemo(() => {
    const column = columns.find(c => c.key === sort?.key);
    if (!sort || !column?.sort) return rows;
    const value = column.sort;
    return [...rows].sort((a, b) => { const x = value(a), y = value(b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir; });
  }, [rows, columns, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / size)), at = Math.min(page, pages - 1), shown = sorted.slice(at * size, (at + 1) * size);
  useEffect(() => { if (page > pages - 1) setPage(0); }, [page, pages]);
  useEffect(() => { setPage(0); }, [rows.length, sort?.key, sort?.dir]);
  const toggle = (key: string) => setSort(current => current?.key !== key ? { key, dir: 1 } : current.dir === 1 ? { key, dir: -1 } : null);
  const allSelected = Boolean(selection) && sorted.length > 0 && sorted.every(row => selection!.selected.has(rowKey(row)));
  const toggleAll = () => selection?.onChange(allSelected ? new Set() : new Set(sorted.map(rowKey)));
  const toggleRow = (key: string) => { const next = new Set(selection!.selected); if (!next.delete(key)) next.add(key); selection!.onChange(next); };
  // sticky columns sit one after the other, starting after the tick column
  const stuck = useMemo(() => { let left = selection ? selectWidth : 0; const map = new Map<string, number>(); for (const c of columns) if (c.sticky) { map.set(c.key, left); left += c.width ?? c.minWidth ?? 120; } return map; }, [columns, selection]);
  const lastStuck = [...stuck.keys()].pop();
  const cellStyle = (c: Column<T>): CSSProperties | undefined => c.width || c.minWidth || stuck.has(c.key) ? { width: c.width, minWidth: c.minWidth ?? c.width, maxWidth: c.width, left: stuck.get(c.key) } : undefined;
  const cellClass = (c: Column<T>) => [c.align === 'right' ? 'num' : c.align === 'center' ? 'center' : '', stuck.has(c.key) ? 'sticky-col' : '', c.key === lastStuck ? 'sticky-last' : ''].filter(Boolean).join(' ') || undefined;
  const density = (value: boolean) => { setCompact(value); write('tracker.density', value ? 'compact' : 'comfortable'); };
  const resize = (value: number) => { setSize(value); setPage(0); write('tracker.pageSize', String(value)); };
  const from = sorted.length ? at * size + 1 : 0, to = Math.min((at + 1) * size, sorted.length);
  return <div className="table-card">
    <div className="table-wrap" role="region" tabIndex={0} aria-label={t('Table')}><table className={`data-table${compact ? ' compact' : ''}${selection ? ' has-select' : ''}${stuck.size ? ' has-sticky' : ''}`}><thead><tr>{selection && <th scope="col" style={{ width: selectWidth, minWidth: selectWidth }}><input type="checkbox" aria-label={t('Select all')} checked={allSelected} onChange={toggleAll}/></th>}{columns.map(column => {
      const active = sort?.key === column.key;
      return <th key={column.key} scope="col" className={cellClass(column)} style={cellStyle(column)} aria-sort={active ? (sort!.dir === 1 ? 'ascending' : 'descending') : undefined}>{column.sort ? <button type="button" onClick={() => toggle(column.key)}>{t(column.title)}{active ? (sort!.dir === 1 ? <ArrowUp size={12}/> : <ArrowDown size={12}/>) : <ChevronsUpDown size={12} opacity={.5}/>}</button> : t(column.title)}</th>;
    })}</tr></thead><tbody>{shown.length ? shown.map(row => <tr key={rowKey(row)} aria-selected={selection?.selected.has(rowKey(row)) || undefined}>{selection && <td><input type="checkbox" aria-label={t('Select row')} checked={selection.selected.has(rowKey(row))} onChange={() => toggleRow(rowKey(row))}/></td>}{columns.map(column => <td key={column.key} className={cellClass(column)} style={cellStyle(column)}>{column.render(row)}</td>)}</tr>) : <tr><td className="empty" colSpan={columns.length + (selection ? 1 : 0)}>{t(emptyMessage)}</td></tr>}</tbody></table></div>
    {sorted.length > 0 && <div className="table-footer">
      <span>{t('Showing {a}–{b} of {n}', { a: from, b: to, n: sorted.length })}</span>
      {sorted.length > 10 && <>
      <div className="seg" role="group" aria-label={t('Row density')}><button type="button" aria-pressed={!compact} onClick={() => density(false)}>{t('Comfortable')}</button><button type="button" aria-pressed={compact} onClick={() => density(true)}>{t('Compact')}</button></div>
      <label className="pager-size"><span>{t('Rows per page')}</span><select value={size} onChange={e => resize(Number(e.target.value))}>{sizes.map(n => <option key={n} value={n}>{n}</option>)}</select></label>
      <div className="pager"><button type="button" aria-label={t('Previous page')} disabled={at === 0} onClick={() => setPage(at - 1)}><ChevronLeft size={15}/></button><span>{t('Page {a} of {b}', { a: at + 1, b: pages })}</span><button type="button" aria-label={t('Next page')} disabled={at >= pages - 1} onClick={() => setPage(at + 1)}><ChevronRight size={15}/></button></div>
      </>}
    </div>}
  </div>;
}
