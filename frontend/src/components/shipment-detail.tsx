import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogGuard } from '@/components/dialog-guard';
import { CheckCircle2, Download, X } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { Badge, Stat } from '@/components/operations-ui';
import { Button } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/data-table';
import { useI18n } from '@/lib/i18n';
import { shipmentReport, type ShipmentIssue, type ShipmentRow } from '@/lib/shipment-report';
import { displayDate } from '@/services/workspace-api';

/** Opens a shipment: every product in it (by customer), how much of each, and everything that is wrong. */
export function ShipmentDetail({ shipment, close }: { shipment: string; close: () => void }) {
  const { guard, requestClose } = useDialogGuard(close);
  const { data } = useWorkspace(), { t } = useI18n(), dialog = useRef<HTMLDialogElement>(null), [customer, setCustomer] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const report = useMemo(() => data ? shipmentReport(data, shipment) : undefined, [data, shipment]), record = data?.shipments.find(s => s.Shipment_ID === shipment);
  if (!data || !report || !record) return null;
  const message = (issue: ShipmentIssue) => t(issue.key, issue.params);
  const shown = report.rows.filter(r => !customer || r.customer === customer);
  const list = (issues: ShipmentIssue[]) => <ul className="ship-issues">{issues.map((issue, i) => <li key={i}><Badge tone={issue.severity}>{issue.severity === 'red' ? t('Problem') : t('Check')}</Badge><span>{message(issue)}{issue.detail && <small>{issue.detail}</small>}</span></li>)}</ul>;
  const columns: Column<ShipmentRow>[] = [
    { key: 'product', title: 'Product', sticky: true, minWidth: 250, sort: r => r.name, render: r => <div className="cell-stack"><strong>{r.name}</strong><small>{[r.specs, r.dimensions].filter(Boolean).join(' · ') || r.vendor}</small></div> },
    { key: 'customer', title: 'Customer / PI', minWidth: 200, sort: r => r.customer, render: r => <div className="cell-stack"><span>{r.customer}</span><small>{r.pi}</small></div> },
    { key: 'listed', title: 'On list', align: 'right', width: 90, sort: r => r.listed, render: r => r.listed || '—' },
    { key: 'loaded', title: 'Loaded', align: 'right', width: 90, sort: r => r.loaded, render: r => r.loaded || '—' },
    { key: 'india', title: 'In India', align: 'right', width: 90, sort: r => r.india, render: r => r.shared ? <span title={t('This product is in more than one shipment ({others}), so the India receipt is for all of them.', { others: [shipment, ...r.others].join(', ') })}>{r.india} *</span> : r.india },
    { key: 'issues', title: 'What is wrong', minWidth: 300, sort: r => r.issues.length, render: r => r.issues.length ? list(r.issues) : <Badge tone="green">{t('OK')}</Badge> },
  ];
  const exportCsv = () => {
    const quote = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const text = [['Customer', 'PI', 'Product', 'Specification', 'Vendor', 'On container list', 'Loaded', 'Received in India', 'Problems'], ...report.rows.map(r => [r.customer, r.pi, r.name, [r.specs, r.dimensions].filter(Boolean).join(' · '), r.vendor, r.listed, r.loaded, r.india, r.issues.map(i => t(i.key, i.params)).join(' | ')])].map(row => row.map(quote).join(',')).join('\r\n');
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })); link.download = `${shipment}.csv`; link.click(); URL.revokeObjectURL(link.href);
  };
  return <dialog className="op-dialog" style={{ width: 'min(1180px, 96vw)', maxWidth: '96vw' }} ref={dialog} {...guard}>
    <div className="dialog-heading"><div><span className="eyebrow">{t('SHIPMENT')}</span><h2>{shipment} <Badge>{record.Status}</Badge></h2><p className="muted">{[record.Carrier, record.Tracking_Ref, `${t('Dispatched')} ${displayDate(record.Actual_Dispatch_Date)}`, `${t('Expected India')} ${displayDate(record.Expected_Arrival_India)}`, `${t('Arrived India')} ${displayDate(record.Actual_Arrival_India)}`].filter(Boolean).join(' · ')}</p></div><Button variant="ghost" size="icon" onClick={requestClose} aria-label={t('Close')}><X size={20}/></Button></div>
    <div className="op-form">
      <div className="metric-grid">
        <Stat label="Products" value={report.rows.length} note={t('{n} customers', { n: report.customers.length })}/>
        <Stat tone="green" label="Units in shipment" value={report.units} note="Loaded, or on the container list"/>
        <Stat tone="sky" label="Received in India" value={report.received} note="Of the units loaded"/>
        <Stat tone={report.problems ? 'red' : 'green'} label="Problems" value={report.problems} note={report.problems ? 'Listed below' : 'Nothing found'}/>
      </div>
      <section><h3>{t('What is wrong with this shipment')}</h3>
        {report.problems === 0 ? <div className="success-banner" role="status"><CheckCircle2 size={16}/> {t('No problems found in this shipment.')}</div> : report.issues.length ? list(report.issues) : <p className="muted">{t('Nothing is wrong with the shipment itself. See the products below.')}</p>}
      </section>
      <section><div className="panel-heading"><div><h3>{t('Products in this shipment')}</h3></div><Button variant="outline" onClick={exportCsv}><Download size={14}/>{t('Export')}</Button></div>
        {report.customers.length > 1 && <div className="chip-row" role="group" aria-label={t('Filter by customer')}><button type="button" className="chip" aria-pressed={!customer} onClick={() => setCustomer('')}>{t('All customers')}<b>{report.rows.length}</b></button>{report.customers.map(c => <button type="button" key={c.name} className="chip" aria-pressed={customer === c.name} onClick={() => setCustomer(customer === c.name ? '' : c.name)}>{c.name}<b>{c.products}</b></button>)}</div>}
        <DataTable columns={columns} rows={shown} rowKey={r => r.productId} emptyMessage="No products are attached to this shipment yet."/>
        {report.rows.some(r => r.shared) && <p className="muted">* {t('This product is in more than one shipment, so the India receipt is for all of them.')}</p>}
      </section>
    </div>
  </dialog>;
}
