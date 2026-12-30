import { useEffect, useRef, useState } from 'react';
import { useDialogGuard } from '@/components/dialog-guard';
import { Download, Printer, X } from 'lucide-react';
import { Field } from '@/components/operations-ui';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { buildStickerPdf, countPages, countStickers, expandStickers, maxBoxes, maxStickers, stickerLayouts, stickerSize, type BoxCounts, type CopyMode, type LayoutId, type StickerOptions, type StickerPhoto } from '@/lib/stickers';
import { downloadBlob } from '@/lib/dispatch-pdf';
import { request, type Product } from '@/services/workspace-api';

/** The product photo as a small JPEG, ready to place on a sticker. */
async function loadPhoto(path: string): Promise<StickerPhoto> {
  const { url } = await request<{ url: string }>(`/evidence/url?path=${encodeURIComponent(path)}`);
  const bitmap = await createImageBitmap(await (await fetch(url)).blob()), scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  const c = canvas.getContext('2d')!; c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL('image/jpeg', 0.8), width: canvas.width, height: canvas.height };
}

const saved = () => { try { const value = localStorage.getItem('tracker.stickerLayout'); return stickerLayouts.some(l => l.id === value) ? value as LayoutId : '2x5'; } catch { return '2x5' as LayoutId; } };

