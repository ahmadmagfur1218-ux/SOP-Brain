import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Info,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
} from 'lucide-react';
import { fetchApiJson, isAccessDeniedError } from '../lib/apiClient';
import { getFreshIdToken } from '../lib/firebase';
import { AccessDeniedView } from './AccessDeniedView';
import { ErpPeriodFilterBar } from './ErpPeriodFilterBar';
import { TablePaginationBar, useTablePagination } from './TablePaginationBar';
import { useI18n } from '../lib/i18n';

export interface ErpFinanceCoverage {
  minDateAll: string;
  maxDateAll: string;
  totalRowsAll: number;
  minDateActive: string;
  maxDateActive: string;
  totalRowsActive: number;
  anomalyCount: number;
}

export interface ErpFinanceKpi {
  revenue: number;
  cogsMaterial?: number;
  cogsOpeningBalance?: number;
  cogsClosingBalance?: number;
  cogsLabour?: number;
  cogsOther?: number;
  cogs: number;
  hasOpeningClosingInput?: boolean;
  grossProfit: number;
  grossMarginPct: number;
  opex: number;
  operatingProfit: number;
  otherIncome: number;
  otherExpense: number;
  profitBeforeTax?: number;
  oci?: number;
  incomeTax?: number;
  taxAndExtraordinary?: number;
  otherAdj: number;
  taxExpense: number;
  netIncome: number;
  netMarginPct: number;
  totalArJournal: number;
  totalArCarryOver: number;
  totalArPeriod: number;
  totalApJournal: number;
  totalApCarryOver: number;
  totalApPeriod: number;
  arUnpaidInvoiceTotal: number;
  arUnpaidInvoiceCount: number;
  arOverdueTotal: number;
  arOverdueCount: number;
  cashAndBankMovement: number;
  inventoryMovement: number;
}

export interface ErpFinanceMonthlyPnlRow {
  month: string;
  revenue: number;
  cogsMaterial?: number;
  cogsOpeningBalance?: number;
  cogsClosingBalance?: number;
  cogsLabour?: number;
  cogsOther?: number;
  cogs: number;
  grossProfit: number;
  opex: number;
  otherIncome?: number;
  otherExpense?: number;
  operatingProfit?: number;
  profitBeforeTax?: number;
  oci?: number;
  incomeTax?: number;
  interestExpense?: number;
  depreciationAmortization?: number;
  taxExpenseInOpex?: number;
  netIncome: number;
  hasOpeningClosingInput?: boolean;
}

export interface ErpFinancePnlAccountRow {
  accountNo: string;
  accountName: string;
  ctipe: number;
  cdc: string;
  section: string;
  debit: number;
  credit: number;
  amount: number;
  hasAnomaly: boolean;
}

export interface ErpFinanceBsAccountRow {
  accountNo: string;
  accountName: string;
  ctipe: number;
  cdc: string;
  section: string;
  isAr: boolean;
  isAp: boolean;
  isArAp: boolean;
  carryOverBalance: number;
  periodBalance: number;
  balance: number;
  hasAnomaly: boolean;
}

export interface ErpFinanceContactBalanceRow {
  contactId: number;
  contactCode: string;
  contactName: string;
  carryOverBalance: number;
  periodBalance: number;
  totalBalance: number;
}

export interface ErpFinanceAgingBucket {
  count: number;
  amount: number;
}

export interface ErpFinanceArAging {
  current: ErpFinanceAgingBucket;
  days1to30: ErpFinanceAgingBucket;
  days31to60: ErpFinanceAgingBucket;
  days61to90: ErpFinanceAgingBucket;
  over90: ErpFinanceAgingBucket;
  totalCount: number;
  totalAmount: number;
  carryOverCount: number;
  carryOverAmount: number;
}

export interface ErpFinanceMonthlyBsRow {
  month: string;
  arStart: number;
  arEnd: number;
  inventoryStart: number;
  inventoryEnd: number;
  apStart: number;
  apEnd: number;
  currentAssetsStart: number;
  currentAssetsEnd: number;
  fixedAssetsStart: number;
  fixedAssetsEnd: number;
  accumDepStart: number;
  accumDepEnd: number;
  totalAssetsStart: number;
  totalAssetsEnd: number;
  currentLiabilitiesStart: number;
  currentLiabilitiesEnd: number;
  longTermLiabilitiesStart: number;
  longTermLiabilitiesEnd: number;
  totalLiabilitiesStart: number;
  totalLiabilitiesEnd: number;
  equityStart: number;
  equityEnd: number;
  capitalEmployedStart: number;
  capitalEmployedEnd: number;
}

export interface ErpFinanceQueryResult {
  cutoffDate: string;
  period: {
    dateFrom: string;
    dateTo: string;
  };
  coverage: ErpFinanceCoverage;
  kpi: ErpFinanceKpi;
  monthlyPnl: ErpFinanceMonthlyPnlRow[];
  monthlyBalanceSheet?: ErpFinanceMonthlyBsRow[];
  pnlAccounts: ErpFinancePnlAccountRow[];
  balanceSheetAccounts: ErpFinanceBsAccountRow[];
  arAccounts: ErpFinanceBsAccountRow[];
  apAccounts: ErpFinanceBsAccountRow[];
  topArContacts: ErpFinanceContactBalanceRow[];
  topApContacts: ErpFinanceContactBalanceRow[];
  arAging: ErpFinanceArAging;
  fetchedAt: string;
}

type FinanceSubTab = 'pnl' | 'arap' | 'coa';
type FinancePreset = 'since_mar' | 'full_2026' | 'mar_2026' | 'apr_2026' | 'this_month' | 'last_month' | 'custom';

