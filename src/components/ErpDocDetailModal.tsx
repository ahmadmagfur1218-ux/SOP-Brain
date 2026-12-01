import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Download,
  FileText,
  Loader2,
  Mail,
  MapPin,
  Phone,
  User,
  X,
} from 'lucide-react';
import { fetchApiJson } from '../lib/apiClient';
import { getFreshIdToken } from '../lib/firebase';
import { useI18n } from '../lib/i18n';

export type ErpDocDetailType = 'si' | 'so' | 'do' | 'sr' | 'po' | 'grn' | 'ri' | 'pr';

export type ErpInspectTarget =
  | {
      mode: 'doc';
      docType: ErpDocDetailType;
      id?: number;
      docNo: string;
    }
  | {
      mode: 'contact';
      contactType: 'customer' | 'supplier';
      name: string;
      id?: number;
    };

interface DocLineItem {
  lineNo: number;
  itemCode: string;
  itemName: string;
  qty: number;
  unit: string;
  unitPrice: number;
  discount: number;
  subtotal: number;
  notes?: string;
}

interface DocDetailPayload {
  type: ErpDocDetailType;
  typeLabel: string;
  id: number;
  docNo: string;
  refNo?: string;
  date: string;
  dueDate?: string;
  contactType: 'customer' | 'supplier' | 'internal';
  contactId?: number;
  contactName: string;
  salesmanName?: string;
  warehouse: string;
  currency: string;
  kurs: number;
  statusCode: number;
  statusLabel: string;
  subtotal: number;
  tax: number;
  total: number;
  paid?: number;
  balance?: number;
  notes?: string;
  items: DocLineItem[];
  bridgeUpgradeRequired?: boolean;
  fetchedAt: string;
}

interface ContactProfilePayload {
  contactType: 'customer' | 'supplier';
  contactId: number;
  code: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  summary: {
    invoiceCount: number;
    totalVolume: number;
    totalPaid: number;
    openBalance: number;
    overdueCount: number;
    overdueAmount: number;
    paymentRatePct: number;
  };
  recentDocs: Array<{
    type: ErpDocDetailType;
    id: number;
    docNo: string;
    date: string;
    dueDate?: string;
    total: number;
    paid: number;
    balance: number;
    isOverdue: boolean;
    statusLabel: string;
  }>;
  fetchedAt: string;
}

interface ErpDocDetailModalProps {
  target: ErpInspectTarget | null;
  idToken: string;
  onClose: () => void;
  onDownloadBridge?: () => void;
}

function fmtIdr(val: number): string {
  return `Rp ${Math.round(val || 0).toLocaleString('id-ID')}`;
}