/** Choose a sheet layout, look at the first page, then download or print the stickers of these products. */
export function StickerDialog({ products, close }: { products: Product[]; close: () => void }) {
  const { guard, requestClose } = useDialogGuard(close);
  const { t } = useI18n(), dialog = useRef<HTMLDialogElement>(null), photos = useRef(new Map<string, StickerPhoto>());
  const [layout, setLayout] = useState<LayoutId>(saved), [mode, setMode] = useState<CopyMode>('piece'), [start, setStart] = useState(1);
  const [boxes, setBoxes] = useState<BoxCounts>({});
  const [showVendor, setShowVendor] = useState(false), [withPhoto, setWithPhoto] = useState(true), [cutLines, setCutLines] = useState(true);
  const [preview, setPreview] = useState(''), [busy, setBusy] = useState(''), [error, setError] = useState(''), [missing, setMissing] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const size = stickerSize(layout), total = countStickers(products, mode, boxes), tooMany = total > maxStickers, pages = countPages(total, layout, start);
  const photoFits = layout === '2x5' || layout === '1x10', local = /^(localhost|127\.|0\.0\.0\.0)/.test(location.hostname);

  async function photosFor(list: Product[]) {
    if (!withPhoto || !photoFits) return undefined;
    const queue = list.filter(p => p.photos?.length && !photos.current.has(p.id)); let failed = 0;
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) { try { photos.current.set(p.id, await loadPhoto(p.photos![0])); } catch { failed++; } }
    }));
    setMissing(failed);
    return photos.current;
  }
  const options = (found?: Map<string, StickerPhoto>): StickerOptions => ({ layout, mode, start, origin: location.origin, showVendor, cutLines, photos: found });

  // the preview is the real first sheet
  useEffect(() => {
    let alive = true, url = '';
    const timer = setTimeout(async () => {
      try {
        const first = expandStickers(products, mode, Math.max(1, size.perPage - start + 1), boxes), ids = new Set(first.map(s => s.product.id));
        const blob = await buildStickerPdf(first, options(await photosFor(products.filter(p => ids.has(p.id)))));
        if (alive) { url = URL.createObjectURL(blob); setPreview(url); }
      } catch (e) { if (alive) setError(e instanceof Error ? e.message : 'The stickers could not be created.'); }
    }, 250);
    return () => { alive = false; clearTimeout(timer); if (url) URL.revokeObjectURL(url); };
  }, [products, layout, mode, start, showVendor, withPhoto, cutLines, boxes]);

  async function make(action: 'download' | 'print') {
    // the tab has to be opened during the click, or the browser blocks it
    const tab = action === 'print' ? window.open('', '_blank') : null;
    setError(''); setBusy(action);
    try {
      const blob = await buildStickerPdf(expandStickers(products, mode, maxStickers, boxes), options(await photosFor(products)));
      if (tab) { const url = URL.createObjectURL(blob); tab.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000); }
      else downloadBlob(blob, `stickers-${[...new Set(products.map(p => p.pi))].slice(0, 3).join('-').replace(/[^\w-]+/g, '_') || 'products'}-${layout}.pdf`);
    } catch (e) { tab?.close(); setError(e instanceof Error ? e.message : 'The stickers could not be created.'); } finally { setBusy(''); }
  }
  const choose = (value: LayoutId) => { setLayout(value); setStart(1); try { localStorage.setItem('tracker.stickerLayout', value); } catch { /* the choice is just not remembered */ } };
  const check = (label: string, value: boolean, set: (v: boolean) => void) => <label className="show-done"><input type="checkbox" checked={value} onChange={e => set(e.target.checked)}/>{t(label)}</label>;

  return <dialog className="op-dialog" style={{ width: 'min(980px, 96vw)', maxWidth: '96vw' }} ref={dialog} {...guard}>
    <div className="dialog-heading"><div><span className="eyebrow">{t('STICKERS')}</span><h2>{t('Product stickers (A4)')}</h2><p className="muted">{t('{n} product lines', { n: products.length })} · {[...new Set(products.map(p => p.customer))].slice(0, 3).join(', ')}</p></div><Button variant="ghost" size="icon" onClick={requestClose} aria-label={t('Close')}><X size={20}/></Button></div>
    <div className="op-form sticker-body">
      <div className="sticker-options">
        <Field label="Sheet layout (columns × rows)"><select value={layout} onChange={e => choose(e.target.value as LayoutId)}>{stickerLayouts.map(l => { const s = stickerSize(l.id); return <option key={l.id} value={l.id}>{l.cols} × {l.rows} · {s.perPage} / A4 · {Math.round(s.w)} × {Math.round(s.h)} mm</option>; })}</select></Field>
        <Field label="How many stickers"><select value={mode} onChange={e => setMode(e.target.value as CopyMode)}><option value="piece">{t('One for every piece (1 / N)')}</option><option value="line">{t('One for every product line')}</option></select></Field>
        {mode === 'piece' && <fieldset className="sticker-boxes"><legend>{t('Boxes per piece')}</legend>
          <small className="muted">{t('If the parts of one piece arrive in separate boxes, enter the number of boxes. Each box gets its own sticker.')}</small>
          <div>{products.map(p => <label key={p.id}><span>{p.name} <small className="muted">{p.id} · {p.quantity} {p.unit}</small></span><input type="number" min={1} max={maxBoxes} value={boxes[p.id] ?? 1} onFocus={e => e.target.select()} onChange={e => setBoxes(old => ({ ...old, [p.id]: Math.min(maxBoxes, Math.max(1, Math.floor(Number(e.target.value)) || 1)) }))}/></label>)}</div>
        </fieldset>}
        <Field label="Start at position on the first sheet"><input type="number" min={1} max={size.perPage} value={start} onChange={e => setStart(Math.min(size.perPage, Math.max(1, Math.floor(Number(e.target.value)) || 1)))}/></Field>
        {photoFits && check('Product photo', withPhoto, setWithPhoto)}
        {layout !== '2x20' && check('Vendor name', showVendor, setShowVendor)}
        {check('Cut lines', cutLines, setCutLines)}
        <p className="sticker-total" role="status"><strong>{t('{n} stickers', { n: total.toLocaleString('en-IN') })}</strong> · {t('{n} A4 sheets', { n: pages })}</p>
        {tooMany && <div className="error-banner" role="alert">{t('One file holds up to {n} stickers. Select fewer products, or choose one sticker per product line.', { n: maxStickers })}</div>}
        {layout === '2x20' && <p className="muted">{t('This size only has room for the customer name, product ID, number and a small QR code.')}</p>}
        {missing > 0 && <p className="muted">{t('{n} photos could not be loaded and are left out.', { n: missing })}</p>}
        {local && <div className="info-banner" role="note">{t('You are on a local address, so the QR codes will only open on this computer. Create the stickers from the online app for scanning on a phone.')}</div>}
        {error && <div className="error-banner" role="alert">{t(error)}</div>}
        <div className="inline-actions">
          <Button onClick={() => void make('download')} disabled={Boolean(busy) || !total || tooMany}><Download size={15}/>{busy === 'download' ? t('Creating PDF…') : t('Download PDF')}</Button>
          <Button variant="outline" onClick={() => void make('print')} disabled={Boolean(busy) || !total || tooMany}><Printer size={15}/>{busy === 'print' ? t('Creating PDF…') : t('Print')}</Button>
        </div>
        <small className="muted">{t('Print at “Actual size” (100%) so the stickers match the sheet.')}</small>
      </div>
      <div className="sticker-preview">{preview ? <iframe title={t('Preview of the first sheet')} src={`${preview}#toolbar=0&navpanes=0&view=Fit`}/> : <div className="skeleton"/>}<small className="muted">{t('Preview of the first sheet')}</small></div>
    </div>
  </dialog>;
}
