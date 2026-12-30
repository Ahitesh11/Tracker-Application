import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useDialogGuard } from '@/components/dialog-guard';
import { CheckCircle2, X } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { Field } from '@/components/operations-ui';
import { Button } from '@/components/ui/button';
import { ActorField, PhotoField, useRequestId } from '@/components/form-helpers';
import { useI18n } from '@/lib/i18n';
import { request, type Product } from '@/services/workspace-api';

interface Outcome { created: number; skipped: { id: string; name: string; error: string }[] }
const common = (values: string[]) => (values.length && values.every(v => v === values[0]) ? values[0] : '');

/** India receiving for many products at once: one document and one set of photos, the quantity still on the way is received for each product. */
export function BulkReceiving({ products, close }: { products: Product[]; close: () => void }) {
  const { guard, requestClose } = useDialogGuard(close);
  const { refresh } = useWorkspace(), { t } = useI18n(), dialog = useRef<HTMLDialogElement>(null), [requestId] = useRequestId();
  const [busy, setBusy] = useState(false), [uploading, setUploading] = useState(false), [error, setError] = useState(''), [outcome, setOutcome] = useState<Outcome | null>(null), [photos, setPhotos] = useState<string[]>([]);
  useEffect(() => { dialog.current?.showModal(); }, []);
  // What is still on the way for each product: loaded in China and not received in India yet.
  const rows = useMemo(() => products.map(p => ({ p, quantity: p.loaded - p.india })), [products]);
  const ready = rows.filter(r => !r.p.closed && r.quantity > 0);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError('');
    if (!photos.length) { setError('Attach at least one photo of the goods received in India.'); return; }
    setBusy(true);
    try {
      const values = Object.fromEntries(new FormData(e.currentTarget));
      const result = await request<{ bulk?: Outcome }>('/workspace/drafts/bulk', { ...values, photos, ids: ready.map(r => r.p.id), requestId });
      setOutcome(result.bulk || { created: ready.length, skipped: [] }); await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : t('Unable to create product.')); } finally { setBusy(false); }
  }
  return <dialog className="op-dialog" style={{ width: 'min(760px, 96vw)' }} ref={dialog} {...guard}>
    <div className="dialog-heading"><div><span className="eyebrow">{t('BULK RECEIVING')}</span><h2>{t('Receive {n} products with photos', { n: products.length })}</h2></div><Button variant="ghost" size="icon" onClick={requestClose} aria-label={t('Close')}><X size={20}/></Button></div>
    {outcome ? <div className="op-form">
      <div className="success-banner" role="status"><CheckCircle2 size={16}/> {t('{n} products received. The India quantities are updated.', { n: outcome.created })}</div>
      {outcome.skipped.length > 0 && <><p className="muted">{t('{n} products were skipped because the update is not allowed for them:', { n: outcome.skipped.length })}</p>
        <ul className="bulk-skipped">{outcome.skipped.map(s => <li key={s.id}><strong>{s.name}</strong> · <small>{s.id}</small><br/><span className="muted">{t(s.error)}</span></li>)}</ul></>}
      <Button onClick={close}>{t('Done')}</Button>
    </div> : <form className="op-form" onSubmit={submit}>
      <div className="info-banner" role="note">{t('One document and one set of photos are used for every selected product. Each product is received for the quantity still on the way to India.')}</div>
      <div className="table-wrap" style={{ maxHeight: 220 }}><table className="data-table"><thead><tr>{['Product', 'PI', 'On the way'].map(h => <th key={h} className={['On the way'].includes(h) ? 'num' : undefined}>{t(h)}</th>)}</tr></thead>
        <tbody>{rows.map(({ p, quantity }) => <tr key={p.id}><td>{p.name}</td><td>{p.pi}</td><td className="num">{p.closed ? <span className="muted">{t('Closed')}</span> : quantity > 0 ? `${quantity} ${p.unit}` : <span className="muted">{t('Nothing on the way')}</span>}</td></tr>)}</tbody></table></div>
      <div className="form-grid">
        <Field label={t('Document reference')}><input name="document" required maxLength={200} placeholder={t('Receipt or packing list number')}/></Field>
        <Field label={t('Shipment')}><input name="shipment" maxLength={100} defaultValue={common(products.map(p => p.shipment))}/></Field>
        <Field label={t('Container')}><input name="container" maxLength={100} defaultValue={common(products.map(p => p.container))}/></Field>
      </div>
      <PhotoField kind="receiving" label="Photos of the goods received in India" required max={20} paths={photos} setPaths={setPhotos} onBusyChange={setUploading}/>
      <Field label={t('Update note')}><textarea name="notes" rows={2} maxLength={200}/></Field>
      <ActorField/>
      {error && <div className="error-banner" role="alert">{t(error)}</div>}
      <Button type="submit" disabled={busy || uploading || !ready.length}>{busy ? t('Saving…') : t('Receive {n} products', { n: ready.length })}</Button>
    </form>}
  </dialog>;
}
