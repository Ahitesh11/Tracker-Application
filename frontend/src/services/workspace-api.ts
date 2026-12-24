export interface Product {
  photos?: string[]; /** Set by a PI import: the file, the unmapped source cells and the fields a person verified. */ source?: { file: string; sheet: string; row: number; extra: Record<string, string>; verified: string[]; importedAt: string }; hold?: string; holdAt?: string; holdBy?: string; destination?: string;
  id: string; pi: string; order: string; customer: string; vendor: string; name: string; specs: string; dimensions: string;
  category: string; subcategory: string; quantity: number; unit: string; authorization: string; production: string;
  required: string; originalRequired: string; expectedCompletion: string; instructionDate: string; ackDate: string; startDate: string; completionDate: string;
  china: number; loaded: number; india: number; delivered: number; calledOut: number; owner: string; nextAction: string; deadline: string;
  shipment: string; container: string; notes: string; issues: string[];
  calloutDate: string; vendorCommitDate: string; quarantined: number; closed: string; closedBy: string; closedReason: string; measurementDate: string;
  planning: { manufacturing: number; logistics: number; confirmation: number; latestInstruction: string; latestComplete: string; latestStart: string; dueDays: number; overdue: boolean; risk: string; stage: string };
}
export interface LeadTime { category: string; subcategory: string; manufacturing: number; transit: number; chinaBuffer: number; consolidation: number; customs: number; delivery: number; safety: number; confirmation?: number }
export const movementTypes = ['China receiving', 'Container loading', 'India receiving', 'Customer delivery', 'Customer return'] as const;
export interface Audit { status: 'Match' | 'Mismatch' | 'Needs review' | 'Unavailable'; summary: string; findings: string[]; loadedSeen: number | null; receivedSeen: number | null; damageSeen: boolean; expectedQuantity: number; shortfall: number; model: string; at: string }
export interface Draft { photos?: string[]; audit?: Audit; auditReview?: { by: string; at: string; note: string }; requestId?: string; id: string; productId: string; type: string; quantity: number; document: string; carton: string; shipment: string; container: string; notes: string; confidence: string; status: string; duplicate: boolean; createdAt: string; createdBy?: string; evidence?: string; reviewedBy?: string }
export interface Activity { photos?: string[]; id: string; productId: string; action: string; quantity: number; document: string; notes: string; actor: string; at: string; source: string; carton?: string; shipment?: string; container?: string; evidence?: string }
export interface Alert { id: string; productId: string; title: string; detail: string; owner: string; severity: string; due: string }
/** Exception records use the workbook-style keys stored by the backend. */
export type ExceptionRow = Record<'Exception_ID' | 'Product_ID' | 'Problem_Type' | 'Description' | 'Quantity' | 'Quarantine' | 'Responsible_Person' | 'Date_Identified' | 'Deadline' | 'Status' | 'Resolution_Notes' | 'Disposition' | 'Raised_By' | 'Resolved_By' | 'Resolved_Date', string>;
export const exceptionTypes = ['Damage', 'Shortage', 'Late vendor', 'Missed container', 'Wrong item / specification', 'Other'] as const;
export type LineStatus = 'Matched' | 'Unmatched' | 'Ambiguous' | 'Duplicate' | 'Quantity issue';
export interface LoadingLine { id: string; productId: string; code: string; description: string; pi: string; quantity: number; unit: string; status: LineStatus; note: string; suggested: string; aiQuantity: number; aiText: string }
export interface TrailEntry { at: string; actor: string; event: string; detail: string }
export interface LoadingList { id: string; shipment: string; container: string; fileName: string; source: string; model: string; status: 'Pending approval' | 'Approved' | 'Rejected'; lines: LoadingLine[]; trail: TrailEntry[]; createdAt: string; createdBy: string; decidedBy?: string; decidedAt?: string }
export interface WorkspaceData { revision: number; source: string; importedAt: string; today: string; products: Product[]; leads: LeadTime[]; drafts: Draft[]; activity: Activity[]; alerts: Alert[]; shipments: Record<string, string>[]; exceptions: ExceptionRow[]; loadingLists: LoadingList[] }
export interface AIStatus { local: boolean; ollama: boolean; models: string[]; gatewayConfigured: boolean; gatewayModel: string; openaiConfigured: boolean; openaiModel: string }
export interface MovementProposal { productId: string; productName: string; type: string; quantity: number; document: string; shipment: string; container: string; notes: string; confidence: string }
import { tx, dateLocale, getLang } from '@/lib/i18n';
const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
export const apiUrl = (path: string) => base + '/api' + path;
/** One key per form submit: if the same request is sent twice (double click, retry), the server creates only one record. */
export const newRequestId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`);
export async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(apiUrl(path), { method: body === undefined ? 'GET' : 'POST', credentials: 'include', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal });
  const data = await response.json().catch(() => ({ error: 'Backend returned an invalid response. Check the server.' }));
  if (response.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('auth-expired'));
  if (!response.ok) throw new Error(tx(data.error || 'Request failed.'));
  return data as T;
}
export const displayDate = (value: string) => !value ? '—' : new Intl.DateTimeFormat(dateLocale(), getLang() === 'zh' ? { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' } : { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(value.length === 10 ? `${value}T12:00:00+05:30` : value));
export type BoxStatus = 'MATCH' | 'MISMATCH' | 'UNKNOWN_ID' | 'UNREADABLE';
export interface BoxCheck { id: string; pi: string; boxNo: string; photo: string; containerRead: string; materialSeen: string; quantitySeen: number | null; expectedMaterial: string; lineIndex: number | null; status: BoxStatus; remarks: string; model: string; at: string; checkedBy?: string }
export interface BoxAuditSummary {
  totalBoxes: number; counts: Record<BoxStatus, number>; ordered: number; received: number; pending: number;
  items: { name: string; ordered: number; listed: number; received: number; pending: number }[];
  duplicates: { boxNo: string; containerId: string; material: string }[];
  unexpected: { boxNo: string; containerRead: string; materialSeen: string; status: BoxStatus }[];
}
export interface BoxAuditData { pi: string; lists: { containerId: string; lines: number }[]; checks: BoxCheck[]; summary: BoxAuditSummary }
export interface DispatchLine { productId: string; name: string; pi: string; order: string; vendor: string; specs: string; dimensions: string; unit: string; quantity: number; availableBefore: number }
/** A dispatch note as it was issued from Customer Delivery. It is never changed afterwards. */
export interface Dispatch { id: string; at: string; date: string; customer: string; lines: DispatchLine[]; totalQuantity: number; transporter: string; vehicle: string; driver: string; phone: string; address: string; notes: string; createdBy: string; requestId?: string }
