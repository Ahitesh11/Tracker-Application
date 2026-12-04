import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, ImagePlus } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { Badge, SectionHeader, Stat } from '@/components/operations-ui';
import { Button } from '@/components/ui/button';
import { PhotoThumb, shrink } from '@/components/form-helpers';
import { useI18n } from '@/lib/i18n';
import { parseContainerTable, type ContainerTable } from '@/lib/container-list-file';
import { readCsv, readXlsx } from '@/lib/loading-list-file';
import { request, type BoxAuditData, type BoxCheck, type BoxStatus } from '@/services/workspace-api';

const tone: Record<BoxStatus, string> = { MATCH: 'green', MISMATCH: 'red', UNKNOWN_ID: 'orange', UNREADABLE: 'amber' };
const statuses: BoxStatus[] = ['MATCH', 'MISMATCH', 'UNKNOWN_ID', 'UNREADABLE'];
const parallel = 3, firstRows = 200;
/** CSV cell; a leading = + - @ is neutralised so a spreadsheet never runs typed text as a formula. */
const csvCell = (value: unknown) => { const text = String(value ?? ''), safe = /^[=+\-@]/.test(text) ? `'${text}` : text; return `"${safe.replace(/"/g, '""')}"`; };
const save = (name: string, rows: unknown[][]) => {
  const url = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
};

/** Step 1: the container lists of a PI (Rahul-1, Rahul-6, ...) from an Excel or CSV file. */
function ContainerLists({ pi, saved, onSaved }: { pi: string; saved: BoxAuditData['lists']; onSaved: () => void }) {
  const { t } = useI18n(), [table, setTable] = useState<ContainerTable | null>(null), [file, setFile] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function pick(f: File | undefined) {
    if (!f) return;
    setError(''); setTable(null); setFile(f.name);
    try {
      const name = f.name.toLowerCase();
      if (/\.xls$/.test(name)) throw new Error('Old .xls files are not supported. Save the sheet as .xlsx or .csv and upload it again.');
      if (!/\.(xlsx|csv|tsv|txt)$/.test(name)) throw new Error('Upload an Excel (.xlsx) or CSV file.');
      setTable(parseContainerTable(/\.xlsx$/.test(name) ? await readXlsx(f) : readCsv(await f.text())));
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to read this file.'); }
  }
  async function submit() {
    if (!table?.lists.length) return;
    setBusy(true); setError('');
    try { await request('/box-audit/lists', { pi, lists: table.lists }); setTable(null); setFile(''); onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); } finally { setBusy(false); }
  }
  return <section className="panel"><SectionHeader title="1. Container lists" description="Upload the container lists of this PI: one row per material, with Container ID (for example Rahul-6), Material and Quantity."/>
    <div className="sample-toolbar">
      <label className="btn-outline" style={{ cursor: 'pointer' }}><FileSpreadsheet size={14}/> {t('Choose Excel or CSV file')}<input type="file" accept=".xlsx,.csv,.tsv,.txt" hidden onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }}/></label>
      {file && <span className="sample-count">{file}</span>}
      <span className="sample-count">{saved.length ? t('{n} container lists saved for this PI', { n: saved.length }) : t('No container lists saved yet')}</span>
    </div>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {table && <>
      {table.problems.length > 0 && <div className="error-banner" role="alert"><strong>{t('Fix these rows in the file and upload it again:')}</strong><ul>{table.problems.slice(0, 12).map(p => <li key={p}>{p}</li>)}</ul>{table.problems.length > 12 && <small>{t('{n} more', { n: table.problems.length - 12 })}</small>}</div>}
      {table.lists.length > 0 && <div className="table-wrap"><table className="data-table"><thead><tr>{['Container ID', 'Supplier', 'Materials', 'Total quantity'].map(h => <th key={h} className={['Total quantity'].includes(h) ? 'num' : undefined}>{t(h)}</th>)}</tr></thead>
        <tbody>{table.lists.map(l => <tr key={l.containerId}><td><strong>{l.containerId}</strong></td><td>{l.supplier}</td><td>{l.lines.map(x => `${x.material} × ${x.quantity}`).join('; ')}</td><td className="num">{l.lines.reduce((n, x) => n + x.quantity, 0)}</td></tr>)}</tbody></table></div>}
      <div className="sample-toolbar"><Button onClick={() => void submit()} disabled={busy || table.problems.length > 0 || !table.lists.length}>{busy ? t('Saving…') : t('Save {n} container lists', { n: table.lists.length })}</Button>{saved.length > 0 && <small className="muted">{t('Saving replaces the container lists already saved for this PI.')}</small>}</div>
    </>}
  </section>;
}