interface ErpFinancePanelProps {
  idToken: string;
  onAskAiQuestion: (question: string) => void;
  // [ACCESS-CONTROL] Opsional — hanya diteruskan untuk Administrator
  onDownloadBridge?: () => void;
}

const ACTIVE_CUTOFF_DATE = '2026-03-01';

function fmtIdr(val: number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 'Rp 0';
  const abs = Math.abs(Math.round(num)).toLocaleString('id-ID');
  return num < 0 ? `(Rp ${abs})` : `Rp ${abs}`;
}

function fmtIdrExact(val: number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 'Rp 0,00';
  const abs = Math.abs(num).toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `(Rp ${abs})` : `Rp ${abs}`;
}

function getFinancePresetDates(preset: Exclude<FinancePreset, 'custom'>): {
  dateFrom: string;
  dateTo: string;
} {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  if (preset === 'since_mar') {
    return { dateFrom: ACTIVE_CUTOFF_DATE, dateTo: '' };
  }
  if (preset === 'full_2026') {
    return { dateFrom: ACTIVE_CUTOFF_DATE, dateTo: '2026-12-31' };
  }
  if (preset === 'mar_2026') {
    return { dateFrom: '2026-03-01', dateTo: '2026-03-31' };
  }
  if (preset === 'apr_2026') {
    return { dateFrom: '2026-04-01', dateTo: '2026-04-30' };
  }
  if (preset === 'this_month') {
    const start = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
    return { dateFrom: start >= ACTIVE_CUTOFF_DATE ? start : ACTIVE_CUTOFF_DATE, dateTo: ymd(now) };
  }
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0);
  const ps = ymd(prevStart);
  const pe = ymd(prevEnd);
  return {
    dateFrom: ps >= ACTIVE_CUTOFF_DATE ? ps : ACTIVE_CUTOFF_DATE,
    dateTo: pe >= ACTIVE_CUTOFF_DATE ? pe : '',
  };
}

