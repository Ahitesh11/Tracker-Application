import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useDialogGuard } from '@/components/dialog-guard';
import { Check, Download, Eye, EyeOff, FileUp, ImagePlus, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { Field } from '@/components/operations-ui';
import { Button } from '@/components/ui/button';
import { ActorField, useRequestId } from '@/components/form-helpers';
import { MappingPanel, SourceViewer, type Focus, type SourceDoc } from '@/components/import-pi-parts';
import { useI18n } from '@/lib/i18n';
import { cropPictures, guessCategory, jpeg, matchCategory, readImages, readPdf, renderPdfPages, type PiResult, type PiRow } from '@/lib/pi-parser';
import { openPiWorkbook } from '@/lib/pi-excel-file';
import { pdfToSheet } from '@/lib/pdf-grid';
import { alias, applySuggestions, classify, detectTables, documentFields, emptyMemory, extractRows, lineKey, mappingToLearn, missingColumns, type DetectedTable, type Flag, type ImportField, type ImportMemory, type SourceRow } from '@/lib/pi-columns';
import { downloadPiTemplate } from '@/lib/pi-template';
import { request, type Product } from '@/services/workspace-api';
import type { ExcelSheet } from '@/lib/pi-excel';

/** The fields of a row a person can check. `lead` is the lead-time category ("Furniture|Sofa"). */
type F = 'vendor' | 'name' | 'dimensions' | 'specs' | 'quantity' | 'unit' | 'lead' | 'required';
const checked: F[] = ['vendor', 'name', 'dimensions', 'specs', 'quantity', 'unit', 'lead', 'required'];
interface Line {
  id: string; vendor: string; name: string; dimensions: string; specs: string; quantity: number; unit: string; lead: string; photo: string; required: string;
  /** Source cells no application field took. They are saved with the product. */
  extra: Record<string, string>;
  /** Values the file did not give, or gave unclearly. They stay empty / marked until a person fills or confirms them. */
  flags: Partial<Record<F, Flag>>;
  /** What was read from the file, to record what a person corrected. */
  original: Record<F, string>;
  touched: F[]; imageKey?: string; allowDup?: boolean;
  src?: { sheet: number; sheetName: string; row: number } | { page: number };
}
const isSheet = (f: File) => /\.(xlsx|xlsm|xls|csv|tsv)$/i.test(f.name) || f.type.includes('spreadsheetml') || f.type === 'text/csv';
const cell = 'w-full min-w-0 rounded-md border border-[var(--border)] bg-white px-2 py-1 text-sm';
const leadLabel = (lead: string) => lead.replace('|', ' / ');
const bulkFields: [F, string][] = [['vendor', 'Vendor'], ['name', 'Product name'], ['dimensions', 'Dimensions'], ['specs', 'Specifications'], ['quantity', 'Qty'], ['unit', 'Unit'], ['required', 'Required delivery'], ['lead', 'Category']];

type Leads = { category: string; subcategory: string }[];
/** A row read from a sheet, as an editable line. Nothing is invented: a value the file does not hold stays empty and is marked. */
function sheetLine(r: SourceRow, leads: Leads, memory: ImportMemory): Line {
  const v = r.values, flags: Line['flags'] = {};
  if (r.flags.vendor) flags.vendor = r.flags.vendor; if (r.flags.quantity) flags.quantity = r.flags.quantity; if (r.flags.unit) flags.unit = r.flags.unit; if (r.flags.required) flags.required = r.flags.required;
  return build(`x:${r.table}:${r.sheet}:${r.row}`, { vendor: v.vendor || '', name: [v.description, v.code].filter(Boolean).join(' '), dimensions: v.size || '', specs: [v.material, v.colour, v.remark].filter(Boolean).join(', '), quantity: Number(v.quantity) || 0, unit: v.unit || '', required: v.required || '', category: v.category || '' }, flags, r.extra, leads, memory, { sheet: r.sheet, sheetName: r.sheetName, row: r.row }, r.imageKey);
}
/** A row read from a PDF or from photos. The AI may report which values it was unsure of. */
function pageLine(r: PiRow & { extra?: Record<string, string>; uncertain?: string[] }, i: number, leads: Leads, memory: ImportMemory): Line {
  const flags: Line['flags'] = {}, doubt = new Set(r.uncertain || []);
  const unsure = (f: F, key: string, reason: string) => { if (doubt.has(key)) flags[f] = { level: 'uncertain', reason }; };
  if (!r.vendor) flags.vendor = { level: 'missing', reason: 'No vendor was read from the file' }; else unsure('vendor', 'vendor', 'The AI was not sure about this vendor');
  if (!r.quantity) flags.quantity = { level: 'missing', reason: 'Quantity could not be read' }; else unsure('quantity', 'quantity', 'The AI was not sure about this quantity');
  if (!r.unit) flags.unit = { level: 'missing', reason: 'No unit was read from the file' }; else unsure('unit', 'unit', 'The AI was not sure about this unit');
  if (!r.required) flags.required = { level: 'missing', reason: 'No delivery date in the file' };
  unsure('name', 'description', 'The AI was not sure about this name'); unsure('dimensions', 'size', 'The AI was not sure about this size'); unsure('specs', 'material', 'The AI was not sure about this specification');
  return build(`p:${i}`, { vendor: r.vendor, name: [r.description, r.code].filter(Boolean).join(' '), dimensions: r.size, specs: [r.material, r.colour, r.remark].filter(Boolean).join(', '), quantity: r.quantity || 0, unit: r.unit || '', required: r.required || '', category: r.category || '' }, flags, r.extra || {}, leads, memory, r.picture ? { page: r.picture.page } : undefined);
}
function build(id: string, raw: { vendor: string; name: string; dimensions: string; specs: string; quantity: number; unit: string; required: string; category: string }, flags: Line['flags'], extra: Record<string, string>, leads: Leads, memory: ImportMemory, src?: Line['src'], imageKey?: string): Line {
  let { vendor, unit } = raw, lead = '';
  // a value a person corrected before is offered again, marked, never applied silently
  const v2 = alias(memory, 'vendor', vendor); if (v2 && v2 !== vendor) { vendor = v2; flags.vendor = { level: 'uncertain', reason: 'Changed to “{text}” like your earlier correction', params: { text: v2 } }; }
  const u2 = alias(memory, 'unit', unit); if (u2 && u2 !== unit) { unit = u2; flags.unit = { level: 'uncertain', reason: 'Changed to “{text}” like your earlier correction', params: { text: u2 } }; }
  if (raw.category) {
    lead = matchCategory(raw.category, leads);
    if (!lead) { const a = alias(memory, 'category', raw.category); lead = a ? matchCategory(a, leads) : ''; flags.lead = lead ? { level: 'uncertain', reason: 'Category taken from your earlier correction' } : { level: 'missing', reason: 'The category “{text}” does not exist here. Choose one.', params: { text: raw.category.slice(0, 40) } }; }
  } else { lead = guessCategory(raw.name, leads, ''); flags.lead = lead ? { level: 'uncertain', reason: 'Category suggested from the product name. Check it.' } : { level: 'missing', reason: 'No category in the file. Choose one.' }; }
  if (!raw.name) flags.name = { level: 'missing', reason: 'No product name' };
  const original: Line['original'] = { vendor: raw.vendor, name: raw.name.slice(0, 200), dimensions: raw.dimensions.slice(0, 200), specs: raw.specs.slice(0, 1000), quantity: raw.quantity ? String(raw.quantity) : '', unit: raw.unit, lead: raw.category || (lead ? leadLabel(lead) : ''), required: raw.required };
  return { id, vendor, name: raw.name.slice(0, 200), dimensions: raw.dimensions.slice(0, 200), specs: raw.specs.slice(0, 1000), quantity: raw.quantity, unit, lead, photo: '', required: raw.required, extra, flags, original, touched: [], imageKey, src };
}
const merge = (l: Line, e: Partial<Line> | undefined, photos: Record<string, string>): Line => {
  const m = { ...l, ...(e || {}) } as Line, touched = new Set(m.touched);
  m.flags = Object.fromEntries(Object.entries(l.flags).filter(([k]) => !touched.has(k as F)));
  if (!(e && e.photo !== undefined)) m.photo = l.imageKey ? photos[l.imageKey] || '' : l.photo;
  return m;
};
const shade = (flag?: Flag) => flag ? flag.level === 'missing' ? 'cell-missing' : 'cell-uncertain' : '';

/** Upload a PI (Excel, PDF or photos): its tables and columns are found without any fixed layout, every row becomes an editable line next to the original file, then all lines are created in one go. */
export function ImportPi({ close, onCreated }: { close: () => void; /** Receives the product lines this import created. */ onCreated?: (products: Product[]) => void }) {
  const { guard, requestClose } = useDialogGuard(close);
  const { data, mutate, busy } = useWorkspace(), { t } = useI18n(), dialog = useRef<HTMLDialogElement>(null);
  const [customer, setCustomer] = useState(''), [reading, setReading] = useState(false), [fileName, setFileName] = useState(''), [allDate, setAllDate] = useState('');
  const [error, setError] = useState(''), [requestId] = useRequestId(), [uploading, setUploading] = useState(false);
  const [head, setHead] = useState({ pi: '', order: '' }), [warnings, setWarnings] = useState<NonNullable<PiResult['warnings']>>([]);
  // what was read
  const [book, setBook] = useState<{ sheets: ExcelSheet[]; photo: (key: string) => Promise<string> } | null>(null), [tables, setTables] = useState<DetectedTable[]>([]), [enabled, setEnabledMap] = useState<Record<number, boolean>>({});
  const [pageRows, setPageRows] = useState<(PiRow & { extra?: Record<string, string>; uncertain?: string[] })[]>([]), [pagePhotos, setPagePhotos] = useState<string[]>([]);
  const [pdfRowPage, setPdfRowPage] = useState<number[] | null>(null), [doc, setDoc] = useState<SourceDoc | null>(null), [pdf, setPdf] = useState<File | null>(null), [images, setImages] = useState<string[] | null>(null);
  // what the person did
  const [edits, setEdits] = useState<Record<string, Partial<Line>>>({}), [removed, setRemoved] = useState<Set<string>>(new Set()), [added, setAdded] = useState<Line[]>([]);
  const [photos, setPhotos] = useState<Record<string, string>>({}), [selected, setSelected] = useState<Set<string>>(new Set()), [open, setOpen] = useState<Set<string>>(new Set());
  const [memory, setMemory] = useState<ImportMemory>(emptyMemory), [aiReady, setAiReady] = useState(false), [aiBusy, setAiBusy] = useState(false), [aiMessage, setAiMessage] = useState('');
  const [showSource, setShowSource] = useState(true), [focus, setFocus] = useState<Focus>(null), [onlyCheck, setOnlyCheck] = useState(false);
  const [bulk, setBulk] = useState<{ field: F; value: string; find: string; onlyEmpty: boolean }>({ field: 'vendor', value: '', find: '', onlyEmpty: false });
  const leads = data?.leads || [];
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { // what earlier imports taught the app, and whether the AI is connected: both are optional
    void request<ImportMemory>('/workspace/import-memory').then(setMemory).catch(() => undefined);
    void request<{ openaiConfigured: boolean }>('/assistant/status').then(s => setAiReady(Boolean(s.openaiConfigured))).catch(() => undefined);
  }, []);

  const sheetRows = useMemo(() => book ? tables.filter(x => enabled[x.id]).flatMap(x => extractRows(book.sheets[x.sheet], x)) : [], [book, tables, enabled]);
  const base = useMemo(() => [...sheetRows.map(r => sheetLine(r, leads, memory)), ...pageRows.map((r, i) => ({ ...pageLine(r, i, leads, memory), photo: pagePhotos[i] || '' }))], [sheetRows, pageRows, pagePhotos, leads, memory]);
  const lines = useMemo(() => [...base, ...added].filter(l => !removed.has(l.id)).map(l => merge(l, edits[l.id], photos)), [base, added, removed, edits, photos]);
  // pictures of an Excel file are unpacked one at a time, so a workbook with hundreds of photos stays within memory
  useEffect(() => {
    if (!book) return; let alive = true;
    const keys = [...new Set(sheetRows.map(r => r.imageKey).filter((k): k is string => Boolean(k)))].filter(k => !(k in photos));
    // handed to the table in batches: one re-render per picture would redraw hundreds of rows hundreds of times
    void (async () => {
      let batch: Record<string, string> = {}, last = Date.now();
      const flush = () => { const send = batch; batch = {}; last = Date.now(); if (Object.keys(send).length) setPhotos(p => ({ ...p, ...send })); };
      for (const key of keys) { const url = await book.photo(key).catch(() => ''); if (!alive) return; batch[key] = url; if (Date.now() - last > 400) flush(); }
      if (alive) flush();
    })();
    return () => { alive = false; };
  }, [book, sheetRows]); // eslint-disable-line react-hooks/exhaustive-deps
  // the original document of a PDF or photo is drawn when the person wants to see it
  useEffect(() => {
    if (!showSource || doc) return; let alive = true;
    void (async () => { try { const pages = images || (pdf ? await renderPdfPages(pdf) : null); if (pages && alive) setDoc({ kind: 'pages', pages }); } catch { /* the data is still usable without the picture */ } })();
    return () => { alive = false; };
  }, [showSource, doc, pdf, images]);

  const duplicates = useMemo(() => {
    const seen = new Map<string, string>(data?.products.filter(p => p.pi.trim().toLowerCase() === head.pi.trim().toLowerCase() && head.pi.trim()).map(p => [lineKey(p), p.id]) || []), out = new Map<string, string>();
    lines.forEach((l, i) => { const key = lineKey({ pi: head.pi, vendor: l.vendor, name: l.name, dimensions: l.dimensions, specs: l.specs }), of = seen.get(key); if (of) out.set(l.id, of); else seen.set(key, t('row {n}', { n: i + 1 })); });
    return out;
  }, [lines, head.pi, data?.products, t]);
  const flagged = lines.filter(l => Object.keys(l.flags).length || (duplicates.has(l.id) && !l.allowDup)), counts = lines.reduce((n, l) => { for (const f of Object.values(l.flags)) n[f!.level]++; return n; }, { missing: 0, uncertain: 0 });
  const shown = onlyCheck ? lines.filter(l => flagged.includes(l)) : lines;

  function reset() { setBook(null); setTables([]); setEnabledMap({}); setPageRows([]); setPagePhotos([]); setDoc(null); setPdf(null); setPdfRowPage(null); setImages(null); setEdits({}); setRemoved(new Set()); setAdded([]); setPhotos({}); setSelected(new Set()); setOpen(new Set()); setFocus(null); setWarnings([]); setAllDate(''); setAiMessage(''); }
  /** Excel and CSV: the tables are found from the data. A text PDF is read in the browser. Photos and scanned PDFs are read by the AI (OpenAI key needed). */
  async function pick(files: File[]) {
    if (!files.length) return;
    if (files.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || isSheet(f)).length > 1 || (files.some(isSheet) && files.length > 1)) { setError('Choose one Excel file, one PDF, or photos, not a mix.'); return; }
    setError(''); reset(); setFileName(files.length > 1 ? `${files.length} files` : files[0].name); setReading(true);
    try {
      const sheet = files.find(isSheet), pdfFile = files.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)), pictures = files.filter(f => f !== pdfFile && f !== sheet);
      if ((pdfFile || sheet) && pictures.length) throw new Error('Choose one Excel file, one PDF, or photos, not a mix.');
      // a spreadsheet is opened as it is; a text PDF is turned into the same kind of grid, so both are read the same way (no fixed headings)
      let opened: { sheets: ExcelSheet[]; photo: (key: string) => Promise<string> } | null = sheet ? await openPiWorkbook(sheet) : null, rowPage: number[] | undefined;
      if (!opened && pdfFile) {
        const grid = pdfToSheet(await readPdf(pdfFile)), probe = detectTables(grid.sheet).map(x => classify(x, grid.sheet, memory));
        if (probe.some(x => !missingColumns(x).length)) {
          opened = { sheets: [grid.sheet], photo: async key => { const pic = grid.pictures.get(key); return pic ? (await cropPictures([{ picture: pic }], { pdf: pdfFile }))[0] : ''; } };
          rowPage = grid.rowPage; setPdf(pdfFile);
        }
      }
      setPdfRowPage(rowPage || null);
      if (opened) {
        let id = 0;
        const found = opened.sheets.flatMap((s, i) => { const list = detectTables(s, i, id).map(x => classify(x, s, memory)); id += list.length; return list; });
        if (!found.length) { setBook(opened); if (sheet) setDoc({ kind: 'sheets', sheets: opened.sheets }); setTables([]); throw new Error('No table was found. Tell the app which row holds the column headings, in the Column mapping box.'); }
        const usable = found.filter(x => !missingColumns(x).length), best = Math.max(...found.map(x => x.score));
        const on = Object.fromEntries(found.map(x => [x.id, usable.length ? usable.includes(x) : x.score === best]));
        const first = found.find(x => on[x.id])!, top = documentFields(opened.sheets[first.sheet], first), warn: NonNullable<PiResult['warnings']> = [];
        for (const s of found.filter(x => on[x.id]).flatMap(x => documentFields(opened.sheets[x.sheet], x).several)) warn.push({ text: `The file has more than one ${s.field === 'pi' ? 'PI number' : s.field === 'order' ? 'Order reference' : 'Customer name'}: {values}. Import one PI at a time.`, params: { values: s.values.join(', ') } });
        setBook(opened); if (sheet) setDoc({ kind: 'sheets', sheets: opened.sheets }); setTables(found); setEnabledMap(on); setCustomer(top.customer); setHead({ pi: top.pi, order: top.order }); setWarnings(warn);
        if (aiReady && found.some(x => on[x.id] && (missingColumns(x).length || x.columns.some(c => c.heading && c.basis === 'none')))) void suggest(found, on, opened.sheets);
      } else {
        let result: PiResult, source: { pdf: File } | { images: string[] };
        // no table could be found in the PDF text (a scan, or a layout of loose text): the AI reads the page images
        if (pdfFile) { setPdf(pdfFile); const imgs = await renderPdfPages(pdfFile); result = await request<PiResult>('/assistant/extract-pi', { images: imgs }); source = { images: imgs }; setImages(imgs); }
        else { if (pictures.length > 6) throw new Error('Send 1 to 6 images (JPG, PNG or WebP).'); const imgs = await readImages(pictures); result = await request<PiResult>('/assistant/extract-pi', { images: imgs }); source = { images: imgs }; setImages(imgs); }
        if (!result.rows.length) throw new Error('No product rows were found in this file. Add the file as Excel, or enter the rows by hand with Add row.');
        const unknown = [...new Set(result.rows.map(r => r.category || '').filter(c => c && !matchCategory(c, leads)))];
        setWarnings([...(result.warnings || []), ...(unknown.length ? [{ text: 'These categories do not exist, check the category of those rows: {values}', params: { values: unknown.slice(0, 8).join(', ') } }] : [])]);
        setCustomer(result.customer || ''); setHead({ pi: result.pi || '', order: result.order || '' }); setPageRows(result.rows);
        void cropPictures(result.rows, source).then(setPagePhotos).catch(() => undefined); // the product photos printed in the PI
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to read this file.'); } finally { setReading(false); }
  }
  /** Asks the AI which field each unmatched or unsure column holds. Only headings and a few sample cells leave the browser. */
  async function suggest(list = tables, on = enabled, sheets = book?.sheets || []) {
    setAiBusy(true); setAiMessage('');
    try {
      let asked = 0, next = list;
      for (const x of list.filter(x => on[x.id])) {
        const r = await request<{ suggestions: { index: number; field: string; confidence: string }[] }>('/assistant/map-columns', { columns: x.columns.map(c => ({ index: c.index, heading: c.heading, samples: c.samples })) });
        const updated = applySuggestions(x, r.suggestions); asked += updated.columns.filter((c, i) => c.basis === 'ai' && x.columns[i].basis !== 'ai').length;
        next = next.map(o => o.id === x.id ? updated : o);
      }
      setTables(next); void sheets;
      setAiMessage(asked ? t('The AI suggested a field for {n} columns. They are marked “please check”.', { n: asked }) : t('The AI had no better match for the unmatched columns.'));
    } catch (e) { setAiMessage(e instanceof Error ? e.message : 'The AI could not suggest a mapping.'); } finally { setAiBusy(false); }
  }
  /** Reads a PDF or photos again with the AI (when the text reading was wrong). */
  async function readWithAi() {
    setReading(true); setError('');
    try {
      const imgs = images || (pdf ? await renderPdfPages(pdf) : []); if (!imgs.length) return;
      const result = await request<PiResult>('/assistant/extract-pi', { images: imgs }); setImages(imgs); setBook(null); setTables([]); setEnabledMap({}); setPdfRowPage(null); setEdits({}); setRemoved(new Set()); setPageRows(result.rows); setPagePhotos([]);
      void cropPictures(result.rows, { images: imgs }).then(setPagePhotos).catch(() => undefined);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to read this file.'); } finally { setReading(false); }
  }
  const setField = (table: number, column: number, field: ImportField) => setTables(list => list.map(x => x.id !== table ? x : { ...x, columns: x.columns.map(c => c.index === column ? { ...c, field, basis: 'manual', confidence: 1 } : field !== 'none' && c.field === field ? { ...c, field: 'none', basis: 'none', confidence: 0 } : c) }));
  const addTable = (sheet: number, headerRow: number) => {
    if (!book) return; const found = detectTables(book.sheets[sheet], sheet, Math.max(-1, ...tables.map(x => x.id)) + 1, headerRow).map(x => classify(x, book.sheets[sheet], memory));
    if (!found.length) { setError('No rows were found under that heading row.'); return; } setError(''); setTables(list => [...list, ...found]); setEnabledMap(m => ({ ...m, [found[0].id]: true }));
  };

  /** Records a change a person made. The cell stops being marked: a person has looked at it. */
  const edit = (id: string, patch: Partial<Line>) => setEdits(all => ({ ...all, [id]: { ...all[id], ...patch, touched: [...new Set([...(all[id]?.touched || []), ...(patch.touched || []), ...(Object.keys(patch).filter(k => (checked as string[]).includes(k)) as F[])])] } }));
  /** A date typed on one row fills the other rows of the same vendor that have no date of their own (or still hold this row's previous date). */
  const setDate = (id: string, date: string) => {
    const row = lines.find(l => l.id === id)!, vendor = row.vendor.trim().toLowerCase(), previous = row.required;
    for (const l of lines) if (l.id === id || (vendor && l.vendor.trim().toLowerCase() === vendor && (!l.required || l.required === previous))) edit(l.id, { required: date });
  };
  /** A row the file did not have. It starts with the last row's vendor and the all-rows delivery date. */
  const addRow = () => setAdded(list => { const id = `new:${list.length + removed.size + Date.now()}`; const last = lines[lines.length - 1], blank = build(id, { vendor: last?.vendor || '', name: '', dimensions: '', specs: '', quantity: 0, unit: last?.unit || '', required: allDate, category: '' }, {}, {}, leads, memory); blank.flags = {}; return [...list, { ...blank, lead: '', original: { ...blank.original, lead: '' } }]; });
  /** Puts the chosen picture on a row, in place of the one read from the file. */
  async function setPhoto(id: string, file?: File) {
    if (!file) return; setError('');
    try { const bitmap = await createImageBitmap(file); edit(id, { photo: jpeg(bitmap, bitmap.width, bitmap.height, 1_400_000) }); bitmap.close(); }
    catch { setError('Unable to read this photo. Use a JPG, PNG or WebP image.'); }
  }
  const drop = (ids: string[]) => { setRemoved(r => new Set([...r, ...ids])); setSelected(s => new Set([...s].filter(x => !ids.includes(x)))); };
  /** One value for every selected row, or a find-and-replace inside one column of the selected rows. */
  function applyBulk() {
    const ids = lines.filter(l => selected.has(l.id)); setError('');
    for (const l of ids) {
      const cur = String(bulk.field === 'quantity' ? l.quantity || '' : l[bulk.field]);
      if (bulk.onlyEmpty && cur) continue;
      let next: string = bulk.value;
      if (bulk.find) { if (!cur.includes(bulk.find)) continue; next = cur.split(bulk.find).join(bulk.value); }
      edit(l.id, bulk.field === 'quantity' ? { quantity: Number(next) || 0 } : { [bulk.field]: next } as Partial<Line>);
    }
  }
  const confirmRow = (l: Line) => edit(l.id, { touched: (Object.keys(l.flags) as F[]).filter(f => l.flags[f]?.level === 'uncertain') }); // only unsure values; a missing one needs a value
  const showRow = (l: Line) => { if (!l.src) return; setShowSource(true); setFocus('sheet' in l.src ? (pdfRowPage ? { page: pdfRowPage[l.src.row] ?? 0 } : { sheet: l.src.sheet, row: l.src.row }) : { page: l.src.page }); };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError('');
    const values = Object.fromEntries(new FormData(e.currentTarget));
    const missing = [['pi', 'Final PI number'], ['order', 'Order reference']].find(([key]) => !String(values[key] || '').trim());
    if (missing) { setError(`${t('Fill in')} “${t(missing[1])}” ${t('at the top of this window.')}`); dialog.current?.querySelector<HTMLElement>('.form-grid')?.scrollIntoView({ block: 'center' }); return; }
    if (!customer.trim()) { setError(`${t('Fill in')} “${t('Customer name')}” ${t('at the top of this window.')}`); return; }
    const noDate = lines.findIndex(l => !l.required);
    if (noDate >= 0) { setError(t('Row {n}: enter the required delivery date.', { n: noDate + 1 })); return; }
    const badQty = lines.findIndex(l => !Number.isSafeInteger(l.quantity) || l.quantity < 1 || l.quantity > 1000000);
    if (badQty >= 0) { setError(t('Row {n}: quantity must be a positive whole number.', { n: badQty + 1 })); return; }
    const bad = lines.findIndex(l => !l.name.trim() || !l.vendor.trim());
    if (bad >= 0) { setError(t('Row {n}: product name and vendor cannot be empty.', { n: bad + 1 })); return; }
    const noUnit = lines.findIndex(l => !l.unit.trim()); if (noUnit >= 0) { setError(t('Row {n}: enter the unit (pcs, set…).', { n: noUnit + 1 })); return; }
    const noLead = lines.findIndex(l => !l.lead); if (noLead >= 0) { setError(t('Row {n}: choose the category.', { n: noLead + 1 })); return; }
    const dup = lines.findIndex(l => duplicates.has(l.id) && !l.allowDup);
    if (dup >= 0) { setError(t('Row {n} already exists in this PI. Remove it or choose “Import anyway”.', { n: dup + 1 })); return; }
    try {
      setUploading(true);
      // each distinct photo is uploaded once (rows that share a merged photo cell share the upload), a few at a time
      const uploads = new Map<string, string>(), queue = [...new Set(lines.map(l => l.photo).filter(Boolean))];
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let image = queue.shift(); image; image = queue.shift()) uploads.set(image, (await request<{ path: string }>('/evidence', { kind: 'product', image }).catch(() => { throw new Error(t('A product photo could not be uploaded. Remove the photo or try again.')); })).path);
      }));
      const paths = lines.map(l => l.photo && uploads.has(l.photo) ? [uploads.get(l.photo)!] : []);
      setUploading(false);
      const known = new Set(data?.products.map(p => p.id)), usedTables = tables.filter(x => enabled[x.id]);
      const saved = await mutate('/workspace/products/bulk', { ...values, customer, requestId, importInfo: { file: fileName, mapping: mappingToLearn(usedTables) }, rows: lines.map((l, i) => {
        const [category, subcategory] = l.lead.split('|'), now: Record<F, string> = { vendor: l.vendor, name: l.name, dimensions: l.dimensions, specs: l.specs, quantity: String(l.quantity), unit: l.unit, lead: leadLabel(l.lead), required: l.required };
        // verified = looked at and left unmarked, edited, or confirmed; a value still marked unsure is not
        const verified = checked.filter(f => now[f] && !l.flags[f]).map(f => f === 'lead' ? 'category' : f);
        const corrections = checked.filter(f => l.original[f] && l.original[f] !== now[f]).map(f => ({ field: f === 'lead' ? 'category' : f, from: l.original[f], to: now[f] }));
        const src = l.src && 'sheet' in l.src ? { sheet: l.src.sheetName, row: l.src.row + 1 } : l.src ? { sheet: `page ${l.src.page + 1}`, row: 0 } : { sheet: '', row: 0 };
        return { vendor: l.vendor, name: l.name, dimensions: l.dimensions, specs: l.specs, quantity: l.quantity, unit: l.unit, category, subcategory, photos: paths[i], required: l.required, allowDuplicate: l.allowDup === true, source: { ...src, extra: l.extra }, verified, corrections };
      }) });
      if (!saved) return;
      close(); onCreated?.(saved.products.filter(p => !known.has(p.id) && p.pi === String(values.pi).trim()));
    } catch (e) { setUploading(false); setError(e instanceof Error ? e.message : t('Unable to create product.')); }
  }
  const headerRows: Record<number, number[]> = {}; for (const x of tables) if (enabled[x.id]) (headerRows[x.sheet] ||= []).push(x.headerRow);
  const hasSource = Boolean(doc || pdf || images), split = lines.length > 0 && showSource && hasSource;
  const sheetMissing = tables.filter(x => enabled[x.id]).flatMap(x => missingColumns(x));
  const cellFor = (l: Line, f: F, extra?: CSSProperties) => ({ className: `${cell} ${shade(l.flags[f])}`, title: l.flags[f] ? t(l.flags[f]!.reason, l.flags[f]!.params) : undefined, style: extra });
  return <dialog className="op-dialog" style={{ width: split ? '98vw' : 'min(1180px, 96vw)', maxWidth: '98vw' }} ref={dialog} {...guard}>
    <div className="dialog-heading"><div><span className="eyebrow">{t('IMPORT PI')}</span><h2>{t('Create product lines from a PI')}</h2></div><Button variant="ghost" size="icon" onClick={requestClose} aria-label={t('Close import')}><X size={20}/></Button></div>
    <form className="op-form" onSubmit={submit} noValidate>
      <Field label={t('PI file (Excel, PDF or photos)')}><input type="file" multiple accept=".xlsx,.xlsm,.xls,application/vnd.ms-excel,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf,.pdf,image/jpeg,image/png,image/webp" onChange={e => pick([...(e.target.files || [])])}/></Field><p className="muted">{t('Excel and text PDFs are read instantly, with their photos. Photos and scanned PDFs are read by AI and need the OpenAI key.')}</p>
      <p className="muted">{t('Any layout works: the app finds the tables and matches the columns itself, and you can correct every match and every value.')} <Button type="button" variant="ghost" onClick={() => downloadPiTemplate(leads)}><Download size={15}/>{t('Download Excel template')}</Button></p>
      {reading && <p className="muted">{t('Reading the file…')}</p>}
      {(book || tables.length > 0) && <MappingPanel tables={tables} sheets={book?.sheets || []} enabled={enabled} setEnabled={(id, on) => setEnabledMap(m => ({ ...m, [id]: on }))} setField={setField} addTable={addTable} ai={{ available: aiReady, busy: aiBusy, run: () => void suggest(), message: aiMessage }}/>}
      {sheetMissing.length > 0 && <div className="error-banner" role="alert">{t('The table has no column for: {values}. Map one in the Column mapping box.', { values: sheetMissing.map(x => t(x)).join(', ') })}</div>}
      {lines.length > 0 && <>
        {warnings.map(w => <div className="info-banner" role="status" key={w.text + (w.params ? JSON.stringify(w.params) : '')}>{t(w.text, w.params)}</div>)}
        <p className="muted">{t('{n} rows found in {file}. Check every row, fix anything that is wrong, and add or remove rows as needed.', { n: lines.length, file: fileName })}</p>
        <div className="info-banner" role="status"><span>{t('Nothing is guessed. Red cells are empty or unreadable in the file; amber cells were read unclearly or suggested and need your check. Editing a cell, or ✓ on the row, confirms it.')} <strong>{t('{a} missing · {b} to check', { a: counts.missing, b: counts.uncertain })}</strong></span></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label className="check-field"><input type="checkbox" checked={onlyCheck} onChange={e => setOnlyCheck(e.target.checked)}/><span>{t('Show only rows to check')}</span></label>
          {hasSource && <Button type="button" variant="ghost" onClick={() => setShowSource(s => !s)}>{showSource ? <EyeOff size={15}/> : <Eye size={15}/>}{showSource ? t('Hide the original document') : t('Show the original document')}</Button>}
          {(pdf || images) && aiReady && <Button type="button" variant="ghost" disabled={reading} onClick={() => void readWithAi()}><RefreshCw size={15}/>{t('Read again with AI')}</Button>}
        </div>
        <p className="muted">{t('Enter the delivery date for each row, or set one date for all rows above. A date set on one row fills the other rows of the same vendor that have no date yet.')}</p>
        <div className="form-grid">
          <Field label={t('Final PI number')}><input name="pi" value={head.pi} onChange={e => setHead(h => ({ ...h, pi: e.target.value }))} required maxLength={200}/></Field>
          <Field label={t('Order reference')}><input name="order" value={head.order} onChange={e => setHead(h => ({ ...h, order: e.target.value }))} required maxLength={200}/></Field>
          <Field label={t('Customer name')}><input value={customer} onChange={e => setCustomer(e.target.value)} required maxLength={200}/></Field>
          <Field label={t('Delivery date (all rows)')}><input type="date" value={allDate} onChange={e => { setAllDate(e.target.value); for (const l of lines) edit(l.id, { required: e.target.value }); }}/></Field>
        </div>
        {selected.size > 0 && <div className="bulk-bar" role="group" aria-label={t('Correct the selected rows')}>
          <strong>{t('{n} rows selected', { n: selected.size })}</strong>
          <label>{t('Column')}<select value={bulk.field} onChange={e => setBulk(b => ({ ...b, field: e.target.value as F, value: '' }))}>{bulkFields.map(([f, label]) => <option key={f} value={f}>{t(label)}</option>)}</select></label>
          <label>{t('Find (optional)')}<input value={bulk.find} onChange={e => setBulk(b => ({ ...b, find: e.target.value }))} placeholder={t('leave empty to set every row')}/></label>
          <label>{bulk.find ? t('Replace with') : t('New value')}{bulk.field === 'lead' ? <select value={bulk.value} onChange={e => setBulk(b => ({ ...b, value: e.target.value }))}><option value="">—</option>{leads.map(x => <option key={x.category + x.subcategory} value={`${x.category}|${x.subcategory}`}>{t(x.category)} / {t(x.subcategory)}</option>)}</select> : <input type={bulk.field === 'required' ? 'date' : bulk.field === 'quantity' ? 'number' : 'text'} value={bulk.value} onChange={e => setBulk(b => ({ ...b, value: e.target.value }))}/>}</label>
          <label className="check-field"><input type="checkbox" checked={bulk.onlyEmpty} onChange={e => setBulk(b => ({ ...b, onlyEmpty: e.target.checked }))}/><span>{t('Only empty cells')}</span></label>
          <Button type="button" onClick={applyBulk}>{t('Apply to selected rows')}</Button>
          <Button type="button" variant="danger" onClick={() => drop([...selected])}><Trash2 size={15}/>{t('Delete selected rows')}</Button>
        </div>}
        <div className={split ? 'import-split' : undefined}>
          <div className="import-main">
            <div className="table-wrap"><table className="data-table"><thead><tr><th><input type="checkbox" aria-label={t('Select all rows')} checked={shown.length > 0 && shown.every(l => selected.has(l.id))} onChange={e => setSelected(e.target.checked ? new Set(shown.map(l => l.id)) : new Set())}/></th>{['#', 'Photo', 'Vendor', 'Product name', 'Dimensions', 'Specifications', 'Qty', 'Unit', 'Required delivery', 'Category', ''].map((h, i) => <th key={i}>{t(h)}</th>)}</tr></thead>
              <tbody>{shown.flatMap(l => { const n = lines.indexOf(l) + 1, dup = duplicates.get(l.id), extras = Object.entries(l.extra), unsure = Object.values(l.flags).some(f => f?.level === 'uncertain'); return [<tr key={l.id}>
                <td><input type="checkbox" aria-label={t('Select row {n}', { n })} checked={selected.has(l.id)} onChange={e => setSelected(s => { const x = new Set(s); if (e.target.checked) x.add(l.id); else x.delete(l.id); return x; })}/></td>
                <td>{n}{l.src && <button type="button" className="chip" title={t('Show this row in the original document')} onClick={() => showRow(l)}>↗</button>}</td>
                <td>{l.photo && <span className="photo-thumb"><img src={l.photo} alt={t('Product photo')}/><button type="button" aria-label={t('Remove photo')} onClick={() => edit(l.id, { photo: '' })}><X size={12}/></button></span>}
                  <label className="flex cursor-pointer items-center gap-1 whitespace-nowrap text-xs underline"><ImagePlus size={14}/>{l.photo ? t('Change photo') : t('Add photo')}<input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={e => { void setPhoto(l.id, e.target.files?.[0]); e.target.value = ''; }}/></label></td>
                <td><input {...cellFor(l, 'vendor', { minWidth: 110 })} value={l.vendor} onChange={e => edit(l.id, { vendor: e.target.value })} required maxLength={200}/></td>
                <td><input {...cellFor(l, 'name', { minWidth: 240 })} value={l.name} onChange={e => edit(l.id, { name: e.target.value })} required maxLength={200}/></td>
                <td><input {...cellFor(l, 'dimensions', { minWidth: 200 })} value={l.dimensions} onChange={e => edit(l.id, { dimensions: e.target.value })} maxLength={200}/></td>
                <td><input {...cellFor(l, 'specs', { minWidth: 230 })} value={l.specs} onChange={e => edit(l.id, { specs: e.target.value })} maxLength={1000}/></td>
                <td><input {...cellFor(l, 'quantity', { width: 70 })} type="number" min="1" max="1000000" step="1" value={l.quantity || ''} onChange={e => edit(l.id, { quantity: Number(e.target.value) })} required/></td>
                <td><input {...cellFor(l, 'unit', { width: 70 })} value={l.unit} onChange={e => edit(l.id, { unit: e.target.value })} required maxLength={20}/></td>
                <td><input {...cellFor(l, 'required', { minWidth: 140 })} type="date" value={l.required} onChange={e => setDate(l.id, e.target.value)} required/></td>
                <td><select {...cellFor(l, 'lead')} value={l.lead} onChange={e => edit(l.id, { lead: e.target.value })}><option value="">{t('Choose…')}</option>{leads.map(x => <option key={x.category + x.subcategory} value={`${x.category}|${x.subcategory}`}>{t(x.category)} / {t(x.subcategory)}</option>)}</select></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {unsure && <Button type="button" variant="ghost" size="icon" aria-label={t('Confirm the unsure values of this row')} title={t('Confirm the unsure values of this row')} onClick={() => confirmRow(l)}><Check size={15}/></Button>}
                  {extras.length > 0 && <button type="button" className="chip" aria-expanded={open.has(l.id)} onClick={() => setOpen(s => { const x = new Set(s); if (x.has(l.id)) x.delete(l.id); else x.add(l.id); return x; })}>{t('{n} source columns', { n: extras.length })}</button>}
                  <Button type="button" variant="ghost" size="icon" aria-label={t('Remove row')} disabled={lines.length === 1} onClick={() => drop([l.id])}><Trash2 size={15}/></Button></td>
              </tr>,
              ...(dup ? [<tr key={l.id + 'd'} className="row-extra"><td colSpan={13}><span className="chip bad">{t('Already in this PI: {id}', { id: dup })}</span> <label className="check-field" style={{ display: 'inline-flex' }}><input type="checkbox" checked={Boolean(l.allowDup)} onChange={e => setEdits(all => ({ ...all, [l.id]: { ...all[l.id], allowDup: e.target.checked, touched: all[l.id]?.touched || [] } }))}/><span>{t('Import anyway (it is a separate line)')}</span></label></td></tr>] : []),
              ...(open.has(l.id) ? [<tr key={l.id + 'x'} className="row-extra"><td colSpan={13}><strong>{t('Source data kept with this line')}:</strong> {extras.map(([k, v]) => <span key={k} className="chip" style={{ marginRight: 6 }}>{k}: {v}</span>)}</td></tr>] : [])]; })}</tbody></table></div>
            <Button type="button" variant="ghost" disabled={lines.length >= 200} onClick={addRow}><Plus size={15}/>{t('Add row')}</Button>
          </div>
          {split && doc && <SourceViewer doc={doc} focus={focus} headerRows={headerRows} note={fileName}/>}
          {split && !doc && <p className="muted">{t('Drawing the original document…')}</p>}
        </div>
        <ActorField/>
      </>}
      {error && <div className="error-banner" role="alert">{t(error)}</div>}
      <Button type="submit" disabled={busy || uploading || reading || !lines.length}><FileUp size={15}/>{busy || uploading ? t('Saving…') : t('Create {n} product lines', { n: lines.length })}</Button>
    </form>
  </dialog>;
}