interface Job { file: File; boxNo: string; state: 'waiting' | 'checking' | 'done' | 'failed'; error?: string }
/** Step 2: box photos. Each photo is one box; they are checked a few at a time. */
function BoxPhotos({ pi, canStart, nextBox, onChecked }: { pi: string; canStart: boolean; nextBox: number; onChecked: (check: BoxCheck) => void }) {
  const { t } = useI18n(), [jobs, setJobs] = useState<Job[]>([]), [start, setStart] = useState(nextBox), [running, setRunning] = useState(false);
  useEffect(() => { if (!running && !jobs.length) { setStart(nextBox); } }, [nextBox, running, jobs.length]);
  const patch = (index: number, change: Partial<Job>) => setJobs(list => list.map((j, i) => i === index ? { ...j, ...change } : j));
  function choose(files: FileList | null) {
    const photos = Array.from(files || []).filter(f => f.type.startsWith('image/'));
    setJobs(photos.map((file, i) => ({ file, boxNo: String(start + i), state: 'waiting' as const })));
  }
  const run = useCallback(async (list: Job[]) => {
    setRunning(true);
    let cursor = 0;
    const worker = async () => {
      while (cursor < list.length) {
        const index = cursor++, job = list[index];
        if (job.state === 'done') continue;
        patch(index, { state: 'checking', error: undefined });
        try { const { check } = await request<{ check: BoxCheck }>('/box-audit/check', { pi, boxNo: job.boxNo, image: await shrink(job.file) }); onChecked(check); patch(index, { state: 'done' }); }
        catch (e) { patch(index, { state: 'failed', error: e instanceof Error ? e.message : 'Request failed.' }); }
      }
    };
    await Promise.all(Array.from({ length: parallel }, worker));
    setRunning(false);
  }, [pi, onChecked]);
  const done = jobs.filter(j => j.state === 'done').length, failed = jobs.filter(j => j.state === 'failed').length;
  return <section className="panel"><SectionHeader title="2. Box photos" description="One photo per box, with the Container ID visible on the box. Box numbers follow the photo order."/>
    <div className="sample-toolbar">
      <label className="op-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><span>{t('First box number')}</span><input type="number" min="1" step="1" value={start} disabled={running || jobs.length > 0} onChange={e => setStart(Math.max(1, Math.floor(Number(e.target.value)) || 1))} style={{ width: 90 }}/></label>
      <label className="btn-outline" style={{ cursor: canStart && !running ? 'pointer' : 'not-allowed', opacity: canStart && !running ? 1 : .5 }}><ImagePlus size={14}/> {t('Choose box photos')}<input type="file" accept="image/*" multiple hidden disabled={!canStart || running} onChange={e => { choose(e.target.files); e.target.value = ''; }}/></label>
      {jobs.length > 0 && <Button onClick={() => void run(jobs)} disabled={running || done === jobs.length}>{running ? t('Checking…') : failed ? t('Retry failed photos') : t('Check {n} boxes', { n: jobs.length })}</Button>}
      {jobs.length > 0 && !running && <Button variant="outline" onClick={() => setJobs([])}>{t('Clear')}</Button>}
      {!canStart && <small className="muted">{t('Save the container lists of this PI first.')}</small>}
    </div>
    {jobs.length > 0 && <div style={{ padding: '0 24px 16px' }}><progress max={jobs.length} value={done + failed} style={{ width: '100%' }} aria-label={t('Progress')}/><small>{t('{a} of {b} boxes checked · {c} failed', { a: done, b: jobs.length, c: failed })}</small>
      {failed > 0 && <ul>{jobs.filter(j => j.state === 'failed').slice(0, 5).map(j => <li key={j.boxNo}><small>{t('Box')} {j.boxNo} ({j.file.name}): {j.error}</small></li>)}</ul>}</div>}
  </section>;
}

