import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useDialogGuard } from '@/components/dialog-guard';
import { CheckCircle2, ClipboardCheck, Download, Eye, Printer, ShieldAlert, Sparkles, X } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { useAuth } from '@/components/auth-provider';
import { Badge, Field, SectionHeader, Stat } from '@/components/operations-ui';
import { Button } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/data-table';
import { ActorField, PhotoList } from '@/components/form-helpers';
import { ExceptionForm } from '@/components/exception-form';
import { EmptyState } from '@/components/empty-state';
import { useI18n } from '@/lib/i18n';
import { displayDate, request, type Draft, type Product } from '@/services/workspace-api';

type Verdict = 'Mismatch' | 'Needs review' | 'Match' | 'Unavailable' | 'Not audited';
const tone: Record<string, string> = { Match: 'green', 'Needs review': 'amber', Mismatch: 'red', Unavailable: 'amber', 'Not audited': 'blue' };
const rank: Record<Verdict, number> = { Mismatch: 0, 'Needs review': 1, Unavailable: 2, 'Not audited': 3, Match: 4 };
/** CSV cell; a leading = + - @ is neutralised so a spreadsheet never runs typed text as a formula. */
const csvCell = (value: unknown) => { const text = String(value ?? ''), safe = /^[=+\-@]/.test(text) ? `'${text}` : text; return `"${safe.replace(/"/g, '""')}"`; };
interface Row { d: Draft; p?: Product; loading: string[]; verdict: Verdict; /** The AI found a problem and nobody has marked it as checked yet. */ open: boolean }

/** Every India receipt with its AI verdict. Problems that are still open come first. */
function useReceipts(): Row[] {
  const { data } = useWorkspace();
  return useMemo(() => !data ? [] : data.drafts.filter(d => d.type === 'India receiving' && d.status !== 'Rejected').map(d => {
    const verdict = (d.audit?.status || 'Not audited') as Verdict;
    const loading = data.activity.filter(a => a.productId === d.productId && a.action === 'Container loading' && a.photos?.length && (!d.shipment || a.shipment === d.shipment)).flatMap(a => a.photos || []).slice(0, 4);
    return { d, p: data.products.find(p => p.id === d.productId), loading, verdict, open: (verdict === 'Mismatch' || verdict === 'Needs review') && !d.auditReview };
  }).sort((a, b) => Number(b.open) - Number(a.open) || rank[a.verdict] - rank[b.verdict] || b.d.createdAt.localeCompare(a.d.createdAt)), [data]);
}

