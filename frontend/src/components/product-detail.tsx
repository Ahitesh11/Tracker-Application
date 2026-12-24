import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X, ArrowRight, ClipboardCheck, ExternalLink, Lock } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { useAuth } from '@/components/auth-provider';
import { Badge, Field, OwnerTag, journeyProgress, journeyStages } from '@/components/operations-ui';
import { Button } from '@/components/ui/button';
import { ExceptionForm } from '@/components/exception-form';
import { ActorField, EvidenceField, PhotoField, PhotoList, useRequestId } from '@/components/form-helpers';
import { useI18n } from '@/lib/i18n';
import { displayDate, movementTypes, request, type Product } from '@/services/workspace-api';

const isLink = (value?: string) => Boolean(value && /^https?:\/\//i.test(value));
const tabNames = ['Overview', 'Edit details', 'Update product', 'Record movement', 'Exceptions', 'History'];
function Detail({ product: p, close }: { product: Product; close: () => void }) {
  const { data, mutate, busy, refresh } = useWorkspace(), { can } = useAuth(), { t } = useI18n(), [requestId, renew] = useRequestId();
  const allowedMovements = movementTypes.filter(type => can(`movement.${type}`));
  const actions = p.closed ? (can('product.reopen') ? ['Reopen product line'] : []) : [
    ...(p.authorization !== 'Approved for Production' && !p.measurementDate && can('production.authorize') ? ['Finalise measurement'] : []),
    ...(p.authorization !== 'Approved for Production' && p.measurementDate && can('production.authorize') ? ['Authorize production'] : []),
    ...(p.authorization === 'Approved for Production' && !p.startDate && !p.completionDate && can('production.start') ? ['Start production'] : []),
    ...(p.startDate && !p.completionDate && p.production !== 'Production Completed' && can('production.complete') ? ['Complete production'] : []),
    ...(p.production === 'Production Completed' && p.calledOut < p.quantity && can('callout') ? ['Record vendor call-out'] : []),
    ...(can('delivery.revise') ? ['Revise delivery date'] : []),
    ...(can('product.close') ? ['Close product line'] : []),
  ];
  const [tab, setTab] = useState('Overview'), [action, setAction] = useState(actions[0] || ''), [movement, setMovement] = useState<string>(allowedMovements[0] || 'China receiving'), [error, setError] = useState(''), [saved, setSaved] = useState(''), [photos, setPhotos] = useState<string[]>([]), [productPhotos, setProductPhotos] = useState<string[]>(p.photos || []), [uploading, setUploading] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') {
        const elements = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,textarea,a[href]');
        if (!elements?.length) return;
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [close]);
  const current = actions.includes(action) ? action : actions[0] || '';
  const proofActions = ['Start production', 'Complete production'];
  const balance = p.quantity - p.delivered, noDate = ['Revise delivery date', 'Close product line', 'Reopen product line'], unit = t(p.unit);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (uploading) return; setError(''); setSaved('');
    const form = event.currentTarget, values = Object.fromEntries(new FormData(form));
    try {
      if (tab === 'Edit details') {
        const [category, subcategory] = String(values.lead || `${p.category}|${p.subcategory}`).split('|');
        await mutate('/workspace/products/' + p.id + '/correct', { vendor: values.vendor, name: values.name, dimensions: values.dimensions, specs: values.specs, unit: values.unit, quantity: Number(values.quantity), category, subcategory, ...(can('delivery.revise') ? { required: values.required } : {}), notes: values.notes, actor: values.actor, confirmOverwrite: values.confirmOverwrite === 'on', photos: productPhotos, requestId });
        setSaved(t('Saved. Planning and alerts have been recalculated.'));
      } else if (tab === 'Record movement') {
        const needsPhotos = movement === 'Container loading' || movement === 'India receiving' || movement === 'Customer delivery';
        if (needsPhotos && photos.length === 0) throw new Error(movement === 'Container loading' ? 'Attach at least one photo of the goods loaded in the container.' : movement === 'India receiving' ? 'Attach at least one carton photo of the goods received in India.' : 'Attach at least one carton photo of the goods delivered to the customer.');
        const result = await mutate('/workspace/drafts', { ...values, productId: p.id, type: movement, quantity: Number(values.quantity), photos: needsPhotos ? photos : [], requestId });
        const draft = result?.drafts.find(d => d.requestId === requestId);
        setSaved(t('Movement recorded. The quantities are updated.'));
        setPhotos([]);
        // India receiving: the AI compares the loading photos with these receiving photos right away.
        if (movement === 'India receiving' && draft) { setSaved(t('Movement recorded. The AI is auditing the received goods…')); void request(`/workspace/drafts/${draft.id}/audit`, {}).then(() => refresh()).then(() => setSaved(t('Movement recorded and audited by AI. See the Audit Report.'))).catch(() => setSaved(t('Movement recorded. The AI audit could not run; run it from the Audit Report.'))); }
      } else {
        if (proofActions.includes(current) && photos.length === 0) throw new Error(current === 'Start production' ? 'Attach at least one photo proving production has started.' : 'Attach at least one photo proving production is complete.');
        await mutate(`/workspace/products/${p.id}/update`, { ...values, action: current, quantity: Number(values.quantity || 0), shortClose: values.shortClose === 'on', photos, requestId });
        setSaved(t('Saved. Planning and alerts have been recalculated.')); setPhotos([]);
      }
      renew(); if (tab !== 'Edit details') form.reset();
    } catch (e) { setError(e instanceof Error ? e.message : t('Unable to save.')); }
  }
  const progress = journeyProgress(p);
  const exceptions = data?.exceptions.filter(e => e.Product_ID === p.id) || [];
  const openExceptions = exceptions.filter(e => e.Status === 'Open').length;
  return <div className="drawer-backdrop" onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <aside className="product-drawer" ref={panel} role="dialog" aria-modal="true" aria-labelledby="product-title">
      <div className="drawer-header"><div><span className="eyebrow">{p.pi} · {p.id}</span><h2 id="product-title">{p.name}</h2><p>{p.customer} <ArrowRight size={13}/> {p.vendor}</p></div><Button variant="ghost" size="icon" aria-label={t('Close product details')} onClick={close}><X size={20}/></Button></div>
      <div className="drawer-tabs" role="tablist" aria-label={t('Product details')}>{tabNames.filter(name => name !== 'Edit details' || (can('product.edit') && !p.closed)).map(name => <button key={name} role="tab" id={`detail-${name.replaceAll(' ', '-')}`} aria-selected={tab === name} aria-controls="detail-panel" onClick={() => { setTab(name); setError(''); setSaved(''); setPhotos([]); }}>{t(name)}{name === 'Exceptions' && openExceptions > 0 ? ` (${openExceptions})` : ''}</button>)}</div>
      <div className="drawer-body" role="tabpanel" id="detail-panel" aria-labelledby={`detail-${tab.replaceAll(' ', '-')}`}>
        {tab === 'Overview' && <>
          <PhotoList paths={p.photos}/>
          <div className="detail-badges"><Badge>{p.planning.stage}</Badge><Badge>{p.planning.risk}</Badge>{p.quarantined > 0 && <Badge tone="amber">{t('{n} in quarantine', { n: p.quarantined })}</Badge>}{openExceptions > 0 && <Badge tone="red">{t('{n} open exceptions', { n: openExceptions })}</Badge>}</div>
          {p.closed && <div className="info-banner"><Lock size={18}/><span>{t('Closed on {date} by {name}.', { date: displayDate(p.closed), name: p.closedBy })} {t(p.closedReason)}</span></div>}
          <div className="quantity-flow">{[['Ordered', p.quantity], ['Called out', p.calledOut], ['China', p.china], ['Loaded', p.loaded], ['India', p.india], ['Delivered', p.delivered]].map(([label, value]) => <div key={label}><strong>{value}</strong><span>{t(String(label))}</span></div>)}</div>
          <div className="step-list">{[...journeyStages.map((s, i) => ({ ...s, complete: progress[i] === 'done' })), { step: 'Closed', owner: '' as const, proof: '', complete: Boolean(p.closed) }].map(s => <div className={s.complete ? 'done' : ''} key={s.step}><span>{s.complete ? '✓' : '○'}</span><div className="step-text"><strong>{t(s.step)}</strong>{(s.owner || s.proof) && <em className="step-meta">{s.owner && <OwnerTag owner={s.owner}/>}{s.proof && <small>{t(s.proof)}</small>}</em>}</div></div>)}</div>
          {p.source && Object.keys(p.source.extra).length > 0 && <details className="muted"><summary>{t('Source data from the PI file ({n} columns)', { n: Object.keys(p.source.extra).length })}</summary><dl className="detail-grid">{Object.entries(p.source.extra).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><small>{p.source.file}{p.source.sheet ? ` · ${p.source.sheet}` : ''}{p.source.row ? ` · ${t('row {n}', { n: p.source.row })}` : ''}</small></details>}
          {!p.closed && <div className="next-action-card"><span className="eyebrow">{t('NEXT ACTION')}</span><h3>{t(p.nextAction)}</h3><p>{t(p.owner)} · {t('Due {date}', { date: displayDate(p.deadline) })}</p></div>}
          <dl className="detail-grid">{[['Required delivery', displayDate(p.required)], ['Latest production start', displayDate(p.planning.latestStart)], ['Latest completion', displayDate(p.planning.latestComplete)], ['Manufacturing / logistics', t('{a} / {b} days (+{c} confirmation)', { a: p.planning.manufacturing, b: p.planning.logistics, c: p.planning.confirmation })], ['Production status', t(p.production)], ['Vendor call-out', p.calledOut ? `${p.calledOut} / ${p.quantity}${p.vendorCommitDate ? ' · ' + t('vendor promised {date}', { date: displayDate(p.vendorCommitDate) }) : ''}` : t('Not called out')], ['Original customer date', displayDate(p.originalRequired)], ['Specifications', p.specs], ['Dimensions', p.dimensions], ['Order', p.order], ['Shipment', p.shipment ? `${p.shipment}${p.container ? ' · ' + p.container : ''}` : t('Not allocated')]].map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value || '—'}</dd></div>)}</dl>
        </>}
        {tab === 'Edit details' && can('product.edit') && !p.closed && <form className="op-form" onSubmit={submit}>
          {p.source && <div className="info-banner" role="note"><ClipboardCheck size={18}/><span>{t('Imported from {file}. Values marked ✓ were checked when the PI was imported; changing them needs your confirmation below. Every correction is kept in History with the old value.', { file: p.source.file || t('a PI file') })}</span></div>}
          {(['vendor', 'name', 'dimensions', 'specs'] as const).map(key => <Field key={key} label={`${t(({ vendor: 'Vendor name', name: 'Product name', dimensions: 'Dimensions', specs: 'Specifications' })[key])}${p.source?.verified.includes(key) ? ' ✓' : ''}`}><input name={key} defaultValue={p[key]} required={key === 'vendor' || key === 'name'} maxLength={key === 'specs' ? 1000 : 200}/></Field>)}
          <div className="form-grid">
            <Field label={`${t('Quantity')}${p.source?.verified.includes('quantity') ? ' ✓' : ''}`}><input type="number" name="quantity" min={Math.max(1, p.calledOut, p.china, p.loaded, p.india, p.delivered)} max="1000000" step="1" defaultValue={p.quantity} required/></Field>
            <Field label={`${t('Unit')}${p.source?.verified.includes('unit') ? ' ✓' : ''}`}><input name="unit" defaultValue={p.unit} required maxLength={20}/></Field>
            <Field label={`${t('Category')}${p.source?.verified.includes('category') ? ' ✓' : ''}`}><select name="lead" defaultValue={`${p.category}|${p.subcategory}`}>{(data?.leads || []).map(x => <option key={x.category + x.subcategory} value={`${x.category}|${x.subcategory}`}>{t(x.category)} / {t(x.subcategory)}</option>)}</select></Field>
            {can('delivery.revise') && <Field label={`${t('Required delivery')}${p.source?.verified.includes('required') ? ' ✓' : ''}`}><input type="date" name="required" defaultValue={p.required} required/></Field>}
          </div>
          <PhotoField onBusyChange={setUploading} kind="product" label="Product photos" paths={productPhotos} setPaths={setProductPhotos}/>
          <Field label="Update note"><textarea name="notes" required maxLength={2000}/></Field><ActorField/>
          {p.source && p.source.verified.length > 0 && <label className="check-field"><input type="checkbox" name="confirmOverwrite"/><span>{t('I confirm that I may change values that were verified when this PI was imported')}</span></label>}
          {error && <div className="error-banner" role="alert">{t(error)}</div>}{saved && <div className="success-banner" role="status">{saved}</div>}
          <Button type="submit" disabled={busy || uploading}>{t('Save product update')}</Button>
        </form>}
        {(tab === 'Update product' || tab === 'Record movement') && (tab === 'Update product' ? actions.length === 0 : allowedMovements.length === 0 || Boolean(p.closed))
          ? <div className="info-banner"><Lock size={18}/><span>{p.closed ? t('This product line is closed.') : t('Your role has no actions here.')}</span></div>
          : (tab === 'Update product' || tab === 'Record movement') && <form className="op-form" onSubmit={submit} key={tab + current + movement}>
          {tab === 'Update product' ? <><div className="info-banner" role="note"><ClipboardCheck size={18}/>{t('Single update: applies to this product only. To update many products together, select them in the table and use Bulk update.')}</div><Field label="What happened?"><select value={current} onChange={e => { setAction(e.target.value); setSaved(''); setPhotos([]); }}>{actions.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></Field>
            {current === 'Revise delivery date' && <Field label="Customer-confirmed required date"><input type="date" name="required" defaultValue={p.required} required/></Field>}
            {current === 'Record vendor call-out' && <div className="form-grid"><Field label={t('Units called out (up to {n})', { n: p.quantity - p.calledOut })}><input type="number" name="quantity" min="1" max={p.quantity - p.calledOut} step="1" defaultValue={p.quantity - p.calledOut} required/></Field><Field label="Vendor promises delivery by"><input type="date" name="vendorCommitDate" min={data?.today}/></Field></div>}
            {current === 'Close product line' && <>{balance > 0 && <label className="check-field"><input type="checkbox" name="shortClose"/><span>{t('Close with the remaining {n} undelivered (short close)', { n: `${balance} ${unit}` })}</span></label>}<div className="info-banner"><ClipboardCheck size={18}/>{t('Closing needs: no open exceptions, no pending drafts and no goods left in a warehouse or in transit.')}</div></>}
            {!noDate.includes(current) && <Field label="Actual event date"><input type="date" name="date" defaultValue={data?.today} min={(current === 'Complete production' ? p.startDate : '') || undefined} max={data?.today} required/></Field>}
            {proofActions.includes(current) && <PhotoField kind="product" label={current === 'Start production' ? 'Photos proving production has started' : 'Photos proving production is complete'} required paths={photos} setPaths={setPhotos} onBusyChange={setUploading}/>}
            {current !== 'Revise delivery date' && <EvidenceField/>}
          </> : <>
            <div className="info-banner"><ClipboardCheck size={18}/>{t('Quantities change as soon as you save. Check the quantity and the document first.')}</div>
            <Field label="Movement"><select value={movement} onChange={e => { setMovement(e.target.value); setSaved(''); setPhotos([]); }}>{allowedMovements.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></Field>
            <div className="form-grid"><Field label={`${t('Quantity')} (${unit})`}><input type="number" name="quantity" min="1" max={p.quantity} step="1" required defaultValue="1"/></Field><Field label="Carton reference (optional)"><input name="carton" maxLength={100} placeholder="CTN-…"/></Field></div>
            <Field label="Unique receipt / document reference"><input name="document" maxLength={200} required placeholder={t('e.g. CN-RECEIPT-20261024-01')}/></Field>
            {movement === 'Container loading' && <div className="form-grid"><Field label="Shipment reference"><input name="shipment" defaultValue={p.shipment} required maxLength={100}/></Field><Field label="Container number"><input name="container" defaultValue={p.container} required maxLength={100}/></Field></div>}
            {movement === 'Container loading' && <PhotoField kind="loading" label="Photos of the goods loaded in the container" required paths={photos} setPaths={setPhotos}/>}
            {movement === 'India receiving' && <PhotoField kind="receiving" label="Carton photos of the goods received in India" required paths={photos} setPaths={setPhotos}/>}
            {movement === 'Customer delivery' && <PhotoField kind="receiving" label="Carton photos of the goods delivered to the customer" required paths={photos} setPaths={setPhotos}/>}
            <EvidenceField/>
          </>}
          <ActorField/>
          <Field label="Evidence / update note"><textarea name="notes" required maxLength={2000} rows={4} placeholder={t('What changed? Include the evidence or document reference.')}/></Field>
          {error && <div className="error-banner" role="alert">{t(error)}</div>}{saved && <div className="success-banner" role="status">{saved}</div>}
          <Button type="submit" disabled={busy}>{busy ? t('Saving…') : tab === 'Record movement' ? t('Record movement') : current === 'Close product line' ? t('Close product line') : t('Save product update')}</Button>
        </form>}
        {tab === 'Exceptions' && <>
          {exceptions.length === 0 ? <p className="muted">{t('No exceptions for this product.')}</p> : <div className="exception-list">{exceptions.map(e => <article key={e.Exception_ID}><div><strong>{t(e.Problem_Type)}</strong><Badge tone={e.Status === 'Open' ? (e.Deadline < (data?.today || '') ? 'red' : 'amber') : 'green'}>{e.Status}</Badge></div><p>{e.Description}</p><small>{e.Responsible_Person} · {t('fix by {date}', { date: displayDate(e.Deadline) })}{e.Quarantine === 'yes' ? ` · ${t('{n} quarantined', { n: e.Quantity })}` : ''}{e.Resolution_Notes ? ` · ${e.Resolution_Notes}` : ''}</small></article>)}</div>}
          {!p.closed && can('exception.raise') && <><h3 className="drawer-subtitle">{t('Raise a new exception')}</h3><ExceptionForm productId={p.id}/></>}
        </>}
        {tab === 'History' && <div className="activity-timeline">{data?.activity.filter(a => a.productId === p.id).map(a => <article key={a.id}><span className="timeline-dot"/><strong>{t(a.action)}{a.quantity ? ` · ${a.quantity} ${unit}` : ''}</strong><small>{displayDate(a.at)} · {a.actor} · {a.document || t(a.source)}</small><p>{a.notes}</p>{a.evidence && (isLink(a.evidence) ? <a className="text-link" href={a.evidence} target="_blank" rel="noreferrer noopener">{t('Evidence')} <ExternalLink size={13}/></a> : <small>{t('Evidence')}: {a.evidence}</small>)}<PhotoList paths={a.photos}/></article>)}{!data?.activity.some(a => a.productId === p.id) && <p className="muted">{t('No events yet.')}</p>}</div>}
      </div>
    </aside>
  </div>;
}
export function ProductDetail() {
  const { data, selected, select } = useWorkspace();
  const p = data?.products.find(p => p.id === selected);
  // Stable setter avoids resetting focus when workspace data refreshes.
  const close = useRef(() => select('')).current;
  return p ? <Detail key={p.id} product={p} close={close}/> : null;
}