export function ErpFinancePanel({
  idToken,
  onAskAiQuestion,
  onDownloadBridge,
}: ErpFinancePanelProps) {
  const { t, tr, localeTag, formatNumber } = useI18n();
  const [data, setData] = useState<ErpFinanceQueryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<FinanceSubTab>('pnl');
  const [preset, setPreset] = useState<FinancePreset>('since_mar');
  const [dateFrom, setDateFrom] = useState(ACTIVE_CUTOFF_DATE);
  const [dateTo, setDateTo] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  const pnlAccountsPaging = useTablePagination(data?.pnlAccounts || [], {
    defaultPageSize: 25,
    storageKey: 'erp_finance_pnl_accounts',
  });
  const arContactsPaging = useTablePagination(data?.topArContacts || [], {
    defaultPageSize: 15,
    storageKey: 'erp_finance_ar_contacts',
  });
  const apContactsPaging = useTablePagination(data?.topApContacts || [], {
    defaultPageSize: 15,
    storageKey: 'erp_finance_ap_contacts',
  });
  const coaPaging = useTablePagination(data?.balanceSheetAccounts || [], {
    defaultPageSize: 25,
    storageKey: 'erp_finance_coa',
  });

  const fetchFinance = useCallback(
    async (opts?: { q?: string; dateFrom?: string; dateTo?: string; refresh?: boolean }) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const token = await getFreshIdToken(idToken);
        const params = new URLSearchParams();
        if (opts?.q) params.set('q', opts.q);
        params.set('dateFrom', opts?.dateFrom || ACTIVE_CUTOFF_DATE);
        if (opts?.dateTo) params.set('dateTo', opts.dateTo);
        if (opts?.refresh) params.set('refresh', '1');

        const json = await fetchApiJson<ErpFinanceQueryResult>(
          `/api/erp/finance?${params.toString()}`,
          {
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}` },
          },
          tr(
            'Gagal memuat data Keuangan ERP.',
            'Failed to load ERP Finance data.',
            'ERP財務データの読み込みに失敗しました。'
          )
        );
        setData(json);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : tr(
                'Gagal memuat data Keuangan ERP.',
                'Failed to load ERP Finance data.',
                'ERP財務データの読み込みに失敗しました。'
              )
        );
      } finally {
        setLoading(false);
      }
    },
    [idToken, tr]
  );

  useEffect(() => {
    void fetchFinance({ dateFrom: ACTIVE_CUTOFF_DATE });
  }, [fetchFinance]);

  const applyPreset = (p: Exclude<FinancePreset, 'custom'>) => {
    setPreset(p);
    const range = getFinancePresetDates(p);
    setDateFrom(range.dateFrom);
    setDateTo(range.dateTo);
    void fetchFinance({ q: appliedSearch, dateFrom: range.dateFrom, dateTo: range.dateTo });
  };

  const handleFilterSubmit = () => {
    const cleaned = searchInput.trim();
    const safeFrom = dateFrom && dateFrom >= ACTIVE_CUTOFF_DATE ? dateFrom : ACTIVE_CUTOFF_DATE;
    setDateFrom(safeFrom);
    setAppliedSearch(cleaned);
    void fetchFinance({ q: cleaned, dateFrom: safeFrom, dateTo });
  };

  const handleClearSearch = () => {
    const safeFrom = dateFrom && dateFrom >= ACTIVE_CUTOFF_DATE ? dateFrom : ACTIVE_CUTOFF_DATE;
    setSearchInput('');
    setAppliedSearch('');
    void fetchFinance({ q: '', dateFrom: safeFrom, dateTo });
  };

  const handleSearchChange = (nextValue: string) => {
    setSearchInput(nextValue);
    if (nextValue.trim() === '' && appliedSearch !== '') {
      const safeFrom = dateFrom && dateFrom >= ACTIVE_CUTOFF_DATE ? dateFrom : ACTIVE_CUTOFF_DATE;
      setAppliedSearch('');
      void fetchFinance({ q: '', dateFrom: safeFrom, dateTo });
    }
  };

  const handleFilterReset = () => {
    setPreset('since_mar');
    setDateFrom(ACTIVE_CUTOFF_DATE);
    setDateTo('');
    setSearchInput('');
    setAppliedSearch('');
    void fetchFinance({ q: '', dateFrom: ACTIVE_CUTOFF_DATE, dateTo: '' });
  };

  if (loading && !data) {
    return (
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-10 flex items-center justify-center gap-2.5 text-sm text-slate-600 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-text)] dark:text-[var(--accent)]" />
        <span>{t('erpPanels.finance.loading')}</span>
      </div>
    );
  }

  if (errorMsg && !data) {
    if (isAccessDeniedError(errorMsg)) {
      return <AccessDeniedView compact menuLabel={t('menu.erpFinance')} />;
    }
    const needsUpgrade = /404|Endpoint tidak ditemukan|\/finance/i.test(errorMsg);
    return (
      <div className="bg-[var(--danger-soft)] dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/70 rounded-xl p-5 space-y-3 text-xs text-rose-900 dark:text-rose-200">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">
              {tr(
                'Data Keuangan ERP belum dapat dimuat',
                'ERP Finance data could not be loaded',
                'ERP財務データを読み込めませんでした'
              )}
            </p>
            <p className="leading-relaxed">{errorMsg}</p>
            {needsUpgrade && (
              <p className="leading-relaxed text-rose-800 dark:text-rose-300">
                {tr(
                  'Bridge lokal di server Anda masih versi lama. Unduh erp-mysql-bridge.mjs versi terbaru di bawah ini agar modul Keuangan aktif.',
                  'Your local ERP bridge is running an older version. Download the latest erp-mysql-bridge.mjs below to enable the Finance module.',
                  'ローカルERPブリッジのバージョンが古いため、最新の erp-mysql-bridge.mjs をダウンロードして財務モジュールを有効にしてください。'
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onDownloadBridge && (
            <button
              type="button"
              onClick={onDownloadBridge}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('erp.downloadBridge')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchFinance({ q: appliedSearch, dateFrom, dateTo, refresh: true })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-200 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{tr('Coba Lagi', 'Try Again', '再試行')}</span>
          </button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-4">
      {errorMsg && (
        <div className="bg-[var(--danger-soft)] dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-lg px-4 py-2.5 text-xs text-rose-900 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Active Cut-Off Policy & Journal Coverage Notice */}
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl px-4 py-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-[var(--accent-text)] dark:text-[var(--accent)] shrink-0" />
            <span>
              <strong>{tr('Aturan Cut-Off Aktif:', 'Active Cut-Off Rule:', '適用カットオフルール:')}</strong>{' '}
              {tr(
                'Transaksi operasional & Laba Rugi dihitung mulai 1 Maret 2026 (di bawah Maret 2026 diabaikan), kecuali Hutang (2101*) & Piutang (1102*) yang tetap membawa saldo terbuka sebelumnya.',
                'Operational & P&L transactions are calculated from March 1, 2026 onward (prior periods excluded), except Payables (2101*) & Receivables (1102*) which carry forward open balances.',
                '営業取引および損益は2026年3月1日以降を集計（それ以前は除外）しますが、買掛金（2101*）・売掛金（1102*）は未決済残高を繰り越します。'
              )}
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
            Live: {new Date(data.fetchedAt).toLocaleTimeString(localeTag)}
          </span>
        </div>
        <div className="pl-6 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            {tr('Rentang jurnal tercatat:', 'Recorded journal range:', '記録済仕訳期間:')}{' '}
            <strong className="font-mono text-slate-700 dark:text-slate-300">
              {data.coverage.minDateAll || '-'} – {data.coverage.maxDateAll || '-'}
            </strong>{' '}
            ({formatNumber(data.coverage.totalRowsAll)} {t('common.rows')})
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {tr('Jurnal ≥ Mar 2026:', 'Journals ≥ Mar 2026:', '2026年3月以降の仕訳:')}{' '}
            <strong
              className={`font-mono ${
                data.coverage.totalRowsActive > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {formatNumber(data.coverage.totalRowsActive)} {t('common.rows')}
            </strong>
          </span>
          {data.coverage.anomalyCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 dark:text-amber-400">
                {formatNumber(data.coverage.anomalyCount)}{' '}
                {tr(
                  'akun anomali overflow (>10¹⁴) otomatis dikecualikan dari KPI',
                  'overflow anomaly accounts (>10¹⁴) automatically excluded from KPIs',
                  '件の異常値勘定（>10¹⁴）をKPI集計から自動除外'
                )}
              </span>
            </>
          )}
        </div>
      </div>

      {data.coverage.totalRowsActive === 0 && (
        <div className="bg-[var(--warning-soft)] dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 rounded-xl px-4 py-3 text-xs text-amber-950 dark:text-amber-100 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <p className="leading-relaxed">
            {tr(
              `Data ERP yang terhubung saat ini memiliki jurnal terakhir tanggal ${data.coverage.maxDateAll || '-'} (belum ada transaksi jurnal ≥ 2026-03-01). Oleh karena itu Laba Rugi mulai Maret 2026 masih bernilai Rp 0, sedangkan saldo Hutang & Piutang di bawah tetap tampil penuh dari carry-over.`,
              `The connected ERP currently has its latest journal entry on ${data.coverage.maxDateAll || '-'} (no journal entries ≥ 2026-03-01 yet). Therefore P&L from March 2026 is currently Rp 0, while Receivables & Payables below still show full carry-over balances.`,
              `接続中のERPの最新仕訳日は ${data.coverage.maxDateAll || '-'} です（2026-03-01以降の仕訳はまだありません）。そのため2026年3月以降の損益はRp 0ですが、売掛金・買掛金は繰越残高を全額表示しています。`
            )}
          </p>
        </div>
      )}

      {/* 4-Column Finance KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr(
              'Pendapatan Usaha (≥ Mar 2026)',
              'Operating Revenue (≥ Mar 2026)',
              '営業収益（2026年3月以降）'
            )}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-100">
            {fmtIdr(data.kpi.revenue)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {tr('Laba Kotor', 'Gross Profit', '売上総利益')}: {fmtIdr(data.kpi.grossProfit)} ·{' '}
            {tr('Margin', 'Margin', '利益率')} {data.kpi.grossMarginPct}%
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr(
              'Laba / (Rugi) Bersih (≥ Mar 2026)',
              'Net Profit / (Loss) (≥ Mar 2026)',
              '当期純利益 / (損失)（2026年3月以降）'
            )}
          </p>
          <p
            className={`mt-1 font-mono tabular-nums text-xl font-bold ${
              data.kpi.netIncome < 0
                ? 'text-rose-700 dark:text-rose-400'
                : data.kpi.netIncome > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {fmtIdr(data.kpi.netIncome)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            OPEX: {fmtIdr(data.kpi.opex)} · Net {data.kpi.netMarginPct}%
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr(
              'Total Piutang / AR (Kumulatif)',
              'Total Receivables / AR (Cumulative)',
              '売掛金合計 / AR（累計）'
            )}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-[var(--accent-text)] dark:text-[var(--accent)]">
            {fmtIdr(data.kpi.totalArJournal)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {tr('Carry-over < Mar', 'Carry-over < Mar', '繰越 (<3月)')}:{' '}
            {fmtIdr(data.kpi.totalArCarryOver)} · {tr('Faktur JT', 'Overdue Inv', '期限超過')}:{' '}
            {formatNumber(data.kpi.arOverdueCount)}
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr(
              'Total Hutang / AP (Kumulatif)',
              'Total Payables / AP (Cumulative)',
              '買掛金合計 / AP（累計）'
            )}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-amber-700 dark:text-amber-400">
            {fmtIdr(data.kpi.totalApJournal)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {tr('Carry-over < Mar', 'Carry-over < Mar', '繰越 (<3月)')}:{' '}
            {fmtIdr(data.kpi.totalApCarryOver)} · {tr('Mutasi ≥ Mar', 'Activity ≥ Mar', '3月以降')}:{' '}
            {fmtIdr(data.kpi.totalApPeriod)}
          </p>
        </div>
      </div>

      {/* Quick Ask AI Prompts for Finance */}
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
          <MessageSquareText className="w-4 h-4 text-[var(--accent-text)] dark:text-[var(--accent)] shrink-0" />
          <span>
            {tr(
              'Analisa langsung Keuangan & Hutang Piutang lewat Tanya AI:',
              'Analyze live Finance, Payables & Receivables with Ask AI:',
              'AIアシスタントで財務・売掛金・買掛金データを分析:'
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[
            tr(
              'Ringkas Laba Rugi sejak Maret 2026 dari ERP',
              'Summarize Profit & Loss from March 2026 onward in ERP',
              '2026年3月以降のERP損益計算書を要約してください'
            ),
            tr(
              'Cek total Hutang dan Piutang aktif termasuk carry-over sebelum Maret 2026',
              'Check total active Payables & Receivables including pre-March 2026 carry-over',
              '2026年3月以前の繰越を含む有効な買掛金・売掛金合計を確認してください'
            ),
            tr(
              'Bagaimana aging piutang yang sudah jatuh tempo saat ini?',
              'What is the current overdue receivables aging breakdown?',
              '現在の期限超過売掛金のエイジング内訳を教えてください'
            ),
            tr(
              'Siapa top 10 supplier dengan saldo hutang terbesar?',
              'Who are the top 10 suppliers with the largest payable balances?',
              '買掛金残高が大きい上位10社の仕入先を教えてください'
            ),
          ].map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onAskAiQuestion(prompt)}
              className="px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] dark:text-[var(--accent)] bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] hover:bg-[var(--accent-soft)] dark:hover:bg-[var(--accent-soft)] border border-[var(--accent)]/40 dark:border-[var(--accent)]/40 rounded-lg transition-colors cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>

      {/* Period & Search Filter Bar */}
      <ErpPeriodFilterBar
        dateFrom={dateFrom}
        dateTo={dateTo}
        minDate={ACTIVE_CUTOFF_DATE}
        searchValue={searchInput}
        appliedSearchValue={appliedSearch}
        searchPlaceholder={tr(
          'Cari nomor atau nama akun COA (misal: 110201, 210101, BANK, SALARY)...',
          'Search COA account code or name (e.g. 110201, 210101, BANK, SALARY)...',
          '勘定科目コードまたは科目名を検索（例: 110201, 210101, BANK）...'
        )}
        loading={loading}
        onPeriodChange={(nextFrom, nextTo) => {
          setPreset('custom');
          setDateFrom(nextFrom);
          setDateTo(nextTo);
        }}
        onSearchChange={handleSearchChange}
        onClearSearch={handleClearSearch}
        onSubmit={handleFilterSubmit}
        onReset={handleFilterReset}
        onRefresh={() => {
          const currentQ = searchInput.trim();
          setAppliedSearch(currentQ);
          void fetchFinance({ q: currentQ, dateFrom, dateTo, refresh: true });
        }}
      />

      {/* Finance Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] dark:border-slate-800 pb-2">
        {(
          [
            {
              id: 'pnl',
              label: `${tr('Laba Rugi ≥ Mar 2026', 'Profit & Loss ≥ Mar 2026', '損益計算書（2026年3月以降）')} (${formatNumber(data.pnlAccounts.length)})`,
            },
            {
              id: 'arap',
              label: `${tr('Hutang & Piutang Kumulatif', 'Cumulative AR & AP', '売掛金・買掛金（累計）')} (${formatNumber(data.arAccounts.length + data.apAccounts.length)})`,
            },
            {
              id: 'coa',
              label: `${tr('Neraca / Mutasi COA', 'Balance Sheet / COA Activity', '貸借対照表 / 勘定科目推移')} (${formatNumber(data.balanceSheetAccounts.length)})`,
            },
          ] as const
        ).map((tabItem) => (
          <button
            key={tabItem.id}
            type="button"
            onClick={() => setSubTab(tabItem.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              subTab === tabItem.id
                ? 'bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] text-[var(--accent-text)] dark:text-[var(--accent)] font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-[var(--surface-2)] dark:hover:bg-slate-900'
            }`}
          >
            {tabItem.label}
          </button>
        ))}
      </div>

      {/* Sub-Tab 1: Laba Rugi (P&L >= March 2026) */}
      {subTab === 'pnl' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Structured P&L Summary — 100% sesuai struktur resmi MyERPPlus */}
            <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {tr('Ikhtisar Laba Rugi', 'Profit & Loss Summary', '損益サマリー')} ({data.period.dateFrom} –{' '}
                  {data.period.dateTo || tr('Sekarang', 'Present', '現在')})
                </h3>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {tr(
                    'Sistem Periodik · Presisi 2 Desimal',
                    'Periodic System · 2-Decimal Precision',
                    '定期棚卸法・小数第2位精度'
                  )}
                </span>
              </div>
              {data.kpi.revenue > 0 && !data.kpi.hasOpeningClosingInput && (
                <div className="px-4 py-2 bg-[var(--warning-soft)] dark:bg-amber-950/30 border-b border-amber-200/70 dark:border-amber-800/50 text-[11px] text-amber-900 dark:text-amber-200">
                  {tr(
                    'Sistem Periodik: Akun Opening/Closing Balance (520101*/520102*) masih Rp 0 pada periode ini, sehingga HPP masih mencerminkan pembelian berjalan.',
                    'Periodic System: Opening/Closing Balance accounts (520101*/520102*) are Rp 0 in this period, so COGS reflects ongoing purchases.',
                    '定期棚卸法：この期間の期首/期末棚卸高（520101*/520102*）がRp 0のため、売上原価は当期仕入額を反映しています。'
                  )}
                </div>
              )}
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {(() => {
                  const cogsMat = data.kpi.cogsMaterial ?? 0;
                  const cogsOpen = data.kpi.cogsOpeningBalance ?? 0;
                  const cogsClose = data.kpi.cogsClosingBalance ?? 0;
                  const cogsLab = data.kpi.cogsLabour ?? 0;
                  const cogsOth = data.kpi.cogsOther ?? 0;
                  const pbt =
                    data.kpi.profitBeforeTax ??
                    data.kpi.operatingProfit + data.kpi.otherIncome - data.kpi.otherExpense;
                  const ociVal = data.kpi.oci ?? data.kpi.taxExpense ?? 0;
                  const incomeTaxVal = data.kpi.incomeTax ?? data.kpi.otherAdj ?? 0;
                  const taxExtra = data.kpi.taxAndExtraordinary ?? incomeTaxVal - ociVal;

                  const rows: Array<{
                    label: string;
                    subNote?: string;
                    value: number;
                    bold?: boolean;
                    indent?: boolean;
                    highlight?: boolean;
                  }> = [
                    { label: 'Total REVENUE (4*)', value: data.kpi.revenue, bold: true },
                    {
                      label: 'COGS — Material & Pembelian (51*–52*)',
                      subNote: `Opening 520101: ${fmtIdrExact(cogsOpen)} · Closing 520102: ${fmtIdrExact(cogsClose)}`,
                      value: cogsMat,
                      indent: true,
                    },
                    { label: 'COGS — Labour Expense (53*)', value: cogsLab, indent: true },
                    { label: 'COGS — Other COGS (55*)', value: cogsOth, indent: true },
                    { label: 'Total COGS (5*)', value: data.kpi.cogs, bold: true },
                    {
                      label: `GROSS PROFIT (Margin ${data.kpi.grossMarginPct}%)`,
                      value: data.kpi.grossProfit,
                      bold: true,
                    },
                    { label: 'Total OPERATING EXPENSE (6*)', value: data.kpi.opex },
                    { label: 'OPERATIONAL PROFIT (EBIT)', value: data.kpi.operatingProfit, bold: true },
                    { label: 'Total OTHER INCOME (7*)', value: data.kpi.otherIncome },
                    { label: 'Total OTHER EXPENSES (8*)', value: data.kpi.otherExpense },
                    { label: 'NET PROFIT / (LOSS) BEFORE TAX', value: pbt, bold: true },
                    { label: 'Total OCI (93*)', value: ociVal, indent: true },
                    { label: 'INCOME TAXES — Corporate & Deferred (91*–92*)', value: incomeTaxVal, indent: true },
                    { label: 'Total TAXATION & EXTRAORDINARY ITEMS', value: taxExtra },
                    {
                      label: `NET PROFIT / (LOSS) AFTER TAX (${data.kpi.netMarginPct}%)`,
                      value: data.kpi.netIncome,
                      bold: true,
                      highlight: true,
                    },
                  ];

                  return rows.map((row) => (
                    <div
                      key={row.label}
                      className={`px-4 py-2 flex items-center justify-between gap-4 ${
                        row.highlight
                          ? 'bg-[var(--surface-2)] dark:bg-slate-800/70 font-semibold'
                          : row.bold
                            ? 'bg-[var(--surface-2)]/50 dark:bg-slate-900/50 font-semibold'
                            : ''
                      }`}
                    >
                      <div className={row.indent ? 'pl-3' : ''}>
                        <span
                          className={
                            row.indent
                              ? 'text-slate-600 dark:text-slate-400'
                              : 'text-slate-800 dark:text-slate-200'
                          }
                        >
                          {row.label}
                        </span>
                        {row.subNote && (
                          <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5">
                            {row.subNote}
                          </p>
                        )}
                      </div>
                      <span
                        className={`font-mono tabular-nums whitespace-nowrap ${
                          row.value < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : row.highlight && row.value > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {fmtIdrExact(row.value)}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            {/* Monthly P&L Trend */}
            <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {tr(
                    'Tren Laba Rugi Bulanan (≥ Maret 2026)',
                    'Monthly Profit & Loss Trend (≥ March 2026)',
                    '月次損益推移（2026年3月以降）'
                  )}
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tr('Urut kronologis', 'Chronological', '時系列順')}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--surface-2)] dark:bg-slate-900/90 border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="px-3 py-2.5 font-semibold">{tr('Bulan', 'Month', '月')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right">{tr('Revenue', 'Revenue', '収益')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right">{tr('Total COGS', 'Total COGS', '売上原価')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right">{tr('Gross Profit', 'Gross Profit', '売上総利益')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right">{tr('After Tax', 'After Tax', '税引後利益')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {data.monthlyPnl.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                          {tr(
                            'Belum ada transaksi jurnal Laba Rugi sejak 1 Maret 2026.',
                            'No Profit & Loss journal transactions recorded since March 1, 2026.',
                            '2026年3月1日以降の損益仕訳データはまだありません。'
                          )}
                        </td>
                      </tr>
                    ) : (
                      data.monthlyPnl.map((m) => (
                        <tr key={m.month} className="hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40">
                          <td className="px-3 py-2 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {m.month}
                            {m.revenue > 0 && m.hasOpeningClosingInput === false && (
                              <span
                                title="Opening/Closing Balance (520101/520102) belum diinput bulan ini"
                                className="ml-1.5 text-[10px] font-sans text-amber-600 dark:text-amber-400"
                              >
                                · Berjalan
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {fmtIdr(m.revenue)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {fmtIdr(m.cogs)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                              m.grossProfit < 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {fmtIdr(m.grossProfit)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              m.netIncome < 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {fmtIdr(m.netIncome)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Detail P&L Accounts */}
          <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {tr(
                  'Rincian Akun Laba Rugi (COA 4*–9* · ≥ Maret 2026)',
                  'Profit & Loss Account Details (COA 4*–9* · ≥ March 2026)',
                  '損益勘定科目内訳（COA 4*–9*・2026年3月以降）'
                )}
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[var(--surface-2)] dark:bg-slate-900/90 border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-2.5 font-semibold">{tr('No. Akun', 'Account No.', '勘定コード')}</th>
                    <th className="px-4 py-2.5 font-semibold">{tr('Nama Akun', 'Account Name', '勘定科目名')}</th>
                    <th className="px-4 py-2.5 font-semibold">{tr('Kelompok', 'Group', '区分')}</th>
                    <th className="px-4 py-2.5 font-semibold text-right">{tr('Debit', 'Debit', '借方')}</th>
                    <th className="px-4 py-2.5 font-semibold text-right">{tr('Kredit', 'Credit', '貸方')}</th>
                    <th className="px-4 py-2.5 font-semibold text-right">{tr('Saldo Bersih', 'Net Balance', '純残高')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {data.pnlAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        {tr(
                          'Belum ada mutasi akun Laba Rugi pada periode ≥ Maret 2026.',
                          'No Profit & Loss account activity in period ≥ March 2026.',
                          '2026年3月以降の損益勘定の動きはまだありません。'
                        )}
                      </td>
                    </tr>
                  ) : (
                    pnlAccountsPaging.paginatedItems.map((acc) => (
                      <tr key={acc.accountNo} className="hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {acc.accountNo}
                        </td>
                        <td className="px-4 py-2 text-slate-800 dark:text-slate-200">
                          {acc.accountName}
                          {acc.hasAnomaly && (
                            <span className="ml-2 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                              · Anomali overflow
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {acc.section}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {fmtIdr(acc.debit)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {fmtIdr(acc.credit)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {fmtIdr(acc.amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <TablePaginationBar {...pnlAccountsPaging.paginationProps} />
          </div>
        </div>
      )}

      {/* Sub-Tab 2: Hutang & Piutang Kumulatif (AR/AP including < March 2026 Carry-Over) */}
      {subTab === 'arap' && (
        <div className="space-y-4">
          {/* AR Aging Strip */}
          <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {t('erpPanels.finance.arAgingTitle')}
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {tr('Total', 'Total', '合計')}: {fmtIdr(data.arAging.totalAmount)} (
                {formatNumber(data.arAging.totalCount)} {tr('faktur', 'invoices', '件')} ·{' '}
                {tr('Carry-over < Mar', 'Carry-over < Mar', '繰越 (<3月)')}:{' '}
                {formatNumber(data.arAging.carryOverCount)} / {fmtIdr(data.arAging.carryOverAmount)})
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
              {[
                {
                  label: tr('Belum Jatuh Tempo', 'Not Yet Due', '期日未到来'),
                  bucket: data.arAging.current,
                  tone: 'text-emerald-700 dark:text-emerald-400',
                },
                {
                  label: tr('Lewat 1–30 Hari', '1–30 Days Overdue', '1〜30日超過'),
                  bucket: data.arAging.days1to30,
                  tone: 'text-amber-700 dark:text-amber-400',
                },
                {
                  label: tr('Lewat 31–60 Hari', '31–60 Days Overdue', '31〜60日超過'),
                  bucket: data.arAging.days31to60,
                  tone: 'text-amber-700 dark:text-amber-400',
                },
                {
                  label: tr('Lewat 61–90 Hari', '61–90 Days Overdue', '61〜90日超過'),
                  bucket: data.arAging.days61to90,
                  tone: 'text-rose-700 dark:text-rose-400',
                },
                {
                  label: tr('Lewat > 90 Hari', '> 90 Days Overdue', '90日超'),
                  bucket: data.arAging.over90,
                  tone: 'text-rose-700 dark:text-rose-400',
                },
              ].map((b) => (
                <div
                  key={b.label}
                  className="p-3 rounded-lg bg-[var(--surface-2)] dark:bg-slate-950/60 border border-[var(--border)]/80 dark:border-slate-800"
                >
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{b.label}</p>
                  <p className={`mt-1 font-mono tabular-nums font-bold ${b.tone}`}>
                    {fmtIdr(b.bucket.amount)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatNumber(b.bucket.count)} {tr('faktur', 'invoices', '件')}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* COA Accounts for AR & AP */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {tr(
                    'Akun COA Piutang (1102* · Kumulatif)',
                    'Receivables COA Accounts (1102* · Cumulative)',
                    '売掛金勘定科目（1102*・累計）'
                  )}
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--surface-2)] dark:bg-slate-900/90 border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="px-3.5 py-2 font-semibold">{tr('Akun', 'Account', '勘定科目')}</th>
                      <th className="px-3.5 py-2 font-semibold text-right">&lt; Mar 2026</th>
                      <th className="px-3.5 py-2 font-semibold text-right">≥ Mar 2026</th>
                      <th className="px-3.5 py-2 font-semibold text-right">
                        {tr('Total Saldo', 'Total Balance', '残高合計')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {data.arAccounts.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                          {tr(
                            'Tidak ada mutasi akun Piutang.',
                            'No Receivable account activity.',
                            '売掛金勘定の動きはありません。'
                          )}
                        </td>
                      </tr>
                    ) : (
                      data.arAccounts.map((a) => (
                        <tr key={a.accountNo} className="hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40">
                          <td className="px-3.5 py-2">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{a.accountName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{a.accountNo}</div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {fmtIdr(a.carryOverBalance)}
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {fmtIdr(a.periodBalance)}
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums font-semibold text-[var(--accent-text)] dark:text-[var(--accent)] whitespace-nowrap">
                            {fmtIdr(a.balance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {tr(
                    'Akun COA Hutang (2101* · Kumulatif)',
                    'Payables COA Accounts (2101* · Cumulative)',
                    '買掛金勘定科目（2101*・累計）'
                  )}
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--surface-2)] dark:bg-slate-900/90 border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="px-3.5 py-2 font-semibold">{tr('Akun', 'Account', '勘定科目')}</th>
                      <th className="px-3.5 py-2 font-semibold text-right">&lt; Mar 2026</th>
                      <th className="px-3.5 py-2 font-semibold text-right">≥ Mar 2026</th>
                      <th className="px-3.5 py-2 font-semibold text-right">
                        {tr('Total Saldo', 'Total Balance', '残高合計')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {data.apAccounts.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                          {tr(
                            'Tidak ada mutasi akun Hutang.',
                            'No Payable account activity.',
                            '買掛金勘定の動きはありません。'
                          )}
                        </td>
                      </tr>
                    ) : (
                      data.apAccounts.map((a) => (
                        <tr key={a.accountNo} className="hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40">
                          <td className="px-3.5 py-2">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{a.accountName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{a.accountNo}</div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {fmtIdr(a.carryOverBalance)}
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {fmtIdr(a.periodBalance)}
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                            {fmtIdr(a.balance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Top Contacts AR & AP */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {t('erpPanels.finance.topReceivables')}
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--surface-2)] dark:bg-slate-900/90 border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="px-3.5 py-2 font-semibold">
                        {tr('Customer / Kontak', 'Customer / Contact', '顧客 / 取引先')}
                      </th>
                      <th className="px-3.5 py-2 font-semibold text-right">&lt; Mar 2026</th>
                      <th className="px-3.5 py-2 font-semibold text-right">
                        {tr('Total Piutang', 'Total Receivables', '売掛金合計')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {data.topArContacts.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-4 py-6 text-center text-slate-500">
                          {tr(
                            'Tidak ada saldo piutang per kontak.',
                            'No receivable balances by contact.',
                            '取引先別の売掛残高はありません。'
                          )}
                        </td>
                      </tr>
                    ) : (
                      arContactsPaging.paginatedItems.map((c) => (
                        <tr key={`${c.contactId}-${c.contactCode}`} className="hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40">
                          <td className="px-3.5 py-2">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{c.contactName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{c.contactCode}</div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {fmtIdr(c.carryOverBalance)}
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {fmtIdr(c.totalBalance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <TablePaginationBar {...arContactsPaging.paginationProps} compact />
            </div>

            <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {t('erpPanels.finance.topPayables')}
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--surface-2)] dark:bg-slate-900/90 border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="px-3.5 py-2 font-semibold">
                        {tr('Supplier / Kontak', 'Supplier / Contact', '仕入先 / 取引先')}
                      </th>
                      <th className="px-3.5 py-2 font-semibold text-right">&lt; Mar 2026</th>
                      <th className="px-3.5 py-2 font-semibold text-right">
                        {tr('Total Hutang', 'Total Payables', '買掛金合計')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {data.topApContacts.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-4 py-6 text-center text-slate-500">
                          {tr(
                            'Tidak ada saldo hutang per kontak.',
                            'No payable balances by contact.',
                            '取引先別の買掛残高はありません。'
                          )}
                        </td>
                      </tr>
                    ) : (
                      apContactsPaging.paginatedItems.map((c) => (
                        <tr key={`${c.contactId}-${c.contactCode}`} className="hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40">
                          <td className="px-3.5 py-2">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{c.contactName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{c.contactCode}</div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {fmtIdr(c.carryOverBalance)}
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                            {fmtIdr(c.totalBalance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <TablePaginationBar {...apContactsPaging.paginationProps} compact />
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab 3: Neraca / Mutasi COA (1* - 3*) */}
      {subTab === 'coa' && (
        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border)] dark:border-slate-800 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {tr(
                  'Akun Neraca & Nilai Persediaan (COA 1*–3*) · AR/AP Kumulatif & Akun Lainnya ≥ Maret 2026',
                  'Balance Sheet & Inventory Valuation Accounts (COA 1*–3*) · Cumulative AR/AP & Others ≥ March 2026',
                  '貸借対照表・在庫評価勘定（COA 1*–3*）・AR/AP累計・その他2026年3月以降'
                )}
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {tr(
                  'Akun non-AR/AP mengabaikan transaksi < 2026-03-01',
                  'Non-AR/AP accounts exclude transactions < 2026-03-01',
                  'AR/AP以外の勘定は2026-03-01以前の取引を除外'
                )}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              <strong className="text-slate-800 dark:text-slate-200">
                {tr(
                  'Nilai Persediaan, HPP & Neraca (termasuk Gudang Intransit):',
                  'Inventory Valuation, COGS & Balance Sheet (including In-Transit):',
                  '在庫評価・売上原価・貸借対照表（輸送中在庫を含む）:'
                )}
              </strong>{' '}
              {tr(
                'Secara akuntansi, nilai barang di Gudang Intransit (sudah di-DO, belum di-SI) tetap termasuk dalam saldo persediaan & Neraca hingga Sales Invoice diinput.',
                'For accounting purposes, goods in In-Transit warehouses (delivered via DO, awaiting Sales Invoice) remain included in Inventory & Balance Sheet balances until invoiced.',
                '会計上、輸送中倉庫の商品（出荷済・請求未発行）は売上請求が計上されるまで在庫残高および貸借対照表に含まれます。'
              )}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[var(--surface-2)] dark:bg-slate-900/90 border-b border-[var(--border)] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-semibold">{tr('No. Akun', 'Account No.', '勘定コード')}</th>
                  <th className="px-4 py-2.5 font-semibold">{tr('Nama Akun', 'Account Name', '勘定科目名')}</th>
                  <th className="px-4 py-2.5 font-semibold">{tr('Kelompok', 'Group', '区分')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">
                    {tr('Carry-Over < Mar', 'Carry-Over < Mar', '繰越 (<3月)')}
                  </th>
                  <th className="px-4 py-2.5 font-semibold text-right">
                    {tr('Mutasi ≥ Mar', 'Activity ≥ Mar', '3月以降推移')}
                  </th>
                  <th className="px-4 py-2.5 font-semibold text-right">
                    {tr('Saldo Aktif', 'Active Balance', '有効残高')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {data.balanceSheetAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      {tr(
                        'Tidak ada baris akun Neraca yang sesuai filter.',
                        'No Balance Sheet accounts match the filter.',
                        '条件に一致する貸借対照表勘定はありません。'
                      )}
                    </td>
                  </tr>
                ) : (
                  coaPaging.paginatedItems.map((acc) => (
                    <tr key={acc.accountNo} className="hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {acc.accountNo}
                      </td>
                      <td className="px-4 py-2 text-slate-800 dark:text-slate-200">
                        {acc.accountName}
                        {acc.isArAp && (
                          <span className="ml-2 text-[11px] font-medium text-[var(--accent-text)] dark:text-[var(--accent)]">
                            · {tr('Kumulatif AR/AP', 'Cumulative AR/AP', '累計 AR/AP')}
                          </span>
                        )}
                        {acc.hasAnomaly && (
                          <span className="ml-2 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                            · {tr('Anomali overflow', 'Overflow anomaly', '異常値')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {acc.section}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {acc.isArAp ? fmtIdr(acc.carryOverBalance) : '-'}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {fmtIdr(acc.periodBalance)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {fmtIdr(acc.balance)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <TablePaginationBar {...coaPaging.paginationProps} />
        </div>
      )}
    </div>
  );
}