/** One problem the AI found, with what it saw and the way to deal with it. */
function IssueCard({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const { t } = useI18n(), { d, p } = row, a = d.audit!;
  return <article className="issue-card" data-status={row.verdict}>
    <header><div><strong>{p?.name || d.productId}</strong><small>{p ? `${p.pi} · ${p.customer} · ` : ''}{d.document}</small></div><Badge tone={tone[row.verdict]}>{row.verdict}</Badge></header>
    <p>{a.summary}</p>
    {a.findings.length > 0 && <ul>{a.findings.slice(0, 3).map(f => <li key={f}>{f}</li>)}</ul>}
    <footer><span>{t('Received {a} · AI counted {b} in the India photos · {c} still missing', { a: d.quantity, b: a.receivedSeen ?? '?', c: a.shortfall })}</span><Button size="sm" onClick={onOpen}><Eye size={14}/>{t('Check this')}</Button></footer>
  </article>;
}

/** One receipt in full: the photos side by side, what the AI found, the history, and what to do about it. */
function ReceiptDialog({ id, close }: { id: string; close: () => void }) {
  const { guard, requestClose } = useDialogGuard(close);
  const rows = useReceipts(), { data, refresh, mutate, select, busy } = useWorkspace(), { can, enabled, user } = useAuth(), { t } = useI18n(), dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'' | 'check' | 'exception'>(''), [auditing, setAuditing] = useState(false), [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const row = rows.find(r => r.d.id === id);
  if (!row || !data) return null;
  const { d, p } = row, a = d.audit, history = data.activity.filter(x => x.productId === d.productId && x.document === d.document && ['India receiving', 'AI receiving audit', 'AI audit reviewed'].includes(x.action));
  async function run() { setError(''); setAuditing(true); try { await request(`/workspace/drafts/${d.id}/audit`, { actor: enabled ? user?.name : '' }); await refresh(); } catch (e) { setError(e instanceof Error ? e.message : t('Audit failed.')); } finally { setAuditing(false); } }
  async function check(e: FormEvent<HTMLFormElement>) { e.preventDefault(); setError(''); try { await mutate(`/workspace/drafts/${d.id}/audit-review`, Object.fromEntries(new FormData(e.currentTarget))); setMode(''); } catch (err) { setError(err instanceof Error ? err.message : t('Request failed.')); } }
  const facts: [string, string][] = [['Document', d.document], ['Shipment / container', [d.shipment, d.container].filter(Boolean).join(' / ') || '—'], ['Received now', `${d.quantity} ${p?.unit || ''}`], ['Expected on the way', a ? String(a.expectedQuantity) : '—'], ['Still missing after this receipt', a ? String(a.shortfall) : '—'], ['Recorded by', `${d.createdBy || '—'} · ${displayDate(d.createdAt)}`]];
  return <dialog className="op-dialog" style={{ width: 'min(980px, 96vw)' }} ref={dialog} {...guard}>
    <div className="dialog-heading"><div><span className="eyebrow">{t('AI AUDIT')}</span><h2>{p?.name || d.productId}</h2><small className="muted">{p ? `${p.pi} · ${p.customer}` : ''}</small></div><Button variant="ghost" size="icon" onClick={requestClose} aria-label={t('Close')}><X size={20}/></Button></div>
    <div className="op-form">
      <div className="inline-actions"><Badge tone={tone[row.verdict]}>{row.verdict}</Badge>{d.auditReview ? <Badge tone="green">{t('Checked')}</Badge> : row.open && <Badge tone="red">{t('Open')}</Badge>}</div>
      <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{v}</dd></div>)}</dl>
      <div className="audit-photos"><div><small>{t('Loaded in China')}</small>{row.loading.length ? <PhotoList paths={row.loading}/> : <p className="muted">{t('No loading photos')}</p>}</div><div><small>{t('Received in India')}</small>{d.photos?.length ? <PhotoList paths={d.photos}/> : <p className="muted">{t('No receiving photos')}</p>}</div></div>
      {a ? <div className="audit-box" data-status={a.status}><div className="audit-head"><Sparkles size={14}/><strong>{t('What the AI found')}</strong></div><p>{a.summary}</p>
        <small>{t('Loaded photos show {a} · received photos show {b} · expected {c}', { a: a.loadedSeen ?? '?', b: a.receivedSeen ?? '?', c: a.expectedQuantity })}{a.damageSeen ? ` · ${t('Damage seen')}` : ''}</small>
        {a.findings.length > 0 && <ul>{a.findings.map(f => <li key={f}>{f}</li>)}</ul>}<small>{a.model || '—'} · {displayDate(a.at)}</small></div> : <p className="muted">{t('Not audited yet.')}</p>}
      {d.auditReview && <div className="success-banner" role="status"><CheckCircle2 size={16}/> {t('Checked by {name} on {date}: {note}', { name: d.auditReview.by, date: displayDate(d.auditReview.at), note: d.auditReview.note })}</div>}
      {history.length > 0 && <ul className="timeline">{history.map(x => <li key={x.id}><strong>{t(x.action)}</strong> · {x.actor} · {displayDate(x.at)}{x.notes && <><br/><small>{x.notes}</small></>}</li>)}</ul>}
      {error && <div className="error-banner" role="alert">{t(error)}</div>}
      {mode === 'check' && <form className="op-form" onSubmit={check}><Field label={t('What did you check, or what was done?')}><textarea name="note" rows={2} required maxLength={500}/></Field><ActorField/><div className="inline-actions"><Button type="submit" disabled={busy}>{t('Mark as checked')}</Button><Button type="button" variant="outline" onClick={() => setMode('')}>{t('Cancel')}</Button></div></form>}
      {mode === 'exception' && p && <div className="op-form"><ExceptionForm productId={p.id} onDone={() => setMode('')}/></div>}
      {mode === '' && <div className="inline-actions">
        {can('ai.use') && d.status !== 'Rejected' && <Button variant={a ? 'outline' : 'default'} disabled={auditing} onClick={() => void run()}><Sparkles size={14}/>{auditing ? t('AI is auditing…') : a ? t('Run again') : t('Run AI audit')}</Button>}
        {row.open && can('movement.India receiving') && <Button onClick={() => setMode('check')}><ClipboardCheck size={14}/>{t('Mark as checked')}</Button>}
        {p && can('exception.raise') && <Button variant="outline" onClick={() => setMode('exception')}><ShieldAlert size={14}/>{t('Raise exception')}</Button>}
        {p && <Button variant="ghost" onClick={() => { close(); select(p.id); }}>{t('Open product')}</Button>}
      </div>}
    </div>
  </dialog>;
}