export const ErpDocDetailModal: React.FC<ErpDocDetailModalProps> = ({
  target,
  idToken,
  onClose,
  onDownloadBridge,
}) => {
  const { tr, formatNumber } = useI18n();
  const [historyStack, setHistoryStack] = useState<ErpInspectTarget[]>([]);
  const [activeTarget, setActiveTarget] = useState<ErpInspectTarget | null>(target);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [docData, setDocData] = useState<DocDetailPayload | null>(null);
  const [contactData, setContactData] = useState<ContactProfilePayload | null>(null);

  useEffect(() => {
    setActiveTarget(target);
    setHistoryStack([]);
  }, [target]);

  useEffect(() => {
    if (!activeTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTarget, onClose]);

  useEffect(() => {
    if (!activeTarget) return;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      setDocData(null);
      setContactData(null);
      try {
        const freshToken = (await getFreshIdToken()) || idToken;
        if (activeTarget.mode === 'doc') {
          const qs = new URLSearchParams();
          qs.set('type', activeTarget.docType);
          if (activeTarget.id) qs.set('id', String(activeTarget.id));
          if (activeTarget.docNo) qs.set('docNo', activeTarget.docNo);
          const payload = await fetchApiJson<DocDetailPayload>(
            `/api/erp/doc-detail?${qs.toString()}`,
            { headers: { Authorization: `Bearer ${freshToken}` } },
            'Gagal memuat rincian dokumen ERP.'
          );
          if (!cancelled) setDocData(payload);
        } else {
          const qs = new URLSearchParams();
          qs.set('type', activeTarget.contactType);
          qs.set('name', activeTarget.name);
          if (activeTarget.id) qs.set('id', String(activeTarget.id));
          const payload = await fetchApiJson<ContactProfilePayload>(
            `/api/erp/contact-profile?${qs.toString()}`,
            { headers: { Authorization: `Bearer ${freshToken}` } },
            'Gagal memuat profil kontak ERP.'
          );
          if (!cancelled) setContactData(payload);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal memuat detail ERP.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeTarget, idToken]);

  if (!activeTarget) return null;

  const navigateNested = (next: ErpInspectTarget) => {
    setHistoryStack((prev) => [...prev, activeTarget]);
    setActiveTarget(next);
  };

  const navigateBack = () => {
    if (historyStack.length === 0) return;
    const prevTarget = historyStack[historyStack.length - 1];
    setHistoryStack((prev) => prev.slice(0, -1));
    setActiveTarget(prevTarget);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-start justify-between gap-3">
          <div className="min-w-0 flex items-start gap-2.5">
            {historyStack.length > 0 && (
              <button
                type="button"
                onClick={navigateBack}
                className="mt-0.5 p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
                title={tr('Kembali', 'Back', '戻る')}
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[var(--accent-text)] flex items-center gap-1.5">
                {activeTarget.mode === 'doc' ? (
                  <>
                    <FileText className="w-3.5 h-3.5" />
                    <span>
                      {docData?.typeLabel ||
                        tr('Detail Dokumen ERP', 'ERP Document Detail', 'ERP伝票詳細')}
                    </span>
                  </>
                ) : (
                  <>
                    <Building2 className="w-3.5 h-3.5" />
                    <span>
                      {activeTarget.contactType === 'supplier'
                        ? tr('Profil Supplier ERP', 'ERP Supplier Profile', 'サプライヤー情報')
                        : tr('Profil Customer ERP', 'ERP Customer Profile', '顧客プロフィール')}
                    </span>
                  </>
                )}
              </p>
              <h3 className="font-display text-base sm:text-lg font-semibold text-[var(--text)] truncate mt-0.5">
                {activeTarget.mode === 'doc'
                  ? docData?.docNo || activeTarget.docNo
                  : contactData?.name || activeTarget.name}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Tutup', 'Close', '閉じる')}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-xs text-[var(--text-muted)]">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
              <span>
                {tr(
                  'Mengambil data langsung dari database ERP...',
                  'Loading live data from ERP database...',
                  'ERPデータベースから最新情報を読み込み中...'
                )}
              </span>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 p-4 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span>{error}</span>
            </div>
          ) : activeTarget.mode === 'doc' && docData ? (
            <>
              {docData.bridgeUpgradeRequired ? (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-5 space-y-3 text-xs text-amber-950 dark:text-amber-200">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <div className="space-y-1">
                      <p className="font-semibold">
                        {tr(
                          'Bridge Lokal ERP Perlu Diperbarui untuk Membaca Rincian Item Dokumen',
                          'Local ERP Bridge Update Needed for Line-Item Document Details',
                          '伝票明細を表示するにはローカルERPブリッジの更新が必要です'
                        )}
                      </p>
                      <p className="leading-relaxed opacity-90">
                        {tr(
                          'Unduh file erp-mysql-bridge.mjs terbaru lalu jalankan ulang PM2 agar rincian barang, harga satuan, dan subtotal per transaksi dapat dibuka langsung.',
                          'Download the latest erp-mysql-bridge.mjs and restart PM2 to inspect itemized products, unit prices, and subtotals.',
                          '最新の erp-mysql-bridge.mjs をダウンロードしてPM2を再起動すると、明細行や単価を確認できます。'
                        )}
                      </p>
                    </div>
                  </div>
                  {onDownloadBridge && (
                    <button
                      type="button"
                      onClick={onDownloadBridge}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] font-semibold transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{tr('Unduh Bridge Terbaru', 'Download Latest Bridge', '最新ブリッジを入手')}</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Document Metadata Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-4 text-xs">
                    <div>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {tr('Tanggal / Jatuh Tempo', 'Date / Due Date', '日付 / 期日')}
                      </p>
                      <p className="mt-1 font-mono tabular-nums font-semibold text-[var(--text)]">
                        {docData.date || '-'}
                      </p>
                      {docData.dueDate && (
                        <p className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                          JT: {docData.dueDate}
                        </p>
                      )}
                    </div>

                    <div>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {docData.contactType === 'supplier'
                          ? 'Supplier'
                          : docData.contactType === 'customer'
                            ? 'Customer'
                            : 'Kontak'}
                      </p>
                      {docData.contactType !== 'internal' && docData.contactName !== '-' ? (
                        <button
                          type="button"
                          onClick={() =>
                            navigateNested({
                              mode: 'contact',
                              contactType:
                                docData.contactType === 'supplier' ? 'supplier' : 'customer',
                              name: docData.contactName,
                              id: docData.contactId,
                            })
                          }
                          className="mt-1 text-left font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                        >
                          {docData.contactName}
                        </button>
                      ) : (
                        <p className="mt-1 font-semibold text-[var(--text)]">
                          {docData.contactName}
                        </p>
                      )}
                      {docData.salesmanName && (
                        <p className="text-[11px] text-[var(--text-muted)] truncate">
                          Sales: {docData.salesmanName}
                        </p>
                      )}
                    </div>

                    <div>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {tr('Gudang & Mata Uang', 'Warehouse & Currency', '倉庫・通貨')}
                      </p>
                      <p className="mt-1 font-semibold text-[var(--text)] truncate">
                        {docData.warehouse || '-'}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                        {docData.currency}
                        {docData.kurs !== 1 ? ` · Kurs ${formatNumber(docData.kurs)}` : ''}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] text-[var(--text-muted)]">Status</p>
                      <p className="mt-1 font-semibold text-[var(--text)]">
                        {docData.statusLabel}
                      </p>
                      {docData.refNo && (
                        <p className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                          Ref: {docData.refNo}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Line Items Table */}
                  <div className="rounded-xl border border-[var(--border)] overflow-hidden">
                    <div className="px-4 py-2.5 bg-[var(--surface-2)]/60 border-b border-[var(--border)] flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--text)]">
                        {tr('Rincian Item Transaksi', 'Transaction Line Items', '取引明細')} (
                        {formatNumber(docData.items.length)})
                      </span>
                    </div>
                    {docData.items.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                        {tr(
                          'Tidak ada baris rincian barang pada dokumen ini.',
                          'No line items recorded for this document.',
                          'この伝票に明細行がありません。'
                        )}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-[var(--border)] text-[var(--text-muted)] bg-[var(--surface-2)]/30">
                              <th className="px-3.5 py-2 font-semibold w-9">#</th>
                              <th className="px-3.5 py-2 font-semibold">
                                {tr('Kode & Nama Barang', 'Item Code & Name', '品目')}
                              </th>
                              <th className="px-3.5 py-2 font-semibold text-right whitespace-nowrap">
                                Qty
                              </th>
                              <th className="px-3.5 py-2 font-semibold text-right whitespace-nowrap">
                                {tr('Harga Satuan', 'Unit Price', '単価')}
                              </th>
                              <th className="px-3.5 py-2 font-semibold text-right whitespace-nowrap">
                                {tr('Diskon', 'Discount', '値引')}
                              </th>
                              <th className="px-3.5 py-2 font-semibold text-right whitespace-nowrap">
                                Subtotal
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border)]/70">
                            {docData.items.map((it) => (
                              <tr key={it.lineNo}>
                                <td className="px-3.5 py-2.5 font-mono text-[var(--text-muted)]">
                                  {it.lineNo}
                                </td>
                                <td className="px-3.5 py-2.5">
                                  <p className="font-medium text-[var(--text)]">{it.itemName}</p>
                                  <p className="text-[11px] font-mono text-[var(--text-muted)]">
                                    {it.itemCode}
                                    {it.notes ? ` · ${it.notes}` : ''}
                                  </p>
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--text)]">
                                  {formatNumber(it.qty)}{' '}
                                  <span className="text-[11px] text-[var(--text-muted)]">
                                    {it.unit}
                                  </span>
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--text-muted)]">
                                  {fmtIdr(it.unitPrice)}
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--text-muted)]">
                                  {it.discount > 0 ? fmtIdr(it.discount) : '-'}
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap text-[var(--text)]">
                                  {fmtIdr(it.subtotal)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Totals & Notes */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                    <div className="sm:col-span-7 text-xs">
                      {docData.notes && (
                        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/30 p-3">
                          <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                            {tr('Catatan Dokumen', 'Document Notes', '備考')}
                          </p>
                          <p className="text-[var(--text)] whitespace-pre-wrap leading-relaxed">
                            {docData.notes}
                          </p>
                        </div>
                      )}
                    </div>
                    <div className="sm:col-span-5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-3.5 space-y-1.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--text-muted)]">Subtotal</span>
                        <span className="font-mono tabular-nums text-[var(--text)]">
                          {fmtIdr(docData.subtotal)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--text-muted)]">PPN / Pajak</span>
                        <span className="font-mono tabular-nums text-[var(--text)]">
                          {fmtIdr(docData.tax)}
                        </span>
                      </div>
                      <div className="pt-1.5 mt-1 border-t border-[var(--border)] flex justify-between gap-2 font-semibold">
                        <span className="text-[var(--text)]">Grand Total</span>
                        <span className="font-mono tabular-nums text-[var(--text)]">
                          {fmtIdr(docData.total)}
                        </span>
                      </div>
                      {typeof docData.paid === 'number' && (
                        <>
                          <div className="flex justify-between gap-2">
                            <span className="text-[var(--text-muted)]">
                              {tr('Terbayar', 'Paid', '入金/支払済')}
                            </span>
                            <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                              {fmtIdr(docData.paid)}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2 font-semibold">
                            <span className="text-[var(--text-muted)]">
                              {tr('Sisa Saldo', 'Open Balance', '未決済残高')}
                            </span>
                            <span
                              className={`font-mono tabular-nums ${
                                (docData.balance || 0) > 0
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {fmtIdr(docData.balance || 0)}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </>
              )}
            </>
          ) : activeTarget.mode === 'contact' && contactData ? (
            <>
              {/* Contact Identity Bar */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-4 flex flex-wrap gap-x-6 gap-y-2 text-xs text-[var(--text-muted)]">
                {contactData.code && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[var(--text)]">
                    <User className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                    {contactData.code}
                  </span>
                )}
                {contactData.phone && (
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5" />
                    {contactData.phone}
                  </span>
                )}
                {contactData.email && (
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5" />
                    {contactData.email}
                  </span>
                )}
                {contactData.address && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5" />
                    {contactData.address}
                  </span>
                )}
                {!contactData.code &&
                  !contactData.phone &&
                  !contactData.email &&
                  !contactData.address && (
                    <span>
                      {tr(
                        'Menampilkan ringkasan transaksi historis dari ERP.',
                        'Showing historical transaction summary from ERP.',
                        'ERPの取引履歴サマリーを表示しています。'
                      )}
                    </span>
                  )}
              </div>

              {/* 4 Contact KPI Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {tr('Total Transaksi', 'Total Volume', '取引総額')}
                  </p>
                  <p className="mt-1 font-mono tabular-nums text-sm font-bold text-[var(--text)]">
                    {fmtIdr(contactData.summary.totalVolume)}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {formatNumber(contactData.summary.invoiceCount)} faktur
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {tr('Rasio Pembayaran', 'Payment Rate', '決済率')}
                  </p>
                  <p className="mt-1 font-mono tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400">
                    {contactData.summary.paymentRatePct.toFixed(1)}%
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono">
                    {fmtIdr(contactData.summary.totalPaid)}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {contactData.contactType === 'supplier'
                      ? tr('Sisa Hutang (AP)', 'Open AP Balance', '未払残高')
                      : tr('Sisa Piutang (AR)', 'Open AR Balance', '未収残高')}
                  </p>
                  <p className="mt-1 font-mono tabular-nums text-sm font-bold text-amber-700 dark:text-amber-400">
                    {fmtIdr(contactData.summary.openBalance)}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {tr('Jatuh Tempo (Overdue)', 'Overdue', '期限超過')}
                  </p>
                  <p
                    className={`mt-1 font-mono tabular-nums text-sm font-bold ${
                      contactData.summary.overdueAmount > 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-[var(--text)]'
                    }`}
                  >
                    {fmtIdr(contactData.summary.overdueAmount)}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {formatNumber(contactData.summary.overdueCount)} faktur
                  </p>
                </div>
              </div>

              {/* Recent Documents Table */}
              <div className="rounded-xl border border-[var(--border)] overflow-hidden">
                <div className="px-4 py-2.5 bg-[var(--surface-2)]/60 border-b border-[var(--border)] text-xs font-semibold text-[var(--text)]">
                  {tr('Riwayat Faktur Terbaru', 'Recent Invoices', '最近の請求書')} (
                  {formatNumber(contactData.recentDocs.length)})
                </div>
                {contactData.recentDocs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                    {tr('Belum ada riwayat faktur.', 'No invoice history found.', '請求履歴がありません。')}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-[var(--text-muted)] bg-[var(--surface-2)]/30">
                          <th className="px-3.5 py-2 font-semibold">No. Faktur</th>
                          <th className="px-3.5 py-2 font-semibold">Tanggal</th>
                          <th className="px-3.5 py-2 font-semibold">Jatuh Tempo</th>
                          <th className="px-3.5 py-2 font-semibold text-right">Total</th>
                          <th className="px-3.5 py-2 font-semibold text-right">Sisa</th>
                          <th className="px-3.5 py-2 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]/70">
                        {contactData.recentDocs.map((d) => (
                          <tr
                            key={`${d.type}-${d.id}-${d.docNo}`}
                            className="hover:bg-[var(--surface-2)]/40 transition-colors"
                          >
                            <td className="px-3.5 py-2.5 font-mono">
                              <button
                                type="button"
                                onClick={() =>
                                  navigateNested({
                                    mode: 'doc',
                                    docType: d.type,
                                    id: d.id,
                                    docNo: d.docNo,
                                  })
                                }
                                className="font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                              >
                                {d.docNo}
                              </button>
                            </td>
                            <td className="px-3.5 py-2.5 font-mono tabular-nums text-[var(--text-muted)]">
                              {d.date || '-'}
                            </td>
                            <td
                              className={`px-3.5 py-2.5 font-mono tabular-nums ${
                                d.isOverdue
                                  ? 'text-rose-700 dark:text-rose-400 font-semibold'
                                  : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {d.dueDate || '-'}
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-[var(--text)]">
                              {fmtIdr(d.total)}
                            </td>
                            <td
                              className={`px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold ${
                                d.balance > 0
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {d.balance > 0 ? fmtIdr(d.balance) : 'Lunas'}
                            </td>
                            <td className="px-3.5 py-2.5 text-[var(--text-muted)]">
                              {d.statusLabel}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
