import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useDialogGuard } from '@/components/dialog-guard';
import { CheckCircle2, Download, Trash2, X } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { Field } from '@/components/operations-ui';
import { Button } from '@/components/ui/button';
import { ActorField, useRequestId } from '@/components/form-helpers';
import { useI18n } from '@/lib/i18n';
import { downloadDispatchPdf } from '@/lib/dispatch-pdf';
import { request, type Dispatch, type Product } from '@/services/workspace-api';

const left = (p: Product) => p.india - p.delivered;

/** Dispatch from Customer Delivery: the selected products become a dispatch note (one per customer). The PDF downloads at once and the note is kept in History. */
export function DispatchDialog({ products, close, onHistory }: { products: Product[]; close: () => void; onHistory: () => void }) {
  const { guard, requestClose } = useDialogGuard(close);
  const { data } = useWorkspace(), { t } = useI18n(), dialog = useRef<HTMLDialogElement>(null), [requestId] = useRequestId();
  const ready = useMemo(() => products.filter(p => left(p) > 0 && !p.closed), [products]);
  const [quantity, setQuantity] = useState<Record<string, number>>(() => Object.fromEntries(ready.map(p => [p.id, left(p)]))), [removed, setRemoved] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [issued, setIssued] = useState<Dispatch[]>([]), [finished, setFinished] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const lines = ready.filter(p => !removed.has(p.id)), customers = [...new Set(lines.map(p => p.customer))];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError('');
    const bad = lines.find(p => !Number.isSafeInteger(quantity[p.id]) || quantity[p.id] < 1 || quantity[p.id] > left(p));
    if (bad) { setError(t('{name}: enter a quantity from 1 to {max}.', { name: bad.name, max: left(bad) })); return; }
    const values = Object.fromEntries(new FormData(e.currentTarget)); setBusy(true);
    const made: Dispatch[] = [];
    try {
      for (const [k, customer] of customers.entries()) {
        const { dispatch } = await request<{ dispatch: Dispatch }>('/dispatches', { ...values, requestId: `${requestId}-${k}`, lines: lines.filter(p => p.customer === customer).map(p => ({ productId: p.id, quantity: quantity[p.id] })) });
        made.push(dispatch); setIssued([...made]);
        await downloadDispatchPdf(dispatch);
      }
      setFinished(true);
    } catch (err) { setError(err instanceof Error ? err.message : t('Request failed.')); } finally { setBusy(false); }
  }
  return <dialog className="op-dialog" style={{ width: 'min(900px, 96vw)' }} ref={dialog} {...guard}>
    <div className="dialog-heading"><div><span className="eyebrow">{t('DISPATCH')}</span><h2>{t('Dispatch {n} products', { n: lines.length })}</h2></div><Button variant="ghost" size="icon" onClick={requestClose} aria-label={t('Close')}><X size={20}/></Button></div>
    {finished ? <div className="op-form">
      <div className="success-banner" role="status"><CheckCircle2 size={16}/> {t('{n} dispatch notes created and downloaded. They are saved in the History tab.', { n: issued.length })}</div>
      <ul className="bulk-skipped">{issued.map(d => <li key={d.id}><strong>{d.id}</strong> · {d.customer} · {d.totalQuantity} {t('units')} <Button variant="ghost" size="sm" onClick={() => void downloadDispatchPdf(d)}><Download size={14}/>{t('Download PDF')}</Button></li>)}</ul>
      <div className="inline-actions"><Button onClick={() => { onHistory(); close(); }}>{t('Open History')}</Button><Button variant="outline" onClick={close}>{t('Done')}</Button></div>
    </div> : <form className="op-form" onSubmit={submit}>
      <div className="info-banner" role="note">{t('A dispatch note (PDF) is created for each customer. It does not change stock: record the delivery itself as before.')}</div>
      {products.length > ready.length && <p className="muted">{t('{n} selected products have nothing in the India warehouse and are left out.', { n: products.length - ready.length })}</p>}
      {customers.length > 1 && <p className="muted">{t('You selected {n} customers: one dispatch note is created for each.', { n: customers.length })}</p>}
      <div className="table-wrap" style={{ maxHeight: 260 }}><table className="data-table"><thead><tr>{['Product', 'Customer / PI', 'In India', 'Dispatch qty', ''].map((h, i) => <th key={i} className={['In India','Dispatch qty'].includes(h) ? 'num' : undefined}>{t(h)}</th>)}</tr></thead>
        <tbody>{lines.map(p => <tr key={p.id}><td>{p.name}</td><td><div className="cell-stack"><span>{p.customer}</span><small>{p.pi}</small></div></td><td className="num">{left(p)} {p.unit}</td>
          <td className="num"><input type="number" min={1} max={left(p)} step={1} value={quantity[p.id] ?? ''} onChange={e => setQuantity(q => ({ ...q, [p.id]: Number(e.target.value) }))} style={{ width: 90 }} aria-label={t('Dispatch qty')}/></td>
          <td><Button type="button" variant="ghost" size="icon" aria-label={t('Remove row')} onClick={() => setRemoved(r => new Set(r).add(p.id))}><Trash2 size={15}/></Button></td></tr>)}</tbody></table></div>
      <div className="form-grid">
        <Field label={t('Dispatch date')}><input name="date" type="date" required defaultValue={data?.today} max={data?.today}/></Field>
        <Field label={t('Transporter')}><input name="transporter" maxLength={200}/></Field>
        <Field label={t('Vehicle number')}><input name="vehicle" maxLength={100}/></Field>
        <Field label={t('Driver name')}><input name="driver" maxLength={100}/></Field>
        <Field label={t('Driver phone')}><input name="phone" maxLength={40} inputMode="tel"/></Field>
      </div>
      <Field label={t('Delivery address')}><textarea name="address" rows={2} maxLength={500}/></Field>
      <Field label={t('Notes')}><textarea name="notes" rows={2} maxLength={1000}/></Field>
      <ActorField/>
      {error && <div className="error-banner" role="alert">{t(error)}{issued.length > 0 && ` ${t('Already created: {ids}.', { ids: issued.map(d => d.id).join(', ') })}`}</div>}
      <Button type="submit" disabled={busy || !lines.length}>{busy ? t('Creating PDF…') : t('Create dispatch note PDF')}</Button>
    </form>}
  </dialog>;
}