/** The India receiving report: what is wrong first, then every receipt. */
function ReceivingReport() {
  const rows = useReceipts(), { data } = useWorkspace(), { t } = useI18n();
  const [query, setQuery] = useState(''), [filter, setFilter] = useState<string>('All'), [customer, setCustomer] = useState(''), [detail, setDetail] = useState('');
  const open = rows.filter(r => r.open), count = (v: Verdict) => rows.filter(r => r.verdict === v).length, notAudited = count('Not audited') + count('Unavailable');
  const shown = rows.filter(r => (filter === 'All' || (filter === 'Open issues' ? r.open : filter === 'Not audited' ? r.verdict === 'Not audited' || r.verdict === 'Unavailable' : r.verdict === filter)) && (!customer || r.p?.customer === customer) && (!query || [r.d.document, r.d.id, r.p?.name, r.p?.pi, r.p?.customer, r.d.audit?.summary].join(' ').toLowerCase().includes(query.toLowerCase())));
  const columns: Column<Row>[] = [
    { key: 'date', title: 'Date', width: 120, sort: r => r.d.createdAt, render: r => <div className="cell-stack"><span>{displayDate(r.d.createdAt)}</span><small>{r.d.createdBy || '—'}</small></div> },
    { key: 'product', title: 'Product', sticky: true, minWidth: 230, sort: r => r.p?.name || '', render: r => <button className="product-name" title={t('Details')} onClick={() => setDetail(r.d.id)}><strong>{r.p?.name || r.d.productId}</strong><small>{r.p ? `${r.p.pi} · ${r.p.customer}` : ''}</small></button> },
    { key: 'document', title: 'Document', minWidth: 140, render: r => <div className="cell-stack"><span>{r.d.document}</span><small>{[r.d.shipment, r.d.container].filter(Boolean).join(' / ') || '—'}</small></div> },
    { key: 'received', title: 'Received', align: 'right', sort: r => r.d.quantity, render: r => r.d.quantity },
    { key: 'missing', title: 'Missing', align: 'right', width: 90, sort: r => r.d.audit?.shortfall ?? -1, render: r => r.d.audit ? (r.d.audit.shortfall > 0 ? <strong className="late">{r.d.audit.shortfall}</strong> : 0) : '—' },
    { key: 'seen', title: 'AI count', align: 'right', width: 110, render: r => r.d.audit ? `${r.d.audit.loadedSeen ?? '?'} → ${r.d.audit.receivedSeen ?? '?'}` : '—' },
    { key: 'verdict', title: 'AI verdict', minWidth: 140, sort: r => rank[r.verdict] * 2 + (r.open ? 0 : 1), render: r => <div className="cell-stack"><Badge tone={tone[r.verdict]}>{r.verdict}</Badge>{r.d.auditReview ? <small>{t('Checked by {name}', { name: r.d.auditReview.by })}</small> : r.open && <small className="late">{t('Open')}</small>}</div> },
    { key: 'found', title: 'What the AI found', minWidth: 200, render: r => r.d.audit ? <span className="clamp-2">{r.d.audit.findings[0] || r.d.audit.summary}</span> : <span className="muted">{t('Not audited yet.')}</span> },
  ];
  function download() {
    const head = ['Date', 'Document', 'Product', 'PI', 'Customer', 'Shipment', 'Container', 'Received', 'Expected', 'Missing', 'Counted in China photos', 'Counted in India photos', 'AI verdict', 'AI summary', 'Findings', 'Checked by', 'Checked at', 'Checked note', 'Loading photos', 'Receiving photos'];
    const lines = shown.map(({ d, p, loading, verdict }) => [d.createdAt.slice(0, 10), d.document, p?.name, p?.pi, p?.customer, d.shipment, d.container, d.quantity, d.audit?.expectedQuantity, d.audit?.shortfall, d.audit?.loadedSeen, d.audit?.receivedSeen, verdict, d.audit?.summary, d.audit?.findings.join(' | '), d.auditReview?.by, d.auditReview?.at.slice(0, 10), d.auditReview?.note, loading.length, d.photos?.length || 0].map(csvCell).join(','));
    const url = URL.createObjectURL(new Blob(['﻿' + [head.map(csvCell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `india-receiving-audit-${data!.today}.csv`; link.click(); URL.revokeObjectURL(url);
  }
  const chips: [string, number][] = [['All', rows.length], ['Open issues', open.length], ['Mismatch', count('Mismatch')], ['Needs review', count('Needs review')], ['Match', count('Match')], ['Not audited', notAudited]];
  return <>
    <div className="metric-grid">
      <Stat tone="sky" label="India receipts" value={rows.length} note={t('{n} audited by AI', { n: rows.length - notAudited })}/>
      <Stat tone={open.length ? 'red' : 'green'} label="Open issues" value={open.length} note={open.length ? 'Mismatch or photos to check' : 'Nothing to check'}/>
      <Stat tone="green" label="Match" value={count('Match')} note="Photos agree with the loading record"/>
      <Stat tone="orange" label="Not audited" value={notAudited} note="Open a receipt and run the AI audit"/>
    </div>
    <section className="panel"><SectionHeader title="Needs your attention" description="Receipts where the AI found a mistake. They stay here, and in the Action Centre, until someone marks them as checked."/>
      {open.length ? <div className="issue-list">{open.slice(0, 6).map(r => <IssueCard key={r.d.id} row={r} onOpen={() => setDetail(r.d.id)}/>)}</div> : <div className="all-clear"><CheckCircle2 size={18}/>{rows.length ? t('No open issues. Every audited receipt matches or has been checked.') : t('No India receipts recorded yet.')}</div>}
      {open.length > 6 && <p className="muted" style={{ padding: '0 24px 18px' }}>{t('{n} more are in the list below. Choose "Open issues".', { n: open.length - 6 })}</p>}
    </section>
    <section className="panel audit-report"><SectionHeader title="India receiving audit report" description="Every receipt: loaded in China against received in India, checked by AI. The team decides.">
      <div className="inline-actions no-print"><Button variant="outline" onClick={download} disabled={!shown.length}><Download size={14}/>{t('Download CSV')}</Button><Button variant="outline" onClick={() => window.print()}><Printer size={14}/>{t('Print report')}</Button></div></SectionHeader>
      <div className="sample-toolbar no-print"><div className="search-control"><input type="search" aria-label={t('Search receipts')} placeholder={t('Search document, product, PI…')} value={query} onChange={e => setQuery(e.target.value)}/></div>
        <select aria-label={t('Filter by customer')} value={customer} onChange={e => setCustomer(e.target.value)}><option value="">{t('All customers')}</option>{[...new Set(rows.map(r => r.p?.customer).filter(Boolean))].map(c => <option key={c}>{c}</option>)}</select><span className="sample-count">{t('{n} receipts', { n: shown.length })}</span></div>
      <div className="chip-row no-print" role="group" aria-label={t('AI verdict filter')}>{chips.map(([name, n]) => <button key={name} className="chip" aria-pressed={filter === name} onClick={() => setFilter(name)}>{t(name)}<b>{n}</b></button>)}</div>
      <DataTable columns={columns} rows={shown} rowKey={r => r.d.id} emptyMessage="No India receipts match this filter."/>
    </section>
    {detail && <ReceiptDialog id={detail} close={() => setDetail('')}/>}
  </>;
}

/** Loading list audit: what the AI read, every correction, who approved, and PI quantity against loaded and received. */
function LoadingAudit() {
  const { data } = useWorkspace(), { t } = useI18n(), [status, setStatus] = useState('All');
  if (!data || !data.loadingLists.length) return null;
  const lists = data.loadingLists.filter(l => status === 'All' || l.status === status);
  const rows = lists.flatMap(l => l.lines.map(line => ({ l, line, p: data.products.find(p => p.id === line.productId) })));
  function download() {
    const head = ['Date', 'Loading list', 'Shipment', 'Container', 'File', 'List status', 'Created by', 'Decided by', 'Code', 'Product', 'PI', 'Listed', 'Ordered', 'Loaded', 'India received', 'Line status', 'Note'];
    const lines = rows.map(({ l, line, p }) => [l.createdAt.slice(0, 10), l.id, l.shipment, l.container, l.fileName, l.status, l.createdBy, l.decidedBy, line.code, p?.name, p?.pi || line.pi, line.quantity, p?.quantity, p?.loaded, p?.india, line.status, line.note].map(csvCell).join(','));
    const url = URL.createObjectURL(new Blob(['﻿' + [head.map(csvCell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `loading-list-audit-${data!.today}.csv`; link.click(); URL.revokeObjectURL(url);
  }
  const count = (s: string) => data.loadingLists.filter(l => l.status === s).length;
  return <section className="panel audit-report"><SectionHeader title="Loading list audit" description="AI reading, manual corrections and controller approval of every container loading list, with PI, loaded and received quantities."/>
    <div className="sample-toolbar no-print"><select value={status} onChange={e => setStatus(e.target.value)} aria-label={t('Loading list status filter')}>{['All', 'Pending approval', 'Approved', 'Rejected'].map(v => <option key={v} value={v}>{t(v)}</option>)}</select><span className="sample-count">{t('{a} pending · {b} approved · {c} rejected', { a: count('Pending approval'), b: count('Approved'), c: count('Rejected') })}</span><Button variant="outline" onClick={download} disabled={!rows.length}><Download size={14}/>{t('Download CSV')}</Button></div>
    <div className="audit-cards">{lists.map(l => <article key={l.id} className="audit-card">
      <header><div><strong>{l.id} · {l.shipment} / {l.container}</strong><small>{l.fileName} · {l.createdBy} · {displayDate(l.createdAt)}{l.decidedBy ? ` · ${l.decidedBy}` : ''}</small></div><Badge tone={l.status === 'Approved' ? 'green' : l.status === 'Rejected' ? 'red' : 'amber'}>{l.status}</Badge></header>
      <div className="table-wrap"><table className="data-table"><thead><tr>{['Product', 'PI', 'Listed', 'Ordered', 'Loaded', 'India received', 'Status'].map(h => <th key={h} className={['Listed','Ordered','Loaded','India received'].includes(h) ? 'num' : undefined}>{t(h)}</th>)}</tr></thead><tbody>{l.lines.map(line => { const p = data.products.find(x => x.id === line.productId); return <tr key={line.id}><td>{p?.name || line.code || line.description}</td><td>{p?.pi || line.pi || '—'}</td><td className="num">{line.quantity}</td><td className="num">{p?.quantity ?? '—'}</td><td className="num">{p?.loaded ?? '—'}</td><td className="num">{p?.india ?? '—'}</td><td><Badge tone={line.status === 'Matched' ? 'green' : 'red'}>{line.status}</Badge>{line.note && <small> {line.note}</small>}</td></tr>; })}</tbody></table></div>
      <details open={l.status !== 'Approved'}><summary>{t('Audit trail')} ({l.trail.length})</summary><ul>{l.trail.map((e, i) => <li key={i}><strong>{t(e.event)}</strong> · {e.actor} · {displayDate(e.at)}<br/><small>{e.detail}</small></li>)}</ul></details>
    </article>)}</div>
  </section>;
}


export function AuditReport() {
  const { data } = useWorkspace(), { t } = useI18n(), rows = useReceipts(), [tab, setTab] = useState<'receiving' | 'loading'>('receiving');
  if (!data) return null;
  const open = rows.filter(r => r.open).length;
  return <>
    <div className="chip-row no-print" role="tablist" aria-label={t('Audit Report')} style={{ marginBottom: 12 }}>
      <button className="chip" role="tab" aria-selected={tab === 'receiving'} aria-pressed={tab === 'receiving'} onClick={() => setTab('receiving')}>{t('India receiving')}{open > 0 && <b>{open}</b>}</button>
      <button className="chip" role="tab" aria-selected={tab === 'loading'} aria-pressed={tab === 'loading'} onClick={() => setTab('loading')}>{t('Loading lists')}<b>{data.loadingLists.length}</b></button>
    </div>
    {tab === 'receiving' ? <ReceivingReport/> : data.loadingLists.length ? <LoadingAudit/> : <EmptyState title="No loading lists yet" description="Upload a loading list on the Shipments page. Its audit trail appears here."/>}
  </>;
}
