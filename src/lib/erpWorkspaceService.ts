import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { UserProfile } from '../types/sop';

export type InvoiceFollowupStatus =
  | 'Belum Ditagih'
  | 'Sudah Dihubungi'
  | 'Janji Bayar'
  | 'Sengketa'
  | 'Selesai';

export type InvoiceFollowupChannel = 'none' | 'whatsapp' | 'email' | 'phone' | 'visit';

export interface InvoiceFollowupRecord {
  id: string;
  scope: 'workspace';
  invoiceId: number;
  docNo: string;
  customerName: string;
  salesmanName: string;
  status: InvoiceFollowupStatus;
  promiseDate: string;
  note: string;
  lastContactChannel: InvoiceFollowupChannel;
  updatedByUid: string;
  updatedByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalesmanTargetRecord {
  id: string;
  scope: 'workspace';
  periodMonth: string; // YYYY-MM
  salesmanKey: string;
  salesmanId: number;
  salesmanName: string;
  targetRevenue: number;
  targetCollectionPct: number;
  notes: string;
  updatedByUid: string;
  updatedByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export function sanitizeFirestoreId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 110);
  return cleaned || 'item';
}

export function buildInvoiceFollowupId(invoiceId: number, docNo: string): string {
  if (invoiceId > 0) return sanitizeFirestoreId(`si_${invoiceId}`);
  return sanitizeFirestoreId(`si_doc_${docNo}`);
}

export function buildSalesmanTargetKey(salesmanId: number, salesmanName: string): string {
  if (salesmanId > 0) return `id_${salesmanId}`;
  return sanitizeFirestoreId(`name_${salesmanName.toLowerCase()}`);
}

export function buildSalesmanTargetDocId(periodMonth: string, salesmanKey: string): string {
  return sanitizeFirestoreId(`${periodMonth}__${salesmanKey}`);
}

export function subscribeInvoiceFollowups(
  onChange: (map: Record<string, InvoiceFollowupRecord>) => void
): Unsubscribe {
  const q = query(collection(db, 'invoice_followups'), where('scope', '==', 'workspace'));
  return onSnapshot(
    q,
    (snap) => {
      const next: Record<string, InvoiceFollowupRecord> = {};
      snap.forEach((docSnap) => {
        const d = docSnap.data() as InvoiceFollowupRecord;
        next[docSnap.id] = { ...d, id: docSnap.id };
      });
      onChange(next);
    },
    (err) => {
      console.warn('[invoice_followups] subscription error:', err);
    }
  );
}

