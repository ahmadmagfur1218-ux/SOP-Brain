import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  Car,
  CheckCircle2,
  Database,
  Download,
  Info,
  Layers,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
} from 'lucide-react';
import { fetchApiJson, isAccessDeniedError } from '../lib/apiClient';
import { getFreshIdToken } from '../lib/firebase';
import type { AssetCategory, AssetMaintenanceSchedule } from '../types/sop';
import { AccessDeniedView } from './AccessDeniedView';
import { TablePaginationBar, useTablePagination } from './TablePaginationBar';
import { useI18n } from '../lib/i18n';

export interface ErpAssetItem {
  id: number;
  assetCode: string;
  name: string;
  categoryCode: string;
  categoryName: string;
  mappedCategory: AssetCategory;
  branch: string;
  location: string;
  division: string;
  subDivision: string;
  costCenter: string;
  serialOrPlate: string;
  notes: string;
  purchaseDate: string;
  useDate: string;
  retireDate: string;
  quantity: number;
  unit: string;
  currency: string;
  acquisitionCost: number;
  residualValue: number;
  monthlyDepreciation: number;
  accumulatedDepreciation: number;
  netBookValue: number;
  usefulLifeRaw: number;
  usefulLifeMonths: number;
  usefulLifeYears: number;
  usefulLifeUnit: 'years' | 'months';
  depreciatedMonths: number;
  remainingLifeMonths: number;
  depreciationMethod: string;
  coaAsset: string;
  coaAssetName: string;
  coaAccumDep: string;
  coaDepExpense: string;
  isDisposed: boolean;
  isClosed: boolean;
  isFullyDepreciated: boolean;
  isIntangible: boolean;
  statusCode: number;
  statusLabel: string;
}

export interface ErpAssetCategorySummary {
  categoryCode: string;
  categoryName: string;
  mappedCategory: AssetCategory;
  assetCount: number;
  totalQty: number;
  acquisitionCost: number;
  accumulatedDepreciation: number;
  netBookValue: number;
  monthlyDepreciation: number;
}

export interface ErpAssetKpi {
  totalAssets: number;
  totalQty: number;
  disposedCount: number;
  fullyDepreciatedCount: number;
  expiringWithin12MonthsCount: number;
  vehicleCount: number;
  totalAcquisitionCost: number;
  totalAccumulatedDepreciation: number;
  totalNetBookValue: number;
  totalMonthlyDepreciation: number;
}

export interface ErpAssetsQueryResult {
  sourceTable: string;
  kpi: ErpAssetKpi;
  byCategory: ErpAssetCategorySummary[];
  items: ErpAssetItem[];
  totalMatched: number;
  fetchedAt: string;
}

interface ErpAssetsPanelProps {
  idToken: string;
  schedules?: AssetMaintenanceSchedule[];
  canWrite?: boolean;
  onCreateScheduleForErpAsset?: (asset: ErpAssetItem) => void;
  onAskAiQuestion: (question: string) => void;
  onDownloadBridge?: () => void;
  initialData?: ErpAssetsQueryResult | null;
  onDataLoaded?: (data: ErpAssetsQueryResult | null) => void;
  compactHeader?: boolean;
}

type AssetStatusFilter = 'all' | 'active_dep' | 'expiring_12m' | 'fully_dep' | 'vehicles';

function formatRp(amount: number): string {
  const n = Number(amount) || 0;
  const sign = n < 0 ? '-' : '';
  return `${sign}Rp ${Math.round(Math.abs(n)).toLocaleString('id-ID')}`;
}

