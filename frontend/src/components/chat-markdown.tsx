import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Copy, Download, Maximize2, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { cellTone, columnTotals, isNumeric, parseBlocks, parseInline, sortRows, toCsv, toTsv, type Align } from '@/lib/chat-markdown';

const inline = (text: string): ReactNode[] => parseInline(text).map((part, i) => part.kind === 'bold' ? <strong key={i}>{part.text}</strong> : part.kind === 'code' ? <code key={i}>{part.text}</code> : part.text);

/** A table from the assistant: click a heading to sort, filter the rows, copy it into Excel, or download it as CSV. */
function ChatTable({ header, align, rows }: { header: string[]; align: Align[]; rows: string[][] }) {
  const { t } = useI18n(), [sort, setSort] = useState<{ column: number; direction: 'asc' | 'desc' } | null>(null), [filter, setFilter] = useState(''), [copied, setCopied] = useState(false), [full, setFull] = useState(false);
  useEffect(() => { if (!full) return; const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close); }, [full]);
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase(), found = needle ? rows.filter(r => r.some(c => c.toLowerCase().includes(needle))) : rows;
    return sort ? sortRows(found, sort.column, sort.direction) : found;
  }, [rows, sort, filter]);
  const totals = useMemo(() => columnTotals(header, shown), [header, shown]);
  // A column is right-aligned when the assistant said so, or when every value in it is a number.
  const right = header.map((_, n) => align[n] === 'right' || (rows.length > 0 && rows.every(r => !r[n].trim() || isNumeric(r[n]))));
  const next = (column: number) => setSort(s => !s || s.column !== column ? { column, direction: 'asc' } : s.direction === 'asc' ? { column, direction: 'desc' } : null);
  async function copy() { try { await navigator.clipboard.writeText(toTsv(header, shown)); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked: the CSV download still works */ } }
  function download() {
    const url = URL.createObjectURL(new Blob(['﻿' + toCsv(header, shown)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `forma-table-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(url);
  }
  return <><div className={full ? 'chat-table-backdrop' : undefined} onClick={() => setFull(false)}/><div className={full ? 'chat-table expanded' : 'chat-table'}>
    <div className="chat-table-bar">
      <small>{filter ? t('{a} of {b} rows', { a: shown.length, b: rows.length }) : t('{n} rows', { n: rows.length })}</small>
      {rows.length > 6 && <input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder={t('Filter rows')} aria-label={t('Filter rows')}/>}
      <button type="button" onClick={() => void copy()} aria-label={t('Copy table')}>{copied ? <Check size={13}/> : <Copy size={13}/>}{copied ? t('Copied') : t('Copy table')}</button>
      <button type="button" onClick={download} aria-label={t('Download CSV')}><Download size={13}/>CSV</button>
      <button type="button" onClick={() => setFull(f => !f)} aria-label={full ? t('Close') : t('Full screen')}>{full ? <X size={13}/> : <Maximize2 size={13}/>}{full ? t('Close') : t('Full screen')}</button>
    </div>
    <div className="chat-table-scroll"><table><thead><tr>{header.map((h, n) => <th key={n} className={right[n] ? 'num' : undefined} aria-sort={sort?.column === n ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" onClick={() => next(n)} aria-label={t('Sort by {name}', { name: h })}>{inline(h)}{sort?.column === n ? (sort.direction === 'asc' ? <ArrowUp size={12}/> : <ArrowDown size={12}/>) : <ArrowUpDown size={12} className="idle"/>}</button></th>)}</tr></thead>
      <tbody>{shown.map((row, r) => <tr key={r}>{row.map((cell, n) => { const tone = cellTone(cell); return <td key={n} className={right[n] ? 'num' : undefined}>{tone ? <span className={`op-badge ${tone}`}>{cell}</span> : inline(cell)}</td>; })}</tr>)}
        {!shown.length && <tr><td colSpan={header.length} className="empty">{t('No rows match this filter.')}</td></tr>}</tbody>{totals && shown.length > 0 && <tfoot><tr>{totals.map((v, n) => <td key={n} className={right[n] ? 'num' : undefined}>{n === 0 ? t('Total') : v === null ? '' : v.toLocaleString()}</td>)}</tr></tfoot>}</table></div>
  </div></>;
}

/** The assistant's answer: paragraphs, lists, headings and rich tables. Everything is built as React elements, never as raw HTML. */
export function ChatMarkdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return <div className="chat-md">{blocks.map((b, i) => {
    if (b.kind === 'table') return <ChatTable key={i} header={b.header} align={b.align} rows={b.rows}/>;
    if (b.kind === 'heading') return <h4 key={i}>{inline(b.text)}</h4>;
    if (b.kind === 'list') { const Tag = b.ordered ? 'ol' : 'ul'; return <Tag key={i}>{b.items.map((item, n) => <li key={n}>{inline(item)}</li>)}</Tag>; }
    return <p key={i}>{inline(b.text)}</p>;
  })}</div>;
}
