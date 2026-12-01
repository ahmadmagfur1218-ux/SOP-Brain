import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  FileSpreadsheet,
  Filter,
  MessageSquareText,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type {
  ErpSalesKpi,
  ErpSalesmanKpiRow,
  ErpSalesmanMonthlyRow,
} from './ErpSalesPanel';

interface ErpSalesmanKpiViewProps {
  rows: ErpSalesmanKpiRow[];
  monthlyRows: ErpSalesmanMonthlyRow[];
  source: 'database' | 'sample';
  companyKpi: ErpSalesKpi;
  period: { dateFrom: string; dateTo: string };
  fetchedAt: string;
  onFilterSalesmanInvoices: (salesmanName: string) => void;
  onAskAiQuestion: (question: string) => void;
  onDownloadBridge: () => void;
}

type SortKey =
  | 'totalRevenue'
  | 'collectionRatePct'
  | 'invoiceCount'
  | 'customerCount'
  | 'avgInvoiceValue'
  | 'totalReceivable'
  | 'overdueAmount'
  | 'salesmanName';

function fmtIdr(val: number): string {
  return `Rp ${Math.round(val || 0).toLocaleString('id-ID')}`;
}

function fmtCompactIdr(val: number): string {
  const abs = Math.abs(val || 0);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000).toFixed(2)} M`;
  if (abs >= 1_000_000) return `${sign}Rp ${(abs / 1_000_000).toFixed(1)} Jt`;
  return fmtIdr(val);
}

function fmtPct(val: number): string {
  const num = Number.isFinite(val) ? val : 0;
  return `${num.toFixed(1)}%`;
}

function csvCell(val: string | number | undefined): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function ErpSalesmanKpiView({
  rows,
  monthlyRows,
  source,
  companyKpi,
  period,
  fetchedAt,
  onFilterSalesmanInvoices,
  onAskAiQuestion,
  onDownloadBridge,
}: ErpSalesmanKpiViewProps) {
  const { tr, localeTag, formatNumber } = useI18n();
  const [sortKey, setSortKey] = useState<SortKey>('totalRevenue');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [hideUnassignedInChart, setHideUnassignedInChart] = useState(false);
  const [selectedSalesmanKey, setSelectedSalesmanKey] = useState<string | null>(null);

  const hasSoData = useMemo(() => rows.some((r) => typeof r.soCount === 'number'), [rows]);
  const hasReturnData = useMemo(() => rows.some((r) => typeof r.returnCount === 'number'), [rows]);
  const hasUnassigned = useMemo(() => rows.some((r) => r.isUnassigned), [rows]);

  const rowKey = (r: ErpSalesmanKpiRow) =>
    `${r.salesmanId}::${r.salesmanCode || ''}::${r.salesmanName}`;

  const sortedRows = useMemo(() => {
    const list = [...rows];
    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'salesmanName') {
        cmp = a.salesmanName.localeCompare(b.salesmanName, 'id');
      } else {
        cmp = (a[sortKey] || 0) - (b[sortKey] || 0);
      }
      if (cmp === 0) cmp = b.totalRevenue - a.totalRevenue;
      return sortDir === 'desc' ? -cmp : cmp;
    });
    return list;
  }, [rows, sortKey, sortDir]);

  const chartRows = useMemo(() => {
    const base = hideUnassignedInChart ? sortedRows.filter((r) => !r.isUnassigned) : sortedRows;
    return base.slice(0, 12);
  }, [sortedRows, hideUnassignedInChart]);

  const summary = useMemo(() => {
    const activeNamed = rows.filter((r) => !r.isUnassigned && (r.invoiceCount > 0 || r.totalRevenue > 0));
    const totalRevenue = rows.reduce((s, r) => s + (r.totalRevenue || 0), 0);
    const totalPaid = rows.reduce((s, r) => s + (r.totalPaid || 0), 0);
    const totalInvoices = rows.reduce((s, r) => s + (r.invoiceCount || 0), 0);
    const totalReceivable = rows.reduce((s, r) => s + (r.totalReceivable || 0), 0);
    const totalUnpaidCount = rows.reduce((s, r) => s + (r.unpaidInvoiceCount || 0), 0);
    const totalOverdueAmount = rows.reduce((s, r) => s + (r.overdueAmount || 0), 0);
    const totalOverdueCount = rows.reduce((s, r) => s + (r.overdueInvoiceCount || 0), 0);
    const totalSoCount = rows.reduce((s, r) => s + (r.soCount || 0), 0);
    const totalSoValue = rows.reduce((s, r) => s + (r.soTotalValue || 0), 0);
    const totalReturnCount = rows.reduce((s, r) => s + (r.returnCount || 0), 0);
    const totalReturnValue = rows.reduce((s, r) => s + (r.returnTotalValue || 0), 0);

    const collectionRatePct = totalRevenue > 0 ? (totalPaid / totalRevenue) * 100 : 0;
    const avgRevenuePerSalesman =
      activeNamed.length > 0
        ? activeNamed.reduce((s, r) => s + (r.totalRevenue || 0), 0) / activeNamed.length
        : 0;
    const avgInvoiceValue = totalInvoices > 0 ? totalRevenue / totalInvoices : 0;

    const topPerformer = [...rows]
      .filter((r) => !r.isUnassigned && r.totalRevenue > 0)
      .sort((a, b) => b.totalRevenue - a.totalRevenue)[0] || null;

    return {
      activeCount: activeNamed.length,
      totalCount: rows.length,
      totalRevenue,
      totalPaid,
      totalInvoices,
      totalReceivable,
      totalUnpaidCount,
      totalOverdueAmount,
      totalOverdueCount,
      totalSoCount,
      totalSoValue,
      totalReturnCount,
      totalReturnValue,
      collectionRatePct,
      avgRevenuePerSalesman,
      avgInvoiceValue,
      topPerformer,
    };
  }, [rows]);

  const selectedSalesman = useMemo(() => {
    if (!selectedSalesmanKey) return null;
    return rows.find((r) => rowKey(r) === selectedSalesmanKey) || null;
  }, [rows, selectedSalesmanKey]);

  const selectedMonthly = useMemo(() => {
    if (!selectedSalesman) return [];
    return monthlyRows
      .filter(
        (m) =>
          (selectedSalesman.salesmanId > 0 && m.salesmanId === selectedSalesman.salesmanId) ||
          (selectedSalesman.salesmanId === 0 &&
            m.salesmanId === 0 &&
            m.salesmanName === selectedSalesman.salesmanName) ||
          m.salesmanName.toLowerCase() === selectedSalesman.salesmanName.toLowerCase()
      )
      .sort((a, b) => b.month.localeCompare(a.month));
  }, [monthlyRows, selectedSalesman]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'salesmanName' ? 'asc' : 'desc');
    }
  };

  const chartMetricValue = (r: ErpSalesmanKpiRow): number => {
    switch (sortKey) {
      case 'collectionRatePct':
        return r.collectionRatePct;
      case 'invoiceCount':
        return r.invoiceCount;
      case 'customerCount':
        return r.customerCount;
      case 'avgInvoiceValue':
        return r.avgInvoiceValue;
      case 'totalReceivable':
        return r.totalReceivable;
      case 'overdueAmount':
        return r.overdueAmount;
      default:
        return r.totalRevenue;
    }
  };

  const chartMaxVal = useMemo(() => {
    if (sortKey === 'collectionRatePct') return 100;
    const max = chartRows.reduce((m, r) => Math.max(m, chartMetricValue(r)), 0);
    return max > 0 ? max : 1;
  }, [chartRows, sortKey]);

  const formatChartMetric = (r: ErpSalesmanKpiRow): string => {
    switch (sortKey) {
      case 'collectionRatePct':
        return fmtPct(r.collectionRatePct);
      case 'invoiceCount':
        return `${formatNumber(r.invoiceCount)} ${tr('faktur', 'inv', '件')}`;
      case 'customerCount':
        return `${formatNumber(r.customerCount)} ${tr('cust', 'cust', '社')}`;
      case 'avgInvoiceValue':
        return fmtCompactIdr(r.avgInvoiceValue);
      case 'totalReceivable':
        return fmtCompactIdr(r.totalReceivable);
      case 'overdueAmount':
        return fmtCompactIdr(r.overdueAmount);
      default:
        return fmtCompactIdr(r.totalRevenue);
    }
  };

  const collectionTone = (pct: number) => {
    if (pct >= 80) return 'text-emerald-700 dark:text-emerald-400';
    if (pct >= 50) return 'text-amber-700 dark:text-amber-400';
    return 'text-rose-700 dark:text-rose-400';
  };

  const collectionStateLabel = (pct: number) => {
    if (pct >= 80) return tr('Baik', 'Healthy', '良好');
    if (pct >= 50) return tr('Pantau', 'Watch', '注意');
    return tr('Perlu Tagih', 'Follow-up', '要回収');
  };

  const handleExportCsv = () => {
    const headers = [
      'Rank',
      'Salesman Code',
      'Salesman Name',
      'Active Customers',
      'Invoices',
      'Avg Invoice Value (IDR)',
      'Total Revenue (IDR)',
      'Revenue Share (%)',
      'Total Paid (IDR)',
      'Collection Rate (%)',
      'Unpaid Invoices (Cumulative)',
      'Total Receivable (IDR)',
      'Overdue Invoices',
      'Overdue Amount (IDR)',
      ...(hasSoData ? ['SO Count', 'SO Value (IDR)'] : []),
      ...(hasReturnData ? ['Return Count', 'Return Value (IDR)'] : []),
    ];

    const dataLines = sortedRows.map((r, idx) => [
      idx + 1,
      r.salesmanCode || '-',
      r.salesmanName,
      r.customerCount,
      r.invoiceCount,
      Math.round(r.avgInvoiceValue),
      Math.round(r.totalRevenue),
      r.revenueSharePct.toFixed(2),
      Math.round(r.totalPaid),
      r.collectionRatePct.toFixed(2),
      r.unpaidInvoiceCount,
      Math.round(r.totalReceivable),
      r.overdueInvoiceCount,
      Math.round(r.overdueAmount),
      ...(hasSoData ? [r.soCount ?? 0, Math.round(r.soTotalValue ?? 0)] : []),
      ...(hasReturnData ? [r.returnCount ?? 0, Math.round(r.returnTotalValue ?? 0)] : []),
    ]);

    const csvString =
      '\uFEFF' +
      [headers, ...dataLines].map((line) => line.map(csvCell).join(',')).join('\r\n');

    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const fromSlug = period.dateFrom || 'all';
    const toSlug = period.dateTo || 'latest';
    link.download = `salesman-kpi-${fromSlug}_${toSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const SortIndicator = ({ column }: { column: SortKey }) => {
    if (sortKey !== column) {
      return <ArrowUpDown className="w-3 h-3 opacity-40 inline-block ml-1" />;
    }
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 text-[var(--accent-text)] dark:text-[var(--accent)] inline-block ml-1" />
    ) : (
      <ArrowUp className="w-3 h-3 text-[var(--accent-text)] dark:text-[var(--accent)] inline-block ml-1" />
    );
  };

  if (rows.length === 0) {
    return (
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <Users className="w-7 h-7 mx-auto text-slate-400 dark:text-slate-500" />
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
          {tr(
            'Belum ada data KPI Salesman pada periode ini',
            'No Salesman KPI data found for this period',
            'この期間の営業担当KPIデータがありません'
          )}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          {tr(
            'Coba perluas rentang tanggal atau bersihkan kata kunci pencarian untuk melihat performa seluruh salesman.',
            'Try expanding the date range or clearing the search filter to view all salespersons.',
            '期間を広げるか検索条件をクリアして、全営業担当の実績を表示してください。'
          )}
        </p>
      </div>
    );
  }

  const revenueReconciled =
    Math.abs(summary.totalRevenue - (companyKpi.totalRevenue || 0)) <= 1;

  return (
    <div className="space-y-4">
      {/* Bridge Upgrade Banner (only when local bridge is still on an older version with >100 invoices) */}
      {source === 'sample' && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                {tr(
                  'Bridge lokal ERP perlu diperbarui untuk agregasi SQL penuh',
                  'Local ERP bridge update recommended for full SQL aggregation',
                  '完全なSQL集計のためローカルERPブリッジの更新を推奨します'
                )}
              </p>
              <p className="text-amber-800 dark:text-amber-300/90 leading-relaxed">
                {tr(
                  'Saat ini laporan dihitung dari sampel faktur yang dikirim bridge versi lama. Unduh erp-mysql-bridge.mjs terbaru lalu restart PM2 agar seluruh faktur dihitung 100% langsung di MySQL.',
                  'Currently calculated from the invoice sample returned by an older bridge. Download the latest erp-mysql-bridge.mjs and restart PM2 for 100% direct MySQL aggregation.',
                  '現在は旧ブリッジのサンプル請求書から算出しています。最新の erp-mysql-bridge.mjs をダウンロードしてPM2を再起動すると、MySQLで全件集計されます。'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDownloadBridge}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{tr('Unduh Bridge Terbaru', 'Download Latest Bridge', '最新ブリッジを入手')}</span>
          </button>
        </div>
      )}

      {/* 4-Column Executive Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr('Salesman Aktif', 'Active Salespersons', '稼働営業担当')}
          </p>
          <p className="mt-1 font-mono tabular-nums text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            {formatNumber(summary.activeCount)}
            {summary.totalCount > summary.activeCount && (
              <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">
                / {formatNumber(summary.totalCount)}
              </span>
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
            {summary.topPerformer ? (
              <>
                {tr('Top', 'Top', '首位')}:{' '}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {summary.topPerformer.salesmanName}
                </span>{' '}
                ({fmtPct(summary.topPerformer.revenueSharePct)})
              </>
            ) : (
              tr('Belum ada salesman tercatat', 'No assigned salesperson yet', '担当者データなし')
            )}
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr('Total Omzet Tim', 'Team Total Revenue', 'チーム売上合計')}
          </p>
          <p className="mt-1 font-mono tabular-nums text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
            {fmtIdr(summary.totalRevenue)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            {tr('Rata-rata/sales', 'Avg/rep', '担当平均')}: {fmtCompactIdr(summary.avgRevenuePerSalesman)}
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr('Collection Rate Tim', 'Team Collection Rate', 'チーム回収率')}
          </p>
          <p
            className={`mt-1 font-mono tabular-nums text-lg sm:text-xl font-bold ${collectionTone(
              summary.collectionRatePct
            )}`}
          >
            {fmtPct(summary.collectionRatePct)}
            <span className="ml-1.5 font-sans text-xs font-medium">
              · {collectionStateLabel(summary.collectionRatePct)}
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            {tr('Terbayar', 'Paid', '入金済')}: {fmtCompactIdr(summary.totalPaid)}
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr('Piutang & Overdue Tim', 'Team AR & Overdue', 'チーム売掛・遅延')}
          </p>
          <p
            className={`mt-1 font-mono tabular-nums text-lg sm:text-xl font-bold truncate ${
              summary.totalOverdueAmount > 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {fmtIdr(summary.totalReceivable)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            {tr('Overdue', 'Overdue', '期限超過')}:{' '}
            <span
              className={
                summary.totalOverdueAmount > 0
                  ? 'text-rose-600 dark:text-rose-400 font-medium'
                  : ''
              }
            >
              {fmtCompactIdr(summary.totalOverdueAmount)}
            </span>{' '}
            ({formatNumber(summary.totalOverdueCount)})
          </p>
        </div>
      </div>

      {/* Visual Comparison Leaderboard */}
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr(
                'Perbandingan Performa Salesman',
                'Salesperson Performance Comparison',
                '営業担当別パフォーマンス比較'
              )}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {tr(
                'Klik salah satu salesman untuk membuka tren bulanan & daftar fakturnya.',
                'Select any salesperson to inspect monthly trend and drill into their invoices.',
                '営業担当をクリックすると月次推移と請求書詳細を確認できます。'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Metric selector segmented control */}
            <div className="flex items-center gap-1 p-1 bg-[var(--surface-2)] dark:bg-slate-950/70 border border-[var(--border)] dark:border-slate-800 rounded-lg overflow-x-auto max-w-full">
              {(
                [
                  { id: 'totalRevenue', label: tr('Omzet', 'Revenue', '売上') },
                  { id: 'collectionRatePct', label: tr('Collection %', 'Collection %', '回収率') },
                  { id: 'invoiceCount', label: tr('Faktur', 'Invoices', '件数') },
                  { id: 'customerCount', label: tr('Customer', 'Customers', '顧客') },
                  { id: 'overdueAmount', label: tr('Overdue', 'Overdue', '期限超過') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSortKey(opt.id);
                    setSortDir('desc');
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sortKey === opt.id
                      ? 'bg-[var(--surface)] dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {hasUnassigned && (
              <button
                type="button"
                onClick={() => setHideUnassignedInChart((v) => !v)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  hideUnassignedInChart
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent-text)] dark:text-[var(--accent)]'
                    : 'bg-[var(--surface)] dark:bg-slate-900 border-[var(--border)] dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {hideUnassignedInChart
                  ? tr('Tampilkan Tanpa Salesman', 'Show Unassigned', '担当未設定を表示')
                  : tr('Sembunyikan Tanpa Salesman', 'Hide Unassigned', '担当未設定を非表示')}
              </button>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 hover:border-[var(--accent)] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--accent-text)] dark:text-[var(--accent)]" />
              <span>{tr('Ekspor CSV', 'Export CSV', 'CSV出力')}</span>
            </button>
          </div>
        </div>

        {/* Horizontal bars */}
        <div className="space-y-2.5">
          {chartRows.map((r, idx) => {
            const val = chartMetricValue(r);
            const pctWidth = Math.max(val > 0 ? 2 : 0, Math.min(100, (val / chartMaxVal) * 100));
            const isSelected = selectedSalesmanKey === rowKey(r);
            const barColor =
              sortKey === 'overdueAmount'
                ? 'bg-rose-500/85 dark:bg-rose-500/80'
                : sortKey === 'collectionRatePct'
                ? r.collectionRatePct >= 80
                  ? 'bg-emerald-500/85 dark:bg-emerald-500/80'
                  : r.collectionRatePct >= 50
                  ? 'bg-amber-500/85 dark:bg-amber-500/80'
                  : 'bg-rose-500/85 dark:bg-rose-500/80'
                : r.isUnassigned
                ? 'bg-slate-400/75 dark:bg-slate-600'
                : 'bg-[var(--accent)]';

            return (
              <button
                key={rowKey(r)}
                type="button"
                onClick={() =>
                  setSelectedSalesmanKey((prev) => (prev === rowKey(r) ? null : rowKey(r)))
                }
                className={`w-full text-left rounded-lg px-3 py-2 transition-colors cursor-pointer border ${
                  isSelected
                    ? 'bg-[var(--accent-soft)]/70 border-[var(--accent)]/50'
                    : 'bg-transparent border-transparent hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 w-5 shrink-0">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span
                      className={`font-medium truncate ${
                        r.isUnassigned
                          ? 'italic text-slate-500 dark:text-slate-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {r.salesmanName}
                    </span>
                    {r.salesmanCode && !r.isUnassigned && (
                      <span className="hidden sm:inline font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                        · {r.salesmanCode}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {formatChartMetric(r)}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
                      ({fmtPct(r.revenueSharePct)} {tr('share', 'share', '構成比')})
                    </span>
                  </div>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                    style={{ width: `${pctWidth}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Salesman Drill-Down Panel */}
      {selectedSalesman && (
        <div className="bg-[var(--surface)] dark:bg-slate-900/85 border border-[var(--accent)]/45 rounded-xl p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <p className="text-xs text-[var(--accent-text)] dark:text-[var(--accent)] font-medium">
                {tr('Detail Performa Salesman', 'Salesperson Drill-Down', '営業担当別詳細')}
              </p>
              <h4 className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {selectedSalesman.salesmanName}
                {selectedSalesman.salesmanCode && !selectedSalesman.isUnassigned && (
                  <span className="ml-2 font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                    {selectedSalesman.salesmanCode}
                  </span>
                )}
              </h4>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400 mt-1">
                <span>
                  {tr('Customer', 'Customers', '顧客')}:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatNumber(selectedSalesman.customerCount)}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {tr('Faktur', 'Invoices', '請求')}:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatNumber(selectedSalesman.invoiceCount)}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  AOV:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {fmtIdr(selectedSalesman.avgInvoiceValue)}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Collection:{' '}
                  <strong
                    className={`font-mono tabular-nums ${collectionTone(
                      selectedSalesman.collectionRatePct
                    )}`}
                  >
                    {fmtPct(selectedSalesman.collectionRatePct)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!selectedSalesman.isUnassigned && (
                <button
                  type="button"
                  onClick={() => onFilterSalesmanInvoices(selectedSalesman.salesmanName)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>
                    {tr('Lihat Faktur Salesman Ini', 'View Invoices', 'この担当の請求書を見る')}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onAskAiQuestion(
                    tr(
                      `Analisa performa KPI salesman ${selectedSalesman.salesmanName}: omzet, tren bulanan, collection rate, dan tindak lanjut piutang overdue-nya.`,
                      `Analyze KPI performance for salesperson ${selectedSalesman.salesmanName}: revenue, monthly trend, collection rate, and overdue receivable follow-up.`,
                      `営業担当 ${selectedSalesman.salesmanName} のKPI（売上、月次推移、回収率、期限超過売掛金の対応）を分析してください。`
                    )
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] dark:text-[var(--accent)] bg-[var(--accent-soft)] border border-[var(--accent)]/40 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                <span>{tr('Analisa di Tanya AI', 'Analyze with Ask AI', 'AIで分析')}</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedSalesmanKey(null)}
                aria-label={tr('Tutup detail', 'Close detail', '詳細を閉じる')}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-lg hover:bg-[var(--surface-2)] dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Monthly breakdown for selected salesman */}
          <div className="border-t border-[var(--border)] dark:border-slate-800 pt-3">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              {tr('Tren Bulanan Salesman', 'Monthly Trend', '月次推移')}
            </p>
            {selectedMonthly.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {tr(
                  'Tidak ada transaksi faktur periode berjalan untuk salesman ini (hanya memiliki saldo piutang carry-over).',
                  'No current-period invoices for this salesperson (carry-over AR balance only).',
                  '当期間の請求データはありません（繰越売掛残高のみ）。'
                )}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-1.5 pr-3 font-semibold">{tr('Bulan', 'Month', '月')}</th>
                      <th className="py-1.5 px-3 font-semibold text-right">
                        {tr('Faktur', 'Invoices', '件数')}
                      </th>
                      <th className="py-1.5 px-3 font-semibold text-right">
                        {tr('Omzet', 'Revenue', '売上')}
                      </th>
                      <th className="py-1.5 px-3 font-semibold text-right">
                        {tr('Terbayar', 'Paid', '入金済')}
                      </th>
                      <th className="py-1.5 pl-3 font-semibold text-right">
                        {tr('Collection %', 'Collection %', '回収率')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {selectedMonthly.map((m) => {
                      const mPct = m.revenue > 0 ? (m.paid / m.revenue) * 100 : 0;
                      return (
                        <tr key={`${m.month}-${m.salesmanId}`}>
                          <td className="py-1.5 pr-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                            {m.month}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatNumber(m.invoiceCount)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {fmtIdr(m.revenue)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {fmtIdr(m.paid)}
                          </td>
                          <td
                            className={`py-1.5 pl-3 text-right font-mono tabular-nums font-medium whitespace-nowrap ${collectionTone(
                              mPct
                            )}`}
                          >
                            {fmtPct(mPct)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Full Reconciled Salesman KPI Table */}
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {tr(
                'Tabel KPI Lengkap Per Salesman',
                'Complete Salesperson KPI Table',
                '営業担当別KPI一覧表'
              )}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {revenueReconciled
                ? tr(
                    'Total omzet & piutang terekonsiliasi 100% dengan ringkasan Penjualan perusahaan.',
                    'Total revenue & AR reconciled 100% with company-wide Sales KPI.',
                    '売上合計・売掛金は全社販売サマリーと100%照合済みです。'
                  )
                : tr(
                    'Periode omzet mengikuti filter tanggal; Piutang & Overdue dihitung kumulatif termasuk carry-over.',
                    'Revenue follows period filter; AR & Overdue are cumulative including carry-over.',
                    '売上は期間フィルター準拠、売掛・期限超過は繰越を含む累計です。'
                  )}
            </p>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {period.dateFrom || '-'} → {period.dateTo || tr('Hari ini', 'Today', '本日')} ·{' '}
            {new Date(fetchedAt).toLocaleTimeString(localeTag)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--surface-2)] dark:bg-slate-900/90 border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="px-3.5 py-2.5 font-semibold w-10">#</th>
                <th className="px-3.5 py-2.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('salesmanName')}
                    className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    {tr('Salesman', 'Salesperson', '営業担当')}
                    <SortIndicator column="salesmanName" />
                  </button>
                </th>
                <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('customerCount')}
                    className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    {tr('Cust', 'Cust', '顧客')}
                    <SortIndicator column="customerCount" />
                  </button>
                </th>
                <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('invoiceCount')}
                    className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    {tr('Faktur', 'Inv', '件数')}
                    <SortIndicator column="invoiceCount" />
                  </button>
                </th>
                <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('avgInvoiceValue')}
                    className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    AOV
                    <SortIndicator column="avgInvoiceValue" />
                  </button>
                </th>
                <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('totalRevenue')}
                    className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    {tr('Omzet & Share', 'Revenue & Share', '売上・構成比')}
                    <SortIndicator column="totalRevenue" />
                  </button>
                </th>
                <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('collectionRatePct')}
                    className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    {tr('Terbayar / Collection', 'Paid / Collection', '入金・回収率')}
                    <SortIndicator column="collectionRatePct" />
                  </button>
                </th>
                <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('totalReceivable')}
                    className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    {tr('Piutang (AR)', 'Receivable (AR)', '売掛残高')}
                    <SortIndicator column="totalReceivable" />
                  </button>
                </th>
                <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('overdueAmount')}
                    className="inline-flex items-center hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    {tr('Overdue', 'Overdue', '期限超過')}
                    <SortIndicator column="overdueAmount" />
                  </button>
                </th>
                {hasSoData && (
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">SO</th>
                )}
                {hasReturnData && (
                  <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">
                    {tr('Retur', 'Return', '返品')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {sortedRows.map((r, idx) => {
                const isSelected = selectedSalesmanKey === rowKey(r);
                return (
                  <tr
                    key={rowKey(r)}
                    onClick={() =>
                      setSelectedSalesmanKey((prev) => (prev === rowKey(r) ? null : rowKey(r)))
                    }
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent-soft)]/60'
                        : 'hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div
                        className={`font-medium ${
                          r.isUnassigned
                            ? 'italic text-slate-500 dark:text-slate-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {r.salesmanName}
                      </div>
                      {r.salesmanCode && !r.isUnassigned && (
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {r.salesmanCode}
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumber(r.customerCount)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumber(r.invoiceCount)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {fmtCompactIdr(r.avgInvoiceValue)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {fmtIdr(r.totalRevenue)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {fmtPct(r.revenueSharePct)}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200">{fmtIdr(r.totalPaid)}</div>
                      <div className={`text-[11px] font-semibold ${collectionTone(r.collectionRatePct)}`}>
                        {fmtPct(r.collectionRatePct)} · {collectionStateLabel(r.collectionRatePct)}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <div
                        className={
                          r.totalReceivable > 0
                            ? 'font-medium text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }
                      >
                        {fmtIdr(r.totalReceivable)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatNumber(r.unpaidInvoiceCount)} {tr('faktur', 'inv', '件')}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <div
                        className={
                          r.overdueAmount > 0
                            ? 'font-semibold text-rose-700 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {r.overdueAmount > 0 ? fmtIdr(r.overdueAmount) : '-'}
                      </div>
                      {r.overdueInvoiceCount > 0 && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400">
                          {formatNumber(r.overdueInvoiceCount)} {tr('jatuh tempo', 'overdue', '件超過')}
                        </div>
                      )}
                    </td>
                    {hasSoData && (
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <div>{formatNumber(r.soCount || 0)} SO</div>
                        {(r.soTotalValue || 0) > 0 && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {fmtCompactIdr(r.soTotalValue || 0)}
                          </div>
                        )}
                      </td>
                    )}
                    {hasReturnData && (
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <div>{formatNumber(r.returnCount || 0)}</div>
                        {(r.returnTotalValue || 0) > 0 && (
                          <div className="text-[11px] text-rose-600 dark:text-rose-400">
                            {fmtCompactIdr(r.returnTotalValue || 0)}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-[var(--surface-2)] dark:bg-slate-900/95 border-t-2 border-[var(--border)] dark:border-slate-700 font-semibold text-slate-900 dark:text-slate-100">
                <td className="px-3.5 py-3" />
                <td className="px-3.5 py-3">
                  {tr('TOTAL KESELURUHAN', 'GRAND TOTAL', '総合計')} ({formatNumber(rows.length)})
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  —
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums">
                  {formatNumber(summary.totalInvoices)}
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                  {fmtCompactIdr(summary.avgInvoiceValue)}
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                  <div>{fmtIdr(summary.totalRevenue)}</div>
                  <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    100.0%
                  </div>
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                  <div>{fmtIdr(summary.totalPaid)}</div>
                  <div className={`text-[11px] ${collectionTone(summary.collectionRatePct)}`}>
                    {fmtPct(summary.collectionRatePct)}
                  </div>
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                  <div>{fmtIdr(summary.totalReceivable)}</div>
                  <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    {formatNumber(summary.totalUnpaidCount)} {tr('faktur', 'inv', '件')}
                  </div>
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums whitespace-nowrap text-rose-700 dark:text-rose-400">
                  <div>{summary.totalOverdueAmount > 0 ? fmtIdr(summary.totalOverdueAmount) : '-'}</div>
                  {summary.totalOverdueCount > 0 && (
                    <div className="text-[11px] font-normal">
                      {formatNumber(summary.totalOverdueCount)} {tr('jatuh tempo', 'overdue', '件超過')}
                    </div>
                  )}
                </td>
                {hasSoData && (
                  <td className="px-3.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    <div>{formatNumber(summary.totalSoCount)} SO</div>
                    <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                      {fmtCompactIdr(summary.totalSoValue)}
                    </div>
                  </td>
                )}
                {hasReturnData && (
                  <td className="px-3.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    <div>{formatNumber(summary.totalReturnCount)}</div>
                    <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                      {fmtCompactIdr(summary.totalReturnValue)}
                    </div>
                  </td>
                )}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