export async function saveInvoiceFollowup(
  user: UserProfile,
  input: {
    invoiceId: number;
    docNo: string;
    customerName: string;
    salesmanName: string;
    status: InvoiceFollowupStatus;
    promiseDate: string;
    note: string;
    lastContactChannel: InvoiceFollowupChannel;
  }
): Promise<InvoiceFollowupRecord> {
  const id = buildInvoiceFollowupId(input.invoiceId, input.docNo);
  const path = `invoice_followups/${id}`;
  try {
    const ref = doc(db, 'invoice_followups', id);
    const existingSnap = await getDoc(ref);
    const existingCreatedAt = existingSnap.exists() ? existingSnap.data()?.createdAt : null;

    const payload = {
      id,
      scope: 'workspace' as const,
      invoiceId: Math.max(0, Math.floor(Number(input.invoiceId) || 0)),
      docNo: String(input.docNo || '-').trim().slice(0, 80),
      customerName: String(input.customerName || '-').trim().slice(0, 160),
      salesmanName: String(input.salesmanName || '').trim().slice(0, 120),
      status: input.status,
      promiseDate: String(input.promiseDate || '').trim().slice(0, 20),
      note: String(input.note || '').trim().slice(0, 1000),
      lastContactChannel: input.lastContactChannel || 'none',
      updatedByUid: user.uid,
      updatedByName: String(user.displayName || user.email || 'Pengguna').trim().slice(0, 120),
      createdAt: existingCreatedAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, payload);
    return {
      ...payload,
      createdAt: existingCreatedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeSalesmanTargets(
  periodMonth: string,
  onChange: (records: SalesmanTargetRecord[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'salesman_targets'),
    where('scope', '==', 'workspace'),
    where('periodMonth', '==', periodMonth)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: SalesmanTargetRecord[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as SalesmanTargetRecord;
        list.push({ ...d, id: docSnap.id });
      });
      onChange(list);
    },
    (err) => {
      console.warn('[salesman_targets] subscription error:', err);
    }
  );
}

export async function saveSalesmanTarget(
  user: UserProfile,
  input: {
    periodMonth: string;
    salesmanKey: string;
    salesmanId: number;
    salesmanName: string;
    targetRevenue: number;
    targetCollectionPct: number;
    notes?: string;
  }
): Promise<SalesmanTargetRecord> {
  const periodMonth = String(input.periodMonth || '').trim().slice(0, 20);
  const salesmanKey = sanitizeFirestoreId(input.salesmanKey);
  const id = buildSalesmanTargetDocId(periodMonth, salesmanKey);
  const path = `salesman_targets/${id}`;
  try {
    const ref = doc(db, 'salesman_targets', id);
    const existingSnap = await getDoc(ref);
    const existingCreatedAt = existingSnap.exists() ? existingSnap.data()?.createdAt : null;

    const payload = {
      id,
      scope: 'workspace' as const,
      periodMonth,
      salesmanKey,
      salesmanId: Math.max(0, Math.floor(Number(input.salesmanId) || 0)),
      salesmanName: String(input.salesmanName || '-').trim().slice(0, 160),
      targetRevenue: Math.max(0, Math.min(100_000_000_000_000, Number(input.targetRevenue) || 0)),
      targetCollectionPct: Math.max(0, Math.min(100, Number(input.targetCollectionPct) || 85)),
      notes: String(input.notes || '').trim().slice(0, 500),
      updatedByUid: user.uid,
      updatedByName: String(user.displayName || user.email || 'Admin').trim().slice(0, 120),
      createdAt: existingCreatedAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, payload);
    return {
      ...payload,
      createdAt: existingCreatedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Generates ready-to-send WhatsApp or Email reminder text for an overdue invoice.
 */
export function buildOverdueReminderText(params: {
  channel: 'whatsapp' | 'email';
  customerName: string;
  docNo: string;
  invoiceDate: string;
  dueDate: string;
  daysOverdue: number;
  balanceAmount: number;
  senderName?: string;
}): string {
  const formattedAmt = `Rp ${Math.round(params.balanceAmount || 0).toLocaleString('id-ID')}`;
  const sender = params.senderName?.trim() || 'Tim Finance & Penagihan';

  if (params.channel === 'email') {
    return [
      `Subjek: Pengingat Pembayaran Faktur ${params.docNo} — ${params.customerName}`,
      '',
      `Yth. Bagian Keuangan ${params.customerName},`,
      '',
      `Dengan hormat, kami informasikan bahwa faktur berikut telah melewati tanggal jatuh tempo:`,
      `- Nomor Faktur : ${params.docNo}`,
      `- Tanggal Faktur : ${params.invoiceDate || '-'}`,
      `- Jatuh Tempo : ${params.dueDate || '-'} (${params.daysOverdue} hari terlambat)`,
      `- Sisa Tagihan : ${formattedAmt}`,
      '',
      `Mohon kesediaan Bapak/Ibu untuk melakukan konfirmasi jadwal pembayaran atau mengirimkan bukti transfer apabila pembayaran telah dilakukan.`,
      '',
      `Terima kasih atas kerja samanya.`,
      `Hormat kami,`,
      sender,
    ].join('\n');
  }

  return [
    `Halo Bapak/Ibu tim Finance *${params.customerName}*,`,
    '',
    `Mohon izin menginformasikan pengingat tagihan jatuh tempo:`,
    `• No. Faktur: *${params.docNo}*`,
    `• Jatuh Tempo: ${params.dueDate || '-'} (terlambat ${params.daysOverdue} hari)`,
    `• Sisa Tagihan: *${formattedAmt}*`,
    '',
    `Mohon konfirmasi rencana pembayarannya ya Pak/Bu. Jika sudah dilakukan transfer, mohon kirimkan bukti pembayarannya. Terima kasih.`,
  ].join('\n');
}
