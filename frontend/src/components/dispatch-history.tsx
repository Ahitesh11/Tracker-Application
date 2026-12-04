import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Search } from 'lucide-react';
import { Badge, SectionHeader } from '@/components/operations-ui';
import { EmptyState } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { downloadDispatchPdf } from '@/lib/dispatch-pdf';
import { displayDate, request, type Dispatch } from '@/services/workspace-api';

/** Every dispatch note ever issued, newest first. A note is shown exactly as it was issued; the PDF is drawn again from the saved record. */
export function DispatchHistory() {
  const { t } = useI18n(), [items, setItems] = useState<Dispatch[] | null>(null), [error, setError] = useState(''), [query, setQuery] = useState(''), [open, setOpen] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => { try { setError(''); setItems((await request<{ dispatches: Dispatch[] }>('/dispatches')).dispatches); } catch (e) { setItems([]); setError(e instanceof Error ? e.message : t('Request failed.')); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  const shown = useMemo(() => (items || []).filter(d => !query || [d.id, d.customer, d.vehicle, d.transporter, d.createdBy, ...d.lines.map(l => `${l.name} ${l.pi}`)].join(' ').toLowerCase().includes(query.toLowerCase())), [items, query]);
  async function download(d: Dispatch) { setBusy(d.id); try { await downloadDispatchPdf(d); } catch (e) { setError(e instanceof Error ? e.message : t('Request failed.')); } finally { setBusy(null); } }
  return <section className="panel"><SectionHeader title="Dispatch history" description="Every dispatch note that was created here, newest first. Notes are saved as issued and are not changed later."/>
    <div className="sample-toolbar"><div className="search-control"><Search size={16}/><input type="search" aria-label={t('Search dispatches')} placeholder={t('Search dispatch no., customer, product…')} value={query} onChange={e => setQuery(e.target.value)}/></div><span className="sample-count">{t('{n} dispatch notes', { n: shown.length })}</span><Button variant="outline" onClick={() => void load()}>{t('Refresh')}</Button></div>
    {error && <div className="error-banner" role="alert">{t(error)}</div>}
    {items === null ? <p className="muted" style={{ padding: '0 24px 24px' }}>{t('Loading…')}</p> : shown.length === 0 && !error ? <EmptyState title="No dispatch notes yet" description="Select products on the Deliver tab and press Dispatch (PDF). The note appears here."/> :
      <div className="table-wrap"><table className="data-table has-sticky"><thead><tr>{['', 'Dispatch no.', 'Date', 'Customer', 'Products', 'Total qty', 'Vehicle', 'Issued by', ''].map((h, i) => <th key={i} className={i === 1 ? 'sticky-col sticky-last' : h === 'Products' || h === 'Total qty' ? 'num' : undefined} style={i === 1 ? { left: 0 } : undefined}>{t(h)}</th>)}</tr></thead>
        <tbody>{shown.map((d, i) => <Fragment key={d.id}>
          <tr>
            <td><Button variant="ghost" size="icon" aria-expanded={open === d.id} aria-label={t('Show products')} onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? <ChevronDown size={15}/> : <ChevronRight size={15}/>}</Button></td>
            <td className="sticky-col sticky-last" style={{ left: 0 }}><div className="cell-stack"><strong>{d.id}</strong>{i === 0 && !query && <Badge tone="green">{t('Latest')}</Badge>}</div></td>
            <td>{displayDate(d.date)}<br/><small className="muted">{displayDate(d.at)}</small></td>
            <td>{d.customer}</td><td className="num">{d.lines.length}</td><td className="num"><strong>{d.totalQuantity}</strong></td><td>{d.vehicle || '—'}</td><td>{d.createdBy}</td>
            <td><Button size="sm" variant="outline" disabled={busy === d.id} onClick={() => void download(d)}><Download size={14}/>{busy === d.id ? t('Creating PDF…') : t('Download PDF')}</Button></td>
          </tr>
          {open === d.id && <tr><td/><td colSpan={8}>
            <table className="data-table"><thead><tr>{['Product', 'PI / Order', 'Size / Specification', 'Qty'].map(h => <th key={h} className={['Qty'].includes(h) ? 'num' : undefined}>{t(h)}</th>)}</tr></thead>
              <tbody>{d.lines.map(l => <tr key={l.productId}><td>{l.name}</td><td>{[l.pi, l.order].filter(Boolean).join(' / ')}</td><td>{[l.dimensions, l.specs].filter(Boolean).join(' · ') || '—'}</td><td className="num">{l.quantity} {l.unit}</td></tr>)}</tbody></table>
            {(d.transporter || d.driver || d.address || d.notes) && <p className="muted">{[d.transporter && `${t('Transporter')}: ${d.transporter}`, d.driver && `${t('Driver name')}: ${d.driver}${d.phone ? ` (${d.phone})` : ''}`, d.address && `${t('Delivery address')}: ${d.address}`, d.notes && `${t('Notes')}: ${d.notes}`].filter(Boolean).join(' · ')}</p>}
          </td></tr>}
        </Fragment>)}</tbody></table></div>}
  </section>;
}