function formatDateId(dateStr: string, localeTag = 'id-ID'): string {
  if (!dateStr) return '-';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(localeTag, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatDurationMonths(months: number, units?: { yr: string; mo: string }): string {
  const yr = units?.yr ?? 'thn';
  const mo = units?.mo ?? 'bln';
  const m = Math.max(0, Math.round(Number(months) || 0));
  if (m === 0) return `0 ${mo}`;
  const yrs = Math.floor(m / 12);
  const rem = m % 12;
  if (yrs === 0) return `${rem} ${mo}`;
  if (rem === 0) return `${yrs} ${yr} (${m} ${mo})`;
  return `${yrs} ${yr} ${rem} ${mo}`;
}

function escapeCsv(val: string | number): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadErpAssetsCsv(
  items: ErpAssetItem[],
  schedulesByAssetKey: Map<string, AssetMaintenanceSchedule[]>
): void {
  const headers = [
    'Kode Aset',
    'Nama Aset',
    'Kategori ERP',
    'Kelompok Operasional',
    'No. Seri / Plat',
    'Lokasi',
    'Divisi',
    'Tgl Perolehan',
    'Tgl Pakai',
    'Qty',
    'Satuan',
    'Umur Ekonomis (Bln)',
    'Sudah Disusutkan (Bln)',
    'Sisa Umur Ekonomis (Bln)',
    'Nilai Perolehan (Rp)',
    'Akumulasi Penyusutan (Rp)',
    'Sisa Nilai Buku (Rp)',
    'Beban Penyusutan / Bln (Rp)',
    'Metode Penyusutan',
    'Status Aset',
    'Jadwal Oli / STNK / Maintenance',
  ];

  const lines = [
    headers.join(','),
    ...items.map((a) => {
      const linked =
        schedulesByAssetKey.get(`erp_m7_${a.id}`) ||
        schedulesByAssetKey.get(`code:${a.assetCode.trim().toUpperCase()}`) ||
        [];
      const scheduleSummary =
        linked.length > 0
          ? linked.map((s) => `${s.maintenanceType} (${s.dueDate})`).join('; ')
          : '';
      return [
        a.assetCode,
        a.name,
        a.categoryName,
        a.mappedCategory,
        a.serialOrPlate,
        a.location,
        a.division,
        a.purchaseDate,
        a.useDate,
        a.quantity,
        a.unit,
        a.usefulLifeMonths,
        a.depreciatedMonths,
        a.remainingLifeMonths,
        Math.round(a.acquisitionCost),
        Math.round(a.accumulatedDepreciation),
        Math.round(a.netBookValue),
        Math.round(a.monthlyDepreciation),
        a.depreciationMethod,
        a.isDisposed ? 'Disposed' : a.isFullyDepreciated ? 'Habis Disusutkan' : a.statusLabel,
        scheduleSummary,
      ]
        .map(escapeCsv)
        .join(',');
    }),
  ];

  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `aset-tetap-erp-m7-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function ErpAssetsPanel({
  idToken,
  schedules = [],
  canWrite = false,
  onCreateScheduleForErpAsset,
  onAskAiQuestion,
  onDownloadBridge,
  initialData = null,
  onDataLoaded,
  compactHeader = false,
}: ErpAssetsPanelProps) {
  const { t, tr, localeTag, formatNumber } = useI18n();
  const [data, setData] = useState<ErpAssetsQueryResult | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [warmupNote, setWarmupNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsBridgeUpgrade, setNeedsBridgeUpgrade] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<AssetStatusFilter>('all');
  const [includeDisposed, setIncludeDisposed] = useState(false);
  const [showCategoryBreakdown, setShowCategoryBreakdown] = useState(false);

  const fetchAssets = useCallback(
    async (opts?: { includeDisposed?: boolean; refresh?: boolean }) => {
      setLoading(true);
      setWarmupNote(null);
      setErrorMsg(null);
      setNeedsBridgeUpgrade(false);
      try {
        const token = await getFreshIdToken(idToken);
        const params = new URLSearchParams();
        params.set('limit', '500');
        if (opts?.includeDisposed) params.set('includeDisposed', '1');
        if (opts?.refresh) params.set('refresh', '1');

        const result = await fetchApiJson<ErpAssetsQueryResult>(
          `/api/erp/assets?${params.toString()}`,
          {
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}` },
          },
          'Gagal memuat data aset tetap ERP.',
          {
            onWarmup: (msg) => setWarmupNote(msg),
          }
        );
        setData(result);
        onDataLoaded?.(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat data aset tetap ERP.';
        if (/404|bridge v4|belum mendukung modul aset|endpoint.*tidak ditemukan|m7_asset_v|definer|invoker/i.test(msg)) {
          setNeedsBridgeUpgrade(true);
        }
        setErrorMsg(msg);
      } finally {
        setLoading(false);
        setWarmupNote(null);
      }
    },
    [idToken, onDataLoaded]
  );

  useEffect(() => {
    if (initialData) {
      setData(initialData);
      setLoading(false);
      return;
    }
    void fetchAssets({ includeDisposed: false, refresh: false });
  }, [fetchAssets, initialData]);

  // Index manual maintenance schedules by ERP asset ID (`erp_m7_<aid>`) and by assetCode
  const schedulesByAssetKey = useMemo(() => {
    const map = new Map<string, AssetMaintenanceSchedule[]>();
    for (const s of schedules) {
      if (s.status === 'Dibatalkan') continue;
      const byId = map.get(s.assetId) || [];
      byId.push(s);
      map.set(s.assetId, byId);

      const codeKey = `code:${(s.assetCode || '').trim().toUpperCase()}`;
      if (codeKey !== 'code:') {
        const byCode = map.get(codeKey) || [];
        if (!byCode.some((x) => x.id === s.id)) {
          byCode.push(s);
          map.set(codeKey, byCode);
        }
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.dueAtMs || 0) - (b.dueAtMs || 0));
    }
    return map;
  }, [schedules]);

  const filteredItems = useMemo(() => {
    const items = data?.items || [];
    const q = searchInput.trim().toLowerCase();
    return items.filter((a) => {
      if (categoryFilter) {
        const matchCat =
          a.categoryName === categoryFilter ||
          a.categoryCode === categoryFilter ||
          a.mappedCategory === categoryFilter;
        if (!matchCat) return false;
      }
      if (statusFilter === 'active_dep') {
        if (a.isFullyDepreciated || a.usefulLifeMonths <= 0 || a.netBookValue <= 0) return false;
      } else if (statusFilter === 'expiring_12m') {
        if (a.usefulLifeMonths <= 0 || a.remainingLifeMonths <= 0 || a.remainingLifeMonths > 12) {
          return false;
        }
      } else if (statusFilter === 'fully_dep') {
        if (!a.isFullyDepreciated) return false;
      } else if (statusFilter === 'vehicles') {
        if (a.mappedCategory !== 'Kendaraan') return false;
      }

      if (!q) return true;
      const hay = [
        a.assetCode,
        a.name,
        a.categoryName,
        a.categoryCode,
        a.mappedCategory,
        a.serialOrPlate,
        a.location,
        a.division,
        a.subDivision,
        a.branch,
        a.coaAsset,
        a.coaAssetName,
        a.notes,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data?.items, searchInput, categoryFilter, statusFilter]);

  const filteredTotals = useMemo(() => {
    return filteredItems.reduce(
      (acc, a) => {
        acc.qty += a.quantity;
        acc.cost += a.acquisitionCost;
        acc.accum += a.accumulatedDepreciation;
        acc.nbv += a.netBookValue;
        acc.monthly += a.monthlyDepreciation;
        return acc;
      },
      { qty: 0, cost: 0, accum: 0, nbv: 0, monthly: 0 }
    );
  }, [filteredItems]);

  const assetsPaging = useTablePagination(filteredItems, {
    defaultPageSize: 20,
    storageKey: 'erp_assets_list',
  });

  const handleToggleDisposed = (checked: boolean) => {
    setIncludeDisposed(checked);
    void fetchAssets({ includeDisposed: checked, refresh: true });
  };

  if (loading && !data) {
    return (
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-10 flex flex-col items-center justify-center gap-2 text-center">
        <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-text)] dark:text-[var(--accent)]" />
          <span>
            {warmupNote || t('erpPanels.assets.loading')}
          </span>
        </div>
        {warmupNote && (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {tr(
              'Data akan dimuat otomatis begitu server selesai menyala (biasanya 5–20 detik).',
              'Data will load automatically once the server finishes starting (usually 5–20 seconds).',
              'サーバーの起動完了後、データが自動的に読み込まれます（通常5〜20秒）。'
            )}
          </p>
        )}
      </div>
    );
  }

  if (errorMsg && !data) {
    if (isAccessDeniedError(errorMsg)) {
      return <AccessDeniedView compact menuLabel={t('menu.erpAssets')} />;
    }
    const isServerWarmupError =
      /starting\s+server|proses\s+booting|memulai\s+ulang|mengembalikan\s+html/i.test(errorMsg);
    const showBridgeDownload = Boolean(onDownloadBridge && !isServerWarmupError);

    return (
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1.5 text-xs">
            <p className="font-semibold text-sm text-slate-900 dark:text-slate-100">
              {isServerWarmupError
                ? tr(
                    'Server Aplikasi Sedang Memulai Ulang',
                    'Application Server Is Restarting',
                    'アプリケーションサーバーを再起動中'
                  )
                : needsBridgeUpgrade
                  ? tr(
                      'Bridge Lokal Perlu Diperbarui untuk Modul Aset Tetap',
                      'Local ERP Bridge Needs Update for Fixed Assets Module',
                      '固定資産モジュールのためにローカルブリッジの更新が必要です'
                    )
                  : tr(
                      'Belum Dapat Memuat Data Aset Tetap dari ERP',
                      'Unable to Load Fixed Assets Data from ERP',
                      'ERPから固定資産データを読み込めませんでした'
                    )}
            </p>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{errorMsg}</p>
            {needsBridgeUpgrade && (
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                {tr(
                  'Unduh file erp-mysql-bridge.mjs versi terbaru lalu jalankan ulang bridge lokal Anda.',
                  'Download the latest erp-mysql-bridge.mjs and restart your local bridge.',
                  '最新の erp-mysql-bridge.mjs をダウンロードしてローカルブリッジを再起動してください。'
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchAssets({ includeDisposed, refresh: true })}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              showBridgeDownload && needsBridgeUpgrade
                ? 'text-slate-700 dark:text-slate-200 bg-[var(--surface-3)] dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                : 'bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{tr('Coba Muat Ulang', 'Retry Loading', '再読み込み')}</span>
          </button>
          {showBridgeDownload && onDownloadBridge && (
            <button
              type="button"
              onClick={onDownloadBridge}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                needsBridgeUpgrade
                  ? 'bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]'
                  : 'text-slate-700 dark:text-slate-200 bg-[var(--surface-3)] dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('erp.downloadBridge')}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { kpi } = data;
  const accumPct =
    kpi.totalAcquisitionCost > 0
      ? Math.min(100, Math.round((kpi.totalAccumulatedDepreciation / kpi.totalAcquisitionCost) * 100))
      : 0;
  const nbvPct =
    kpi.totalAcquisitionCost > 0
      ? Math.max(0, Math.round((kpi.totalNetBookValue / kpi.totalAcquisitionCost) * 100))
      : 0;

  return (
    <div className="space-y-4">
      {/* Live Source & Blank Schedule Policy Banner */}
      <div className="bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] border border-[var(--accent)]/40 dark:border-[var(--accent)]/40 rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
        <div className="flex items-start gap-2.5 text-sky-950 dark:text-sky-100">
          <Info className="w-4 h-4 text-[var(--accent-text)] dark:text-[var(--accent)] shrink-0 mt-0.5" />
          <div className="space-y-0.5 leading-relaxed">
            <p>
              <strong>{t('erpPanels.assets.liveSyncTitle')}</strong> ·{' '}
              {tr(
                'Data aset tetap, umur ekonomis, dan sisa nilai buku ditarik secara read-only langsung dari ERP perusahaan.',
                'Fixed assets, useful life, and net book value are pulled read-only directly from company ERP.',
                '固定資産・耐用年数・残存簿価は社内ERPから読み取り専用で直接取得されます。'
              )}
            </p>
            <p className="text-[var(--accent-text)] dark:text-[var(--accent)]">
              {tr(
                'Jadwal operasional seperti batas waktu ganti oli, pajak STNK, uji KIR, & servis kendaraan sengaja dikosongkan sampai Anda mengisinya manual lewat tombol + Atur Jadwal.',
                'Operational schedules such as oil changes, vehicle tax, inspections, & service dates stay blank until you set them manually via + Set Schedule.',
                'オイル交換・自動車税・車検・整備などの保全予定は、「＋予定を設定」から手動登録するまで空欄になっています。'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => downloadErpAssetsCsv(filteredItems, schedulesByAssetKey)}
            disabled={filteredItems.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-lg hover:bg-[var(--surface-2)] dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('common.exportCsv')}</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchAssets({ includeDisposed, refresh: true })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 rounded-lg whitespace-nowrap cursor-pointer"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{tr('Segarkan ERP', 'Refresh ERP', 'ERPを更新')}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-[var(--danger-soft)] dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-lg px-4 py-2.5 text-xs text-rose-900 dark:text-rose-200 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="font-medium hover:underline cursor-pointer shrink-0"
          >
            {t('common.close')}
          </button>
        </div>
      )}

      {/* 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr('Total Aset Tetap ERP', 'Total ERP Fixed Assets', 'ERP固定資産合計')}
          </p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
            {formatNumber(kpi.totalAssets)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {formatNumber(kpi.totalQty)} {tr('unit', 'units', '台/個')} · {formatNumber(kpi.vehicleCount)}{' '}
            {tr('kendaraan', 'vehicles', '車両')}
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr('Total Nilai Perolehan', 'Total Acquisition Cost', '取得価額合計')}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
            {formatRp(kpi.totalAcquisitionCost)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {formatNumber(data.byCategory.length)}{' '}
            {tr('kategori aset tetap', 'fixed asset categories', '固定資産カテゴリ')}
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr('Akumulasi Penyusutan', 'Accumulated Depreciation', '減価償却累計額')}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-amber-700 dark:text-amber-400 truncate">
            {formatRp(kpi.totalAccumulatedDepreciation)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {accumPct}% {tr('terdepresiasi', 'depreciated', '償却済')} ·{' '}
            {formatRp(kpi.totalMonthlyDepreciation)}/{tr('bln', 'mo', '月')}
          </p>
        </div>

        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {tr('Total Sisa Nilai Buku (NBV)', 'Total Net Book Value (NBV)', '残存簿価合計（NBV）')}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-emerald-700 dark:text-emerald-400 truncate">
            {formatRp(kpi.totalNetBookValue)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {nbvPct}% {tr('tersisa', 'remaining', '残存')} ·{' '}
            {formatNumber(kpi.expiringWithin12MonthsCount)}{' '}
            {tr('aset ≤ 12 bln', 'assets ≤ 12 mo', '件 ≤ 12か月')}
          </p>
        </div>
      </div>

      {/* Quick Ask AI Strip */}
      {!compactHeader && (
        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 shrink-0">
            <MessageSquareText className="w-4 h-4 text-[var(--accent-text)] dark:text-[var(--accent)] shrink-0" />
            <span>{t('erpPanels.assets.askAiLabel')}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[
              tr(
                'Ringkas total nilai perolehan, akumulasi penyusutan, dan sisa nilai buku aset tetap per kategori',
                'Summarize total acquisition cost, accumulated depreciation, and net book value by asset category',
                'カテゴリ別の取得価額・減価償却累計額・残存簿価を要約してください'
              ),
              tr(
                'Tampilkan daftar kendaraan perusahaan di ERP lengkap dengan umur ekonomis dan sisa nilai bukunya',
                'List company vehicles in ERP with useful life and remaining net book value',
                'ERPに登録されている社用車一覧を耐用年数・残存簿価付きで表示してください'
              ),
              tr(
                'Aset tetap mana saja yang sisa umur ekonomisnya kurang dari 12 bulan atau sudah habis disusutkan?',
                'Which fixed assets have under 12 months remaining useful life or are fully depreciated?',
                '残存耐用年数が12か月未満または償却済みの固定資産一覧を教えてください'
              ),
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onAskAiQuestion(prompt)}
                className="text-left px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] dark:text-[var(--accent)] bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] hover:bg-[var(--accent-soft)] dark:hover:bg-[var(--accent-soft)] border border-[var(--accent)]/40 dark:border-[var(--accent)]/40 rounded-lg transition-colors cursor-pointer"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Collapsible Category Breakdown Summary */}
      {data.byCategory.length > 0 && (
        <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowCategoryBreakdown((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Layers className="w-4 h-4 text-[var(--accent-text)] dark:text-[var(--accent)]" />
              <span>
                {tr(
                  `Ringkasan Sisa Nilai Buku per Kategori ERP (${data.byCategory.length} Kategori)`,
                  `Net Book Value Summary by ERP Category (${data.byCategory.length} Categories)`,
                  `ERPカテゴリ別 残存簿価サマリー（${data.byCategory.length}カテゴリ）`
                )}
              </span>
            </span>
            <span className="text-[var(--accent-text)] dark:text-[var(--accent)] font-medium">
              {showCategoryBreakdown
                ? tr('Sembunyikan', 'Hide', '閉じる')
                : tr('Tampilkan Rincian', 'Show Breakdown', '内訳を表示')}
            </span>
          </button>

          {showCategoryBreakdown && (
            <div className="border-t border-[var(--border)] dark:border-slate-800 overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-[var(--surface-2)] dark:bg-slate-950/60 border-b border-[var(--border)] dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-2">{tr('Kategori Aset', 'Asset Category', '資産カテゴリ')}</th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">
                      {tr('Jumlah', 'Count', '件数')}
                    </th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">
                      {tr('Nilai Perolehan', 'Acquisition Cost', '取得価額')}
                    </th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">
                      {tr('Akum. Penyusutan', 'Accum. Depr.', '償却累計')}
                    </th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">
                      {tr('Sisa Nilai Buku', 'Net Book Value', '残存簿価')}
                    </th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">
                      {tr('Susut / Bln', 'Depr. / Mo', '月次償却')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 tabular-nums">
                  {data.byCategory.map((c) => {
                    const active = categoryFilter === c.categoryName;
                    return (
                      <tr
                        key={`${c.categoryCode}-${c.categoryName}`}
                        onClick={() =>
                          setCategoryFilter((prev) =>
                            prev === c.categoryName ? '' : c.categoryName
                          )
                        }
                        className={`cursor-pointer transition-colors ${
                          active
                            ? 'bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)]'
                            : 'hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-4 py-2 font-medium text-slate-900 dark:text-slate-100">
                          {c.categoryName}
                          <span className="ml-2 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            ({c.mappedCategory})
                          </span>
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {c.assetCount} ({c.totalQty} unit)
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatRp(c.acquisitionCost)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-amber-700 dark:text-amber-400 whitespace-nowrap">
                          {formatRp(c.accumulatedDepreciation)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {formatRp(c.netBookValue)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatRp(c.monthlyDepreciation)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Filter Bar + Main Assets Table */}
      <div className="bg-[var(--surface)] dark:bg-slate-900/70 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[var(--border)] dark:border-slate-800 flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={tr(
                'Cari kode aset, nama aset, plat nomor/seri, lokasi, divisi, atau COA...',
                'Search asset code, asset name, plate/serial no., location, division, or COA...',
                '資産コード、資産名、ナンバー/シリアル、所在地、部門、またはCOAを検索...'
              )}
              className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--input-bg)] dark:bg-slate-950 border border-[var(--border-strong)] dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-[var(--text-subtle)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label={tr('Filter kategori aset ERP', 'Filter ERP asset category', 'ERP資産カテゴリで絞り込み')}
              className="px-3 py-2 text-xs bg-[var(--input-bg)] dark:bg-slate-950 border border-[var(--border-strong)] dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
            >
              <option value="">
                {tr(
                  `Semua Kategori ERP (${formatNumber(data.items.length)})`,
                  `All ERP Categories (${formatNumber(data.items.length)})`,
                  `すべてのERPカテゴリ (${formatNumber(data.items.length)})`
                )}
              </option>
              {data.byCategory.map((c) => (
                <option key={`${c.categoryCode}-${c.categoryName}`} value={c.categoryName}>
                  {c.categoryName} ({formatNumber(c.assetCount)})
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as AssetStatusFilter)}
              aria-label={tr('Filter status penyusutan aset', 'Filter asset depreciation status', '資産償却ステータスで絞り込み')}
              className="px-3 py-2 text-xs bg-[var(--input-bg)] dark:bg-slate-950 border border-[var(--border-strong)] dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
            >
              <option value="all">
                {tr('Semua Status Umur', 'All Life Statuses', 'すべての耐用年数ステータス')}
              </option>
              <option value="active_dep">
                {tr('Masih Disusutkan', 'Still Depreciating', '減価償却中')}
              </option>
              <option value="expiring_12m">
                {tr(
                  `Sisa Umur ≤ 12 Bulan (${formatNumber(kpi.expiringWithin12MonthsCount)})`,
                  `Remaining Life ≤ 12 Months (${formatNumber(kpi.expiringWithin12MonthsCount)})`,
                  `残存期間 ≤ 12ヶ月 (${formatNumber(kpi.expiringWithin12MonthsCount)})`
                )}
              </option>
              <option value="fully_dep">
                {tr(
                  `Habis Disusutkan (${formatNumber(kpi.fullyDepreciatedCount)})`,
                  `Fully Depreciated (${formatNumber(kpi.fullyDepreciatedCount)})`,
                  `償却済み (${formatNumber(kpi.fullyDepreciatedCount)})`
                )}
              </option>
              <option value="vehicles">
                {tr(
                  `Khusus Kendaraan (${formatNumber(kpi.vehicleCount)})`,
                  `Vehicles Only (${formatNumber(kpi.vehicleCount)})`,
                  `車両のみ (${formatNumber(kpi.vehicleCount)})`
                )}
              </option>
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 px-1.5 whitespace-nowrap cursor-pointer">
              <input
                type="checkbox"
                checked={includeDisposed}
                onChange={(e) => handleToggleDisposed(e.target.checked)}
                className="rounded border-[var(--border-strong)] dark:border-slate-700 text-[var(--accent-text)] focus:ring-[var(--accent)]/25"
              />
              <span>{tr('Tampilkan Disposed', 'Show Disposed', '処分済みを表示')}</span>
            </label>
          </div>
        </div>

        {/* Result Summary Bar */}
        <div className="px-4 py-2 bg-[var(--surface-2)]/70 dark:bg-slate-950/40 border-b border-[var(--border)] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
          <span>
            {tr('Menampilkan', 'Showing', '表示中:')}{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {formatNumber(filteredItems.length)}
            </strong>{' '}
            {tr('aset', 'assets', '件の資産')} ({formatNumber(filteredTotals.qty)}{' '}
            {tr('unit', 'units', '台/個')})
          </span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              {tr('Perolehan:', 'Acquisition:', '取得価額:')}{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {formatRp(filteredTotals.cost)}
              </strong>
            </span>
            <span>
              {tr('Akum. Susut:', 'Accum. Depr.:', '償却累計:')}{' '}
              <strong className="text-amber-700 dark:text-amber-400">
                {formatRp(filteredTotals.accum)}
              </strong>
            </span>
            <span>
              {tr('Sisa Nilai Buku:', 'Net Book Value:', '残存簿価:')}{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {formatRp(filteredTotals.nbv)}
              </strong>
            </span>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-[var(--surface-2)] dark:bg-slate-900 border-b border-[var(--border)] dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="px-4 py-2.5 whitespace-nowrap">
                  {tr('Kode & Nama Aset', 'Asset Code & Name', '資産コード・名称')}
                </th>
                <th className="px-4 py-2.5 whitespace-nowrap">
                  {tr('Kategori & Perolehan', 'Category & Acquisition', 'カテゴリ・取得情報')}
                </th>
                <th className="px-4 py-2.5 whitespace-nowrap">
                  {tr('Umur Ekonomis', 'Useful Life', '耐用年数')}
                </th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">
                  {tr('Nilai Perolehan & Susut', 'Acquisition & Depr.', '取得価額・償却')}
                </th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">
                  {tr('Sisa Nilai Buku', 'Net Book Value', '残存簿価')}
                </th>
                <th className="px-4 py-2.5 whitespace-nowrap">
                  {tr('Jadwal Oli / STNK / Servis', 'Oil / Tax / Service Schedule', 'オイル・車検・保守予定')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                  >
                    {tr(
                      'Tidak ada data aset tetap yang cocok dengan filter pencarian Anda.',
                      'No fixed asset records match your current search filters.',
                      '検索条件に一致する固定資産データがありません。'
                    )}
                  </td>
                </tr>
              ) : (
                assetsPaging.paginatedItems.map((a) => {
                  const progressPct =
                    a.usefulLifeMonths > 0
                      ? Math.min(100, Math.round((a.depreciatedMonths / a.usefulLifeMonths) * 100))
                      : 0;
                  const linkedSchedules =
                    schedulesByAssetKey.get(`erp_m7_${a.id}`) ||
                    schedulesByAssetKey.get(`code:${a.assetCode.trim().toUpperCase()}`) ||
                    [];
                  const isVehicle = a.mappedCategory === 'Kendaraan';
                  const durationUnits = {
                    yr: tr('thn', 'yr', '年'),
                    mo: tr('bln', 'mo', 'ヶ月'),
                  };

                  return (
                    <tr
                      key={a.id}
                      className="hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/40 transition-colors align-top"
                    >
                      {/* 1. Kode & Nama Aset */}
                      <td className="px-4 py-3 min-w-[230px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-[11px] font-semibold text-[var(--accent-text)] dark:text-[var(--accent)]">
                            {a.assetCode}
                          </span>
                          {isVehicle && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300 bg-[var(--surface-3)] dark:bg-slate-800 px-1.5 py-0.5 rounded">
                              <Car className="w-3 h-3" />
                              {tr('Kendaraan', 'Vehicle', '車両')}
                            </span>
                          )}
                          {a.isDisposed && (
                            <span className="text-[10px] font-semibold text-[var(--danger)] dark:text-rose-400 bg-[var(--danger-soft)] dark:bg-rose-950/50 px-1.5 py-0.5 rounded">
                              {tr('Disposed', 'Disposed', '処分済')}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                          {a.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {[
                            a.serialOrPlate ? `No. ${a.serialOrPlate}` : '',
                            a.location,
                            a.division,
                            a.branch,
                          ]
                            .filter(Boolean)
                            .join(' · ') || '-'}
                        </div>
                        {a.coaAsset && (
                          <div className="mt-0.5 text-[10px] font-mono text-slate-400 dark:text-slate-500">
                            COA {a.coaAsset}
                            {a.coaAssetName ? ` · ${a.coaAssetName}` : ''}
                          </div>
                        )}
                      </td>

                      {/* 2. Kategori & Tanggal Beli */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {a.categoryName}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {tr('Beli:', 'Purchased:', '取得日:')}{' '}
                          {formatDateId(a.purchaseDate || a.useDate, localeTag)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          Qty: {formatNumber(a.quantity)} {a.unit}
                          {a.depreciationMethod ? ` · ${a.depreciationMethod}` : ''}
                        </div>
                      </td>

                      {/* 3. Umur Ekonomis */}
                      <td className="px-4 py-3 min-w-[175px]">
                        {a.usefulLifeMonths > 0 ? (
                          <div className="space-y-1">
                            <div className="flex items-baseline justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                                {formatDurationMonths(a.usefulLifeMonths, durationUnits)}
                              </span>
                              <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {a.depreciatedMonths}/{a.usefulLifeMonths} {durationUnits.mo}
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-[var(--surface-3)] dark:bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  a.isFullyDepreciated
                                    ? 'bg-slate-400 dark:bg-slate-500'
                                    : a.remainingLifeMonths <= 12
                                      ? 'bg-amber-500'
                                      : 'bg-[var(--accent)]'
                                }`}
                                style={{ width: `${progressPct}%` }}
                              />
                            </div>
                            <div
                              className={`text-[11px] font-medium font-mono tabular-nums ${
                                a.isFullyDepreciated
                                  ? 'text-slate-500 dark:text-slate-400'
                                  : a.remainingLifeMonths <= 12
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {a.isFullyDepreciated
                                ? tr('Umur ekonomis habis', 'Useful life ended', '耐用年数満了')
                                : tr(
                                    `Sisa ${formatDurationMonths(a.remainingLifeMonths, durationUnits)}`,
                                    `${formatDurationMonths(a.remainingLifeMonths, durationUnits)} left`,
                                    `残り ${formatDurationMonths(a.remainingLifeMonths, durationUnits)}`
                                  )}
                            </div>
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            <div>{tr('Tidak disusutkan', 'Not depreciated', '非償却資産')}</div>
                            <div className="text-[10px] text-slate-400 dark:text-slate-500">
                              {tr('(Tanah / non-depresiasi)', '(Land / non-depreciable)', '(土地 / 非減価償却)')}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* 4. Nilai Perolehan & Akumulasi Penyusutan */}
                      <td className="px-4 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {formatRp(a.acquisitionCost)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                          {tr('Akum:', 'Accum:', '累計:')} {formatRp(a.accumulatedDepreciation)}
                        </div>
                        {a.monthlyDepreciation > 0 && (
                          <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            {tr('Susut/bln:', 'Depr./mo:', '月額償却:')}{' '}
                            {formatRp(a.monthlyDepreciation)}
                          </div>
                        )}
                      </td>

                      {/* 5. Sisa Nilai Buku (Net Book Value) */}
                      <td className="px-4 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        <div
                          className={`text-sm font-bold ${
                            a.netBookValue > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {formatRp(a.netBookValue)}
                        </div>
                        {a.residualValue > 0 && (
                          <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            {tr('Residu:', 'Residual:', '残存価額:')} {formatRp(a.residualValue)}
                          </div>
                        )}
                      </td>

                      {/* 6. Jadwal Operasional (Ganti Oli / STNK / Servis) — Kosong secara default */}
                      <td className="px-4 py-3 min-w-[180px]">
                        {linkedSchedules.length > 0 ? (
                          <div className="space-y-1">
                            {linkedSchedules.slice(0, 2).map((sch) => (
                              <div
                                key={sch.id}
                                className="text-[11px] text-slate-700 dark:text-slate-300 flex items-center gap-1.5"
                              >
                                <CheckCircle2 className="w-3 h-3 text-[var(--accent-text)] dark:text-[var(--accent)] shrink-0" />
                                <span className="truncate">
                                  <strong>{sch.maintenanceType}</strong> ·{' '}
                                  <span className="font-mono tabular-nums">
                                    {formatDateId(sch.dueDate, localeTag)}
                                  </span>
                                </span>
                              </div>
                            ))}
                            {linkedSchedules.length > 2 && (
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                +{linkedSchedules.length - 2}{' '}
                                {tr('jadwal lainnya', 'more schedules', '件の予定')}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">
                            <div>{tr('Kosong (belum diatur)', 'Empty (not set)', '未設定')}</div>
                            {isVehicle && (
                              <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                {tr(
                                  'Ganti oli / STNK belum diisi',
                                  'Oil change / registration not set',
                                  'オイル交換・車検未入力'
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {canWrite && onCreateScheduleForErpAsset && !a.isDisposed && (
                          <button
                            type="button"
                            onClick={() => onCreateScheduleForErpAsset(a)}
                            className="mt-1.5 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--accent-text)] dark:text-[var(--accent)] bg-[var(--accent-soft)] dark:bg-[var(--accent-soft)] hover:bg-[var(--accent-soft)] dark:hover:bg-[var(--accent-soft)] border border-[var(--accent)]/40 dark:border-[var(--accent)]/40 rounded-md transition-colors cursor-pointer"
                          >
                            <CalendarPlus className="w-3 h-3" />
                            <span>{tr('Atur Jadwal', 'Set Schedule', '予定を設定')}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <TablePaginationBar {...assetsPaging.paginationProps} />

        {/* Footer timestamp */}
        <div className="px-4 py-2.5 border-t border-[var(--border)] dark:border-slate-800 bg-[var(--surface-2)]/50 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>{t('erpPanels.assets.sourceFooter')}</span>
          </span>
          <span className="font-mono tabular-nums">
            {tr('Diperbarui:', 'Updated:', '更新:')}{' '}
            {new Date(data.fetchedAt).toLocaleTimeString(localeTag)}
          </span>
        </div>
      </div>
    </div>
  );
}