/** Step 3: the result table, the PI-level result and the Unhatch list. */
function Results({ data }: { data: BoxAuditData }) {
  const { t } = useI18n(), [filter, setFilter] = useState('All'), [all, setAll] = useState(false), [shown, setShown] = useState<string | null>(null);
  const { summary: s, checks, pi } = data;
  const rows = useMemo(() => [...checks].sort((a, b) => a.boxNo.localeCompare(b.boxNo, undefined, { numeric: true })).filter(c => filter === 'All' || c.status === filter), [checks, filter]);
  const visible = all ? rows : rows.slice(0, firstRows);
  function download() {
    save(`box-audit-${pi}.csv`, [
      ['Box No.', 'Container ID', 'Material seen', 'Expected material', 'Status', 'Remarks'],
      ...rows.map(c => [c.boxNo, c.containerRead, c.materialSeen, c.expectedMaterial, c.status, c.remarks]),
      [], ['Unhatch list'], ['Box No.', 'Container ID', 'Material seen', 'Status'],
      ...s.unexpected.map(u => [u.boxNo, u.containerRead, u.materialSeen, u.status]),
    ]);
  }
  if (!checks.length) return null;
  return <>
    <div className="metric-grid">
      <Stat tone="sky" label="Boxes checked" value={s.totalBoxes} note={`${t('Received')} ${s.received} / ${s.ordered}`}/>
      <Stat tone="green" label="MATCH" value={s.counts.MATCH} note="Container ID and material agree"/>
      <Stat tone="red" label="MISMATCH" value={s.counts.MISMATCH} note="Material or quantity differs"/>
      <Stat tone="orange" label="UNKNOWN_ID" value={s.counts.UNKNOWN_ID} note="Container ID not in any list"/>
      <Stat tone="amber" label="UNREADABLE" value={s.counts.UNREADABLE} note="Check the box by hand"/>
    </div>
    <section className="panel"><SectionHeader title="PI result" description="What of this PI has been received, and what is still pending."/>
      <div className="table-wrap"><table className="data-table"><thead><tr>{['PI item', 'Ordered', 'In container lists', 'Received', 'Pending'].map(h => <th key={h} className={['Ordered','In container lists','Received','Pending'].includes(h) ? 'num' : undefined}>{t(h)}</th>)}</tr></thead>
        <tbody>{s.items.map(i => <tr key={i.name}><td>{i.name}</td><td className="num">{i.ordered}</td><td className="num">{i.listed}</td><td className="num">{i.received}</td><td className="num">{i.pending > 0 ? <Badge tone="amber">{String(i.pending)}</Badge> : <Badge tone="green">0</Badge>}</td></tr>)}
          <tr><td><strong>{t('Total')}</strong></td><td className="num"><strong>{s.ordered}</strong></td><td/><td className="num"><strong>{s.received}</strong></td><td className="num"><strong>{s.pending}</strong></td></tr></tbody></table></div>
      {s.duplicates.length > 0 && <p className="muted" style={{ padding: '0 24px 16px' }}>{t('{n} boxes repeat a container line that was already received:', { n: s.duplicates.length })} {s.duplicates.slice(0, 10).map(d => `#${d.boxNo} (${d.containerId})`).join(', ')}</p>}
    </section>
    <section className="panel"><SectionHeader title="Unhatch list" description="Material that is not in this PI at all."/>
      {s.unexpected.length === 0 ? <p className="muted" style={{ padding: '0 24px 24px' }}>{t('No unexpected material found.')}</p> :
        <div className="table-wrap"><table className="data-table"><thead><tr>{['Box No.', 'Container ID', 'Material seen', 'Status'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead>
          <tbody>{s.unexpected.map(u => <tr key={u.boxNo}><td>{u.boxNo}</td><td>{u.containerRead || '—'}</td><td>{u.materialSeen}</td><td><Badge tone={tone[u.status]}>{u.status}</Badge></td></tr>)}</tbody></table></div>}
    </section>
    <section className="panel"><SectionHeader title="Box results" description="Every box with what was seen and what the container list expects."/>
      <div className="sample-toolbar"><select value={filter} onChange={e => { setFilter(e.target.value); setAll(false); }} aria-label={t('Status filter')}>{['All', ...statuses].map(v => <option key={v} value={v}>{v === 'All' ? t('All') : v}</option>)}</select><span className="sample-count">{t('{n} boxes', { n: rows.length })}</span><Button variant="outline" onClick={download}><Download size={14}/>{t('Download CSV')}</Button></div>
      <div className="table-wrap"><table className="data-table"><thead><tr>{['Box No.', 'Container ID', 'Material seen', 'Expected material', 'Status', 'Remarks', 'Photo'].map(h => <th key={h}>{t(h)}</th>)}</tr></thead>
        <tbody>{visible.map(c => <tr key={c.id}><td>{c.boxNo}</td><td>{c.containerRead || '—'}</td><td>{c.materialSeen || '—'}</td><td>{c.expectedMaterial || '—'}</td><td><Badge tone={tone[c.status]}>{c.status}</Badge></td><td>{c.remarks}</td>
          <td>{shown === c.id ? <PhotoThumb path={c.photo} onRemove={() => setShown(null)}/> : <Button variant="ghost" onClick={() => setShown(c.id)}>{t('View')}</Button>}</td></tr>)}</tbody></table></div>
      {!all && rows.length > firstRows && <div className="sample-toolbar"><Button variant="outline" onClick={() => setAll(true)}>{t('Show all {n} boxes', { n: rows.length })}</Button></div>}
    </section>
  </>;
}

export function BoxAudit() {
  const { data } = useWorkspace(), { t } = useI18n();
  const pis = useMemo(() => [...new Set((data?.products || []).map(p => p.pi))].sort(), [data]);
  const [pi, setPi] = useState(''), [audit, setAudit] = useState<BoxAuditData | null>(null), [error, setError] = useState('');
  useEffect(() => { if (!pi && pis.length) setPi(pis[0]); }, [pis, pi]);
  const load = useCallback(async (which: string) => {
    if (!which) return;
    try { setError(''); setAudit(await request<BoxAuditData>(`/box-audit/summary?pi=${encodeURIComponent(which)}`)); }
    catch (e) { setAudit(null); setError(e instanceof Error ? e.message : 'Request failed.'); }
  }, []);
  useEffect(() => { setAudit(null); void load(pi); }, [pi, load]);
  // A box checked now is shown at once; the totals are recalculated by the server after the run.
  const reload = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onChecked = useCallback((check: BoxCheck) => {
    setAudit(a => a && { ...a, checks: [...a.checks.filter(c => c.id !== check.id), check] });
    clearTimeout(reload.current); reload.current = setTimeout(() => void load(check.pi), 1500);
  }, [load]);
  const nextBox = useMemo(() => (audit?.checks || []).reduce((n, c) => /^\d+$/.test(c.boxNo) ? Math.max(n, Number(c.boxNo)) : n, 0) + 1, [audit]);
  if (!data) return null;
  return <>
    <section className="panel"><SectionHeader title="Box audit" description="Check every received box against the PI and its container lists. The AI reads the box; the rules decide the status."/>
      <div className="sample-toolbar"><label className="op-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><span>{t('PI')}</span><select value={pi} onChange={e => setPi(e.target.value)}>{pis.map(p => <option key={p} value={p}>{p}</option>)}</select></label></div>
      {error && <div className="error-banner" role="alert">{error}</div>}
    </section>
    {pi && <ContainerLists pi={pi} saved={audit?.lists || []} onSaved={() => void load(pi)}/>}
    {pi && <BoxPhotos pi={pi} canStart={Boolean(audit?.lists.length)} nextBox={nextBox} onChecked={onChecked}/>}
    {audit && <Results data={audit}/>}
  </>;
}
