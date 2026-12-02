import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Building2,
  ChevronDown,
  ChevronRight,
  Database,
  Factory,
  Landmark,
  Layers,
  Menu,
  Package,
  PieChart,
  Search,
  ShoppingCart,
  TrendingUp,
  X,
} from 'lucide-react';
import { BI_MODULES } from '../config/biModules';
import { hasMenuPermission, type RolePermissionMatrix } from '../config/menuRegistry';
import type {
  PendingNavigationTarget,
  PendingTransactionsSummaryResponse,
} from '../config/pendingTransactionRules';
import { useI18n, type LocaleCode } from '../lib/i18n';
import type { CreatePinnedChartInput } from '../lib/pinnedChartService';
import type {
  BiKpiMenuDefinition,
  BiModuleDefinition,
  BiModuleId,
} from '../types/businessIntelligence';
import type { PinnedChartDocument, UserProfile } from '../types/sop';
import { AccessDeniedView } from './AccessDeniedView';
import { BiChartActionsProvider } from './bi/BiChartActionsContext';
import { ErpAssetsPanel } from './ErpAssetsPanel';
import type { ErpInspectTarget } from './ErpDocDetailModal';
import { ErpFinancePanel } from './ErpFinancePanel';
import { ErpPurchasingPanel } from './ErpPurchasingPanel';
import { ErpSalesPanel } from './ErpSalesPanel';
import { PendingCountBadge } from './PendingTransactionWidgets';

export type UnifiedBiModuleId = BiModuleId | 'assets';
export type UnifiedBiScope = 'overview' | UnifiedBiModuleId;
export type UnifiedBiViewMode = 'bi' | 'live';

interface ErpBusinessIntelligencePanelProps {
  idToken: string;
  user: UserProfile;
  onAskAiQuestion: (question: string) => void;
  onDownloadBridge?: () => void;
  onInspectErp?: (target: ErpInspectTarget) => void;
  pendingSummary?: PendingTransactionsSummaryResponse | null;
  pendingNavTarget?: PendingNavigationTarget | null;
  onClearPendingNav?: () => void;
  rbacPermissions?: RolePermissionMatrix | null;
  pinnedCharts?: PinnedChartDocument[];
  onPinChart?: (payload: CreatePinnedChartInput) => Promise<void>;
  onOpenDashboard?: () => void;
  /** Render prop for Inventory Live (Daftar Stok, Peta Gudang, Pengaturan Gudang) */
  renderInventoryLive?: (helpers: { onOpenFinanceValuation: () => void }) => React.ReactNode;
  /** Optional external navigation target (e.g. from Dashboard KPI cards or Pending alerts) */
  externalScope?: UnifiedBiScope;
  externalViewMode?: UnifiedBiViewMode;
  externalNavNonce?: number;
  /** Notify parent when user changes active module inside BI Hub (for breadcrumb sync) */
  onScopeChange?: (scope: UnifiedBiScope, viewMode: UnifiedBiViewMode) => void;
  /** Compact inline connection telemetry rendered inside the unified top header */
  headerStatus?: React.ReactNode;
  /** Primary action buttons (Test Connection, Admin Live/Demo switcher, Download Bridge) rendered in the unified top header */
  headerActions?: React.ReactNode;
}

const BI_MODULE_MENU_MAP: Record<BiModuleId, string> = {
  accounting: 'erp_bi_finance',
  sales: 'erp_bi_sales',
  purchasing: 'erp_bi_purchasing',
  inventory: 'erp_bi_inventory',
  production: 'erp_bi_production',
};

const LIVE_MODULE_MENU_MAP: Partial<Record<UnifiedBiModuleId, string>> = {
  accounting: 'erp_finance',
  sales: 'erp_sales',
  purchasing: 'erp_purchasing',
  inventory: 'erp_inventory',
  assets: 'erp_assets',
};

interface UnifiedModuleEntry {
  id: UnifiedBiModuleId;
  biModule: BiModuleDefinition | null;
  erpCode: string;
  canViewBi: boolean;
  canViewLive: boolean;
  hasBiKpis: boolean;
  hasLiveView: boolean;
}

const MODULE_ICONS: Record<UnifiedBiModuleId, React.ComponentType<{ className?: string }>> = {
  accounting: Landmark,
  sales: TrendingUp,
  purchasing: ShoppingCart,
  inventory: Package,
  production: Factory,
  assets: Building2,
};

function formatKpiCode(kpi: Pick<BiKpiMenuDefinition, 'order' | 'code'>): string {
  return kpi.code || String(Math.floor(kpi.order)).padStart(2, '0');
}

function translateChartTypeLabel(raw: string, locale: LocaleCode): string {
  if (locale === 'id') return raw;
  const s = raw.toLowerCase();
  if (locale === 'ja') {
    if (s.includes('piramida')) return 'ピラミッド縦棒グラフ';
    if (s.includes('kerucut')) return '円錐縦棒グラフ';
    if (s.includes('silinder')) return '円柱縦棒グラフ';
    if (s.includes('horizontal')) return '横棒グラフ';
    if (s.includes('garis') || s.includes('line')) return '折れ線グラフ';
    if (s.includes('area')) return '面グラフ';
    if (s.includes('matriks') || s.includes('lead time')) return 'リードタイムマトリクス (0–14日)';
    if (s.includes('donat') || s.includes('donut')) return 'ドーナツグラフ';
    if (s.includes('kolom') || s.includes('batang') || s.includes('balok')) return '縦棒グラフ';
    if (s.includes('perbandingan')) return '比較グラフ';
    return raw;
  }
  if (s.includes('piramida')) return 'Vertical Pyramid Chart';
  if (s.includes('kerucut')) return 'Vertical Cone Chart';
  if (s.includes('silinder')) return 'Vertical Cylinder Chart';
  if (s.includes('horizontal')) return 'Horizontal Bar Chart';
  if (s.includes('garis') || s.includes('line')) return 'Line Chart';
  if (s.includes('area')) return 'Area Chart';
  if (s.includes('matriks') || s.includes('lead time')) return 'Lead Time Matrix (0–14 Days)';
  if (s.includes('donat') || s.includes('donut')) return 'Donut Chart';
  if (s.includes('kolom') || s.includes('batang') || s.includes('balok')) return 'Vertical Column Chart';
  if (s.includes('perbandingan')) return 'Comparison Chart';
  return raw;
}

export const ErpBusinessIntelligencePanel: React.FC<ErpBusinessIntelligencePanelProps> = ({
  idToken,
  user,
  onAskAiQuestion,
  onDownloadBridge,
  onInspectErp,
  pendingSummary,
  pendingNavTarget,
  onClearPendingNav,
  rbacPermissions,
  pinnedCharts = [],
  onPinChart,
  onOpenDashboard,
  renderInventoryLive,
  externalScope,
  externalViewMode,
  externalNavNonce,
  onScopeChange,
  headerStatus,
  headerActions,
}) => {
  const { t, tr, locale } = useI18n();

  const getModuleName = (id: UnifiedBiModuleId, biMod?: BiModuleDefinition | null): string => {
    if (id === 'assets') {
      return t('menu.erpAssets') || tr('Aset Tetap', 'Fixed Assets', '固定資産');
    }
    const key = `bi.modules.${id}.name`;
    const val = t(key);
    return val !== key ? val : biMod?.name || id;
  };

  const getModuleDescription = (id: UnifiedBiModuleId, biMod?: BiModuleDefinition | null): string => {
    if (id === 'assets') {
      return tr(
        'Daftar aset tetap ERP live: nilai perolehan, akumulasi penyusutan bulanan, nilai buku bersih, serta status aset per kelompok.',
        'Live ERP fixed assets register: acquisition value, accumulated depreciation, net book value, and asset status by group.',
        'ERP固定資産台帳：取得価額・減価償却累計額・帳簿価額・資産区分別ステータスをリアルタイム確認。'
      );
    }
    const key = `bi.modules.${id}.description`;
    const val = t(key);
    return val !== key ? val : biMod?.description || '';
  };

  const getLiveTabLabel = (id: UnifiedBiModuleId): string => {
    switch (id) {
      case 'accounting':
        return tr('Laporan Keuangan Live', 'Live Financial Reports', '財務レポート（ライブ）');
      case 'sales':
        return tr('Transaksi Sales Live', 'Live Sales Transactions', '販売トランザクション');
      case 'purchasing':
        return tr('Transaksi Purchasing Live', 'Live Purchasing', '購買トランザクション');
      case 'inventory':
        return tr('Stok Live & Peta Gudang', 'Live Stock & Map', '在庫一覧・倉庫マップ');
      case 'assets':
        return tr('Daftar Aset Tetap Live', 'Live Fixed Assets', '固定資産台帳');
      default:
        return tr('Data Live', 'Live Data', 'ライブデータ');
    }
  };

  const getLiveShortDesc = (id: UnifiedBiModuleId): string => {
    switch (id) {
      case 'accounting':
        return tr(
          'Laba Rugi, Neraca, Buku Besar (GL), Kas & Bank',
          'P&L, Balance Sheet, General Ledger, Cash & Bank',
          '損益計算書・貸借対照表・総勘定元帳・入出金'
        );
      case 'sales':
        return tr(
          'SO, Surat Jalan (DO), Faktur Jual, Retur & Piutang AR',
          'SO, Delivery Order, Sales Invoice, Returns & AR',
          '受注・出荷・売上請求・返品・売掛金管理'
        );
      case 'purchasing':
        return tr(
          'PR, PO, Penerimaan (GRN), Faktur Beli & Hutang AP',
          'PR, PO, Goods Receipt, Purchase Invoice & AP',
          '購買依頼・発注・入庫・仕入請求・買掛金管理'
        );
      case 'inventory':
        return tr(
          'Daftar Stok Aktif, Peta Rak Gudang, Pengaturan & Intransit',
          'Active Stock List, Warehouse Rack Map, Settings & In-Transit',
          '有効在庫一覧・倉庫ラックマップ・設定・輸送中在庫'
        );
      case 'assets':
        return tr(
          'Daftar Aset Tetap, Penyusutan & Nilai Buku ERP',
          'Fixed Assets Register, Depreciation & Net Book Value',
          '固定資産一覧・減価償却・帳簿価額'
        );
      default:
        return '';
    }
  };

  const getCategoryLabel = (category: string): string => {
    const key = `bi.categories.${category}`;
    const val = t(key);
    return val !== key ? val : category;
  };

  // Build unified module registry combining BI KPIs + Operational Live ERP modules with strict RBAC gating
  const allowedModules = useMemo<UnifiedModuleEntry[]>(() => {
    const entries: UnifiedModuleEntry[] = BI_MODULES.map((mod) => {
      const biMenuId = BI_MODULE_MENU_MAP[mod.id];
      const liveMenuId = LIVE_MODULE_MENU_MAP[mod.id];
      const hasLive = Boolean(liveMenuId);
      const canViewBi = !rbacPermissions || hasMenuPermission(rbacPermissions, biMenuId, 'view');
      const canViewLive =
        hasLive && (!rbacPermissions || hasMenuPermission(rbacPermissions, liveMenuId!, 'view'));
      return {
        id: mod.id,
        biModule: mod,
        erpCode: mod.erpCode,
        canViewBi,
        canViewLive,
        hasBiKpis: mod.kpiMenus.length > 0,
        hasLiveView: hasLive,
      };
    });

    const canViewAssets =
      !rbacPermissions || hasMenuPermission(rbacPermissions, 'erp_assets', 'view');
    entries.push({
      id: 'assets',
      biModule: null,
      erpCode: 'm3',
      canViewBi: false,
      canViewLive: canViewAssets,
      hasBiKpis: false,
      hasLiveView: true,
    });

    return entries.filter((entry) => entry.canViewBi || entry.canViewLive);
  }, [rbacPermissions]);

  const defaultScope = useMemo<UnifiedBiScope>(() => {
    if (allowedModules.length === 1) return allowedModules[0].id;
    return 'overview';
  }, [allowedModules]);

  const [activeScope, setActiveScope] = useState<UnifiedBiScope>(
    () => externalScope || defaultScope
  );
  const [viewModeByModule, setViewModeByModule] = useState<
    Partial<Record<UnifiedBiModuleId, UnifiedBiViewMode>>
  >(() =>
    externalScope && externalScope !== 'overview' && externalViewMode
      ? { [externalScope]: externalViewMode }
      : {}
  );
  const [selectedKpiByModule, setSelectedKpiByModule] = useState<
    Partial<Record<BiModuleId, string>>
  >({});
  const [openCategoryByModule, setOpenCategoryByModule] = useState<
    Partial<Record<BiModuleId, string | null>>
  >({});
  const [globalSearch, setGlobalSearch] = useState<string>('');
  const [moduleKpiSearch, setModuleKpiSearch] = useState<string>('');
  const [mobileKpiDrawerOpen, setMobileKpiDrawerOpen] = useState<boolean>(false);

  const lastExternalNavNonceRef = useRef<number | undefined>(externalNavNonce);
  const lastConsumedPendingNonceRef = useRef<number | null>(null);

  // Sync external deep-links (e.g. Executive Dashboard cards, Global Search, Valuation link)
  useEffect(() => {
    if (!externalScope) return;
    if (
      externalNavNonce !== undefined &&
      lastExternalNavNonceRef.current === externalNavNonce
    ) {
      return;
    }
    lastExternalNavNonceRef.current = externalNavNonce;
    setActiveScope(externalScope);
    setMobileKpiDrawerOpen(false);
    if (externalScope !== 'overview' && externalViewMode) {
      setViewModeByModule((prev) => ({ ...prev, [externalScope]: externalViewMode }));
    }
  }, [externalScope, externalViewMode, externalNavNonce]);

  // Auto-open the exact Sales or Purchasing Live panel when a Pending Transaction notification is clicked
  useEffect(() => {
    if (!pendingNavTarget) return;
    if (lastConsumedPendingNonceRef.current === pendingNavTarget.nonce) return;
    lastConsumedPendingNonceRef.current = pendingNavTarget.nonce;
    const targetScope: UnifiedBiModuleId =
      pendingNavTarget.erpTab === 'sales' ? 'sales' : 'purchasing';
    setActiveScope(targetScope);
    setViewModeByModule((prev) => ({ ...prev, [targetScope]: 'live' }));
    setMobileKpiDrawerOpen(false);
  }, [pendingNavTarget]);

  const effectiveScope: UnifiedBiScope = useMemo(() => {
    if (activeScope === 'overview') return 'overview';
    if (allowedModules.some((m) => m.id === activeScope)) return activeScope;
    return defaultScope;
  }, [activeScope, allowedModules, defaultScope]);

  const activeEntry = useMemo<UnifiedModuleEntry | null>(() => {
    if (effectiveScope === 'overview') return null;
    return allowedModules.find((m) => m.id === effectiveScope) || null;
  }, [effectiveScope, allowedModules]);

  const activeModule = activeEntry?.biModule || null;

  // Resolve effective sub-view ('bi' vs 'live') strictly within user's RBAC permissions
  const effectiveViewMode: UnifiedBiViewMode = useMemo(() => {
    if (!activeEntry) return 'bi';
    if (activeEntry.id === 'assets') return 'live';
    if (activeEntry.id === 'production') return 'bi';

    const desired = viewModeByModule[activeEntry.id];
    if (desired === 'live' && activeEntry.canViewLive) return 'live';
    if (desired === 'bi' && activeEntry.canViewBi && activeEntry.hasBiKpis) return 'bi';

    if (activeEntry.canViewBi && activeEntry.hasBiKpis) return 'bi';
    if (activeEntry.canViewLive) return 'live';
    return 'bi';
  }, [activeEntry, viewModeByModule]);

  const allRegisteredKpis = useMemo(
    () =>
      allowedModules.flatMap((entry) =>
        entry.canViewBi && entry.biModule
          ? entry.biModule.kpiMenus.map((kpi) => ({
              module: entry.biModule!,
              kpi,
            }))
          : []
      ),
    [allowedModules]
  );

  const liveCapableCount = useMemo(
    () => allowedModules.filter((entry) => entry.canViewLive && entry.hasLiveView).length,
    [allowedModules]
  );

  const filteredGlobalKpis = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    return allRegisteredKpis.filter(
      ({ module, kpi }) =>
        kpi.title.toLowerCase().includes(q) ||
        kpi.category.toLowerCase().includes(q) ||
        getCategoryLabel(kpi.category).toLowerCase().includes(q) ||
        kpi.shortDescription.toLowerCase().includes(q) ||
        module.name.toLowerCase().includes(q) ||
        getModuleName(module.id, module).toLowerCase().includes(q)
    );
  }, [allRegisteredKpis, globalSearch, locale]);

  const activeKpiMenu = useMemo<BiKpiMenuDefinition | null>(() => {
    if (!activeModule || activeModule.kpiMenus.length === 0) return null;
    const savedId = selectedKpiByModule[activeModule.id];
    return activeModule.kpiMenus.find((k) => k.id === savedId) || activeModule.kpiMenus[0];
  }, [activeModule, selectedKpiByModule]);

  // Group module KPI menus by category for scalable navigation
  const groupedModuleKpis = useMemo(() => {
    if (!activeModule) return [];
    const q = moduleKpiSearch.trim().toLowerCase();
    const filtered = activeModule.kpiMenus.filter((kpi) => {
      if (!q) return true;
      return (
        kpi.title.toLowerCase().includes(q) ||
        kpi.category.toLowerCase().includes(q) ||
        getCategoryLabel(kpi.category).toLowerCase().includes(q) ||
        kpi.shortDescription.toLowerCase().includes(q) ||
        formatKpiCode(kpi).toLowerCase().includes(q)
      );
    });

    const map = new Map<string, BiKpiMenuDefinition[]>();
    for (const kpi of filtered) {
      const cat = kpi.category || 'Umum';
      const list = map.get(cat) || [];
      list.push(kpi);
      map.set(cat, list);
    }

    return Array.from(map.entries()).map(([category, items]) => ({
      category,
      items: items.sort((a, b) => a.order - b.order),
    }));
  }, [activeModule, moduleKpiSearch, locale]);

  const isSearchingModuleKpi = moduleKpiSearch.trim().length > 0;

  const activeOpenCategory = useMemo<string | null>(() => {
    if (!activeModule) return null;
    if (Object.prototype.hasOwnProperty.call(openCategoryByModule, activeModule.id)) {
      return openCategoryByModule[activeModule.id] ?? null;
    }
    return activeKpiMenu?.category || groupedModuleKpis[0]?.category || null;
  }, [activeModule, openCategoryByModule, activeKpiMenu, groupedModuleKpis]);

  const handleToggleCategory = (moduleId: BiModuleId, category: string) => {
    setOpenCategoryByModule((prev) => {
      const hasStored = Object.prototype.hasOwnProperty.call(prev, moduleId);
      const currentOpen = hasStored
        ? (prev[moduleId] ?? null)
        : activeKpiMenu?.category || groupedModuleKpis[0]?.category || null;
      return {
        ...prev,
        [moduleId]: currentOpen === category ? null : category,
      };
    });
  };

  const handleOpenModule = (
    moduleId: UnifiedBiModuleId,
    opts?: { kpiId?: string; viewMode?: UnifiedBiViewMode }
  ) => {
    setActiveScope(moduleId);
    setModuleKpiSearch('');
    setMobileKpiDrawerOpen(false);

    const entry = allowedModules.find((m) => m.id === moduleId);
    const resolvedMode: UnifiedBiViewMode =
      opts?.viewMode ||
      viewModeByModule[moduleId] ||
      (moduleId === 'assets'
        ? 'live'
        : entry?.canViewBi && entry.hasBiKpis
          ? 'bi'
          : 'live');

    if (opts?.viewMode) {
      setViewModeByModule((prev) => ({ ...prev, [moduleId]: opts.viewMode }));
    }

    if (opts?.kpiId && moduleId !== 'assets') {
      setViewModeByModule((prev) => ({ ...prev, [moduleId]: 'bi' }));
      setSelectedKpiByModule((prev) => ({ ...prev, [moduleId]: opts.kpiId }));
      const targetMod = BI_MODULES.find((m) => m.id === moduleId);
      const targetKpi = targetMod?.kpiMenus.find((k) => k.id === opts.kpiId);
      if (targetKpi) {
        setOpenCategoryByModule((prev) => ({
          ...prev,
          [moduleId]: targetKpi.category || 'Umum',
        }));
      }
    }

    if (pendingNavTarget && pendingNavTarget.erpTab !== moduleId) {
      onClearPendingNav?.();
    }
    onScopeChange?.(moduleId, opts?.kpiId ? 'bi' : resolvedMode);
  };

  const handleSwitchViewMode = (moduleId: UnifiedBiModuleId, mode: UnifiedBiViewMode) => {
    setViewModeByModule((prev) => ({ ...prev, [moduleId]: mode }));
    setMobileKpiDrawerOpen(false);
    if (mode === 'bi') {
      onClearPendingNav?.();
    }
    onScopeChange?.(moduleId, mode);
  };

  const handleSelectKpiMenu = (moduleId: BiModuleId, kpiId: string, category?: string) => {
    setSelectedKpiByModule((prev) => ({ ...prev, [moduleId]: kpiId }));
    if (category) {
      setOpenCategoryByModule((prev) => ({ ...prev, [moduleId]: category }));
    }
    setMobileKpiDrawerOpen(false);
  };

  const getModulePendingInfo = (id: UnifiedBiModuleId) => {
    if (id === 'sales') {
      return {
        count: pendingSummary?.byModule?.sales?.count || 0,
        urgency: pendingSummary?.byModule?.sales?.highestUrgency || null,
      };
    }
    if (id === 'purchasing') {
      return {
        count: pendingSummary?.byModule?.purchasing?.count || 0,
        urgency: pendingSummary?.byModule?.purchasing?.highestUrgency || null,
      };
    }
    return { count: 0, urgency: null };
  };

  if (allowedModules.length === 0) {
    return <AccessDeniedView menuLabel={t('bi.title')} />;
  }

  return (
    <div className="space-y-4">
      {/* Single Unified ERP Live & BI Top Header + Module Navigation Bar */}
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-4 py-3.5 sm:px-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-[var(--accent)]/12 border border-[var(--accent)]/25 text-[var(--accent)] dark:text-[var(--accent-text)] flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
              <PieChart className="w-4 h-4" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <h1 className="font-display text-lg sm:text-xl font-bold text-[var(--text)] leading-tight truncate">
                {tr(
                  'ERP Live & Business Intelligence',
                  'ERP Live & Business Intelligence',
                  'ERP Live・ビジネスインテリジェンス'
                )}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                {headerStatus && (
                  <>
                    {headerStatus}
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>
                  <strong className="font-mono font-semibold text-[var(--text)]">
                    {allowedModules.length}
                  </strong>{' '}
                  {tr('Modul', 'Modules', 'モジュール')}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong className="font-mono font-semibold text-[var(--accent)] dark:text-[var(--accent-text)]">
                    {allRegisteredKpis.length}
                  </strong>{' '}
                  {tr('KPI BI', 'BI KPIs', 'BI指標')}
                </span>
                {liveCapableCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      <strong className="font-mono font-semibold text-[var(--text)]">
                        {liveCapableCount}
                      </strong>{' '}
                      {tr('Data Live', 'Live Modules', 'ライブ連携')}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {headerActions && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">{headerActions}</div>
          )}
        </div>

        {/* Single-Row Module Navigation Bar */}
        <div
          className="pt-2.5 border-t border-[var(--border)] flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          role="tablist"
          aria-label={t('bi.navAria')}
        >
          <button
            type="button"
            role="tab"
            aria-selected={effectiveScope === 'overview'}
            onClick={() => {
              setActiveScope('overview');
              setMobileKpiDrawerOpen(false);
              onClearPendingNav?.();
              onScopeChange?.('overview', 'bi');
            }}
            className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              effectiveScope === 'overview'
                ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)] font-semibold'
                : 'bg-[var(--bg)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)] hover:border-[var(--text-muted)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{t('bi.moduleOverview')}</span>
          </button>

          {allowedModules.map((entry) => {
            const Icon = MODULE_ICONS[entry.id];
            const isSelected = effectiveScope === entry.id;
            const kpiCount = entry.canViewBi && entry.biModule ? entry.biModule.kpiMenus.length : 0;
            const pendingInfo = getModulePendingInfo(entry.id);

            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => handleOpenModule(entry.id)}
                className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isSelected
                    ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)] font-semibold'
                    : 'bg-[var(--bg)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)] hover:border-[var(--text-muted)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{getModuleName(entry.id, entry.biModule)}</span>
                {kpiCount > 0 && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      isSelected ? 'opacity-85' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    ({kpiCount})
                  </span>
                )}
                {pendingInfo.count > 0 && (
                  <PendingCountBadge count={pendingInfo.count} urgency={pendingInfo.urgency} />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Content Area: Overview Directory vs Unified Module Workspace (BI Analytics + Live ERP Data) */}
      {effectiveScope === 'overview' || !activeEntry ? (
        <div className="space-y-5">
          {/* Global BI KPI Quick Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[var(--text)]">
                {tr(
                  'Direktori Modul ERP & Business Intelligence',
                  'ERP & Business Intelligence Module Directory',
                  'ERP・ビジネスインテリジェンス モジュール一覧'
                )}
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {tr(
                  'Pilih modul untuk membuka grafik Analitik KPI atau langsung masuk ke Data Transaksi Live.',
                  'Select any module to explore KPI Analytics charts or jump straight into Live ERP transactions.',
                  '各モジュールのKPI分析グラフまたはライブ取引データに直接アクセスできます。'
                )}
              </p>
            </div>

            {allRegisteredKpis.length > 0 && (
              <div className="relative w-full sm:w-72 shrink-0">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder={t('bi.searchPlaceholder')}
                  className="w-full pl-9 pr-8 py-2 text-xs rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                />
                {globalSearch && (
                  <button
                    type="button"
                    onClick={() => setGlobalSearch('')}
                    aria-label={t('common.clearSearch')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Search Results Drawer when user searches globally */}
          {globalSearch.trim() !== '' && (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>
                  {t('bi.searchResultsFor')}{' '}
                  <strong className="text-[var(--text)]">"{globalSearch}"</strong>
                </span>
                <span className="font-mono tabular-nums">{filteredGlobalKpis.length} KPI</span>
              </div>
              {filteredGlobalKpis.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-2">{t('bi.noSearchMatch')}</p>
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {filteredGlobalKpis.map(({ module, kpi }) => (
                    <button
                      key={`${module.id}-${kpi.id}`}
                      type="button"
                      onClick={() => handleOpenModule(module.id, { kpiId: kpi.id, viewMode: 'bi' })}
                      className="w-full py-2.5 px-2 text-left flex items-center justify-between gap-3 hover:bg-[var(--bg)] rounded-lg transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text)]">
                          {formatKpiCode(kpi)}. {kpi.title}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {getModuleName(module.id, module)} · {getCategoryLabel(kpi.category)} ·{' '}
                          {translateChartTypeLabel(kpi.chartTypeLabel, locale)}
                        </div>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--accent)] dark:text-[var(--accent-text)] shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Unified 6-Module Directory Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {allowedModules.map((entry) => {
              const Icon = MODULE_ICONS[entry.id];
              const kpis = entry.canViewBi && entry.biModule ? entry.biModule.kpiMenus : [];
              const kpiCount = kpis.length;
              const pendingInfo = getModulePendingInfo(entry.id);

              return (
                <div
                  key={entry.id}
                  className="bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)]/60 rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="w-9 h-9 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--accent)] dark:text-[var(--accent-text)] flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                        {pendingInfo.count > 0 && (
                          <PendingCountBadge
                            count={pendingInfo.count}
                            urgency={pendingInfo.urgency}
                          />
                        )}
                        <span>
                          {kpiCount > 0 && entry.canViewLive
                            ? `${kpiCount} KPI · Live`
                            : kpiCount > 0
                              ? `${kpiCount} KPI`
                              : 'ERP Live'}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <h4 className="font-display text-base font-bold text-[var(--text)]">
                        {getModuleName(entry.id, entry.biModule)}
                      </h4>
                      <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                        {getModuleDescription(entry.id, entry.biModule)}
                      </p>
                    </div>

                    {/* Direct 1-click Live Data preview row when module supports Live ERP data */}
                    {entry.canViewLive && entry.hasLiveView && (
                      <button
                        type="button"
                        onClick={() => handleOpenModule(entry.id, { viewMode: 'live' })}
                        className="w-full px-3 py-2 rounded-lg text-left bg-[var(--bg)] border border-[var(--border)] hover:border-[var(--accent)] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                            <Database className="w-3.5 h-3.5 text-[var(--accent)] dark:text-[var(--accent-text)] shrink-0" />
                            <span className="truncate">{getLiveTabLabel(entry.id)}</span>
                          </div>
                          <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                            {getLiveShortDesc(entry.id)}
                          </p>
                        </div>
                        <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      </button>
                    )}

                    {/* Direct 1-click KPI Quick List inside modules with BI KPIs */}
                    {kpiCount > 0 && (
                      <div className="pt-2 border-t border-[var(--border)] space-y-1">
                        {kpis.slice(0, 3).map((kpi) => (
                          <button
                            key={kpi.id}
                            type="button"
                            onClick={() =>
                              handleOpenModule(entry.id, { kpiId: kpi.id, viewMode: 'bi' })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--bg)] hover:text-[var(--accent)] flex items-center justify-between gap-2 transition-colors cursor-pointer"
                          >
                            <span className="truncate">
                              <span className="font-mono text-[11px] text-[var(--text-muted)] mr-1.5">
                                {formatKpiCode(kpi)}.
                              </span>
                              <span className="font-medium">{kpi.title}</span>
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          </button>
                        ))}
                        {kpiCount > 3 && (
                          <p className="px-2.5 text-[11px] text-[var(--text-muted)]">
                            {t('bi.moreDashboards', { count: kpiCount - 3 })}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-2 text-xs">
                    {entry.canViewBi && kpiCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => handleOpenModule(entry.id, { viewMode: 'bi' })}
                        className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] dark:text-[var(--accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <span>{tr('Buka Analitik BI', 'Open BI Analytics', 'BI分析を開く')}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {tr('Data Operasional ERP', 'Live ERP Operations', 'ERPライブデータ')}
                      </span>
                    )}

                    {entry.canViewLive && entry.hasLiveView && (
                      <button
                        type="button"
                        onClick={() => handleOpenModule(entry.id, { viewMode: 'live' })}
                        className="inline-flex items-center gap-1 font-semibold text-[var(--text)] hover:text-[var(--accent)] dark:hover:text-[var(--accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <span>{tr('Buka Data Live', 'Open Live Data', 'ライブを開く')}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* Unified Module Workspace: Breadcrumb + Mode Switcher (Analitik BI | Data Live) + Active Content */
        <div className="space-y-4">
          {/* Context Bar: Breadcrumb + Segmented View Mode Switcher */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* Breadcrumb */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)] min-w-0">
              <button
                type="button"
                onClick={() => {
                  setActiveScope('overview');
                  onScopeChange?.('overview', 'bi');
                }}
                className="inline-flex items-center gap-1 hover:text-[var(--accent)] dark:hover:text-[var(--accent-text)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t('bi.overviewBreadcrumb')}</span>
              </button>
              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              <span className="font-semibold text-[var(--text)] whitespace-nowrap shrink-0">
                {getModuleName(activeEntry.id, activeModule)}
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              {effectiveViewMode === 'live' ? (
                <span className="text-[var(--accent)] dark:text-[var(--accent-text)] font-medium truncate">
                  {getLiveTabLabel(activeEntry.id)}
                </span>
              ) : activeKpiMenu ? (
                <span className="text-[var(--accent)] dark:text-[var(--accent-text)] font-medium truncate">
                  {formatKpiCode(activeKpiMenu)}. {activeKpiMenu.title}
                </span>
              ) : null}
            </div>

            {/* Segmented Mode Switcher: Analitik BI <-> Data Live (shown whenever module supports both) */}
            {activeEntry.canViewBi &&
            activeEntry.hasBiKpis &&
            activeEntry.canViewLive &&
            activeEntry.hasLiveView ? (
              <div
                className="inline-flex items-center gap-1 p-1 bg-[var(--bg)] border border-[var(--border)] rounded-lg shrink-0 self-start md:self-auto"
                role="tablist"
                aria-label={tr(
                  'Mode tampilan modul ERP',
                  'ERP module view mode',
                  'ERPモジュール表示切替'
                )}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveViewMode === 'bi'}
                  onClick={() => handleSwitchViewMode(activeEntry.id, 'bi')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    effectiveViewMode === 'bi'
                      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {tr('Analitik BI', 'BI Analytics', 'BI分析')}
                    {activeModule ? ` (${activeModule.kpiMenus.length})` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveViewMode === 'live'}
                  onClick={() => handleSwitchViewMode(activeEntry.id, 'live')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    effectiveViewMode === 'live'
                      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <Database className="w-3.5 h-3.5 shrink-0" />
                  <span>{getLiveTabLabel(activeEntry.id)}</span>
                  {(() => {
                    const p = getModulePendingInfo(activeEntry.id);
                    return p.count > 0 ? (
                      <PendingCountBadge count={p.count} urgency={p.urgency} />
                    ) : null;
                  })()}
                </button>
              </div>
            ) : (
              <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                {effectiveViewMode === 'live'
                  ? getLiveShortDesc(activeEntry.id)
                  : activeModule
                    ? t('bi.kpiDashboardsCount', { count: activeModule.kpiMenus.length })
                    : ''}
              </span>
            )}
          </div>

          {/* Active Workspace Canvas: Live Operational ERP Panel vs BI KPI Master-Detail */}
          {effectiveViewMode === 'live' ? (
            <div className="min-w-0">
              {activeEntry.id === 'accounting' ? (
                <ErpFinancePanel
                  idToken={idToken}
                  onAskAiQuestion={onAskAiQuestion}
                  onDownloadBridge={onDownloadBridge}
                />
              ) : activeEntry.id === 'sales' ? (
                <ErpSalesPanel
                  idToken={idToken}
                  user={user}
                  onAskAiQuestion={onAskAiQuestion}
                  onDownloadBridge={onDownloadBridge}
                  onInspectErp={onInspectErp}
                  pendingSummary={pendingSummary}
                  pendingNavTarget={pendingNavTarget}
                  onClearPendingNav={onClearPendingNav}
                />
              ) : activeEntry.id === 'purchasing' ? (
                <ErpPurchasingPanel
                  idToken={idToken}
                  onAskAiQuestion={onAskAiQuestion}
                  onDownloadBridge={onDownloadBridge}
                  onInspectErp={onInspectErp}
                  pendingSummary={pendingSummary}
                  pendingNavTarget={pendingNavTarget}
                  onClearPendingNav={onClearPendingNav}
                />
              ) : activeEntry.id === 'assets' ? (
                <ErpAssetsPanel
                  idToken={idToken}
                  onAskAiQuestion={onAskAiQuestion}
                  onDownloadBridge={onDownloadBridge}
                />
              ) : activeEntry.id === 'inventory' && renderInventoryLive ? (
                renderInventoryLive({
                  onOpenFinanceValuation: () =>
                    handleOpenModule('accounting', { viewMode: 'live' }),
                })
              ) : (
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-8 text-center text-xs text-[var(--text-muted)]">
                  {tr(
                    'Tampilan data live tidak tersedia untuk modul ini.',
                    'Live data view is not available for this module.',
                    'このモジュールではライブデータ表示を利用できません。'
                  )}
                </div>
              )}
            </div>
          ) : activeModule && activeModule.kpiMenus.length > 0 && activeKpiMenu ? (
            <div className="flex flex-col lg:flex-row gap-5 items-start">
              {/* Mobile / Tablet Compact KPI Switcher */}
              <div className="w-full lg:hidden bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setMobileKpiDrawerOpen((prev) => !prev)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Menu className="w-4 h-4 text-[var(--accent)] dark:text-[var(--accent-text)] shrink-0" />
                    <div className="min-w-0">
                      <span className="block text-[11px] text-[var(--text-muted)]">
                        {t('bi.moduleKpiMenu', {
                          module: getModuleName(activeModule.id, activeModule),
                          count: activeModule.kpiMenus.length,
                        })}
                      </span>
                      <span className="block text-xs font-semibold text-[var(--text)] truncate">
                        {formatKpiCode(activeKpiMenu)}. {activeKpiMenu.title}
                      </span>
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${
                      mobileKpiDrawerOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {mobileKpiDrawerOpen && (
                  <div className="px-3 pb-3 pt-2 border-t border-[var(--border)] space-y-3">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={moduleKpiSearch}
                        onChange={(e) => setModuleKpiSearch(e.target.value)}
                        placeholder={t('bi.searchModuleKpiPlaceholder', {
                          module: getModuleName(activeModule.id, activeModule),
                        })}
                        className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                    <div className="divide-y divide-[var(--border)]/70 max-h-80 overflow-y-auto">
                      {groupedModuleKpis.map((group) => {
                        const isExpanded =
                          isSearchingModuleKpi || activeOpenCategory === group.category;
                        const hasActiveChild = group.items.some((k) => k.id === activeKpiMenu.id);
                        return (
                          <div key={group.category} className="py-1.5 first:pt-0 last:pb-0">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => handleToggleCategory(activeModule.id, group.category)}
                              className="w-full px-2 py-2 rounded-lg flex items-center justify-between gap-2 text-left hover:bg-[var(--bg)] transition-colors cursor-pointer"
                            >
                              <span
                                className={`text-xs font-semibold truncate ${
                                  isExpanded || hasActiveChild
                                    ? 'text-[var(--accent)] dark:text-[var(--accent-text)]'
                                    : 'text-[var(--text)]'
                                }`}
                              >
                                {getCategoryLabel(group.category)}
                              </span>
                              <span className="inline-flex items-center gap-1.5 shrink-0">
                                <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                                  {group.items.length}
                                </span>
                                <ChevronDown
                                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                    isExpanded
                                      ? 'rotate-180 text-[var(--accent)] dark:text-[var(--accent-text)]'
                                      : 'text-[var(--text-muted)]'
                                  }`}
                                />
                              </span>
                            </button>

                            {isExpanded && (
                              <div className="mt-1 space-y-0.5 pl-1">
                                {group.items.map((kpi) => {
                                  const isActive = kpi.id === activeKpiMenu.id;
                                  return (
                                    <button
                                      key={kpi.id}
                                      type="button"
                                      onClick={() =>
                                        handleSelectKpiMenu(activeModule.id, kpi.id, group.category)
                                      }
                                      className={`w-full px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer flex items-start gap-2 ${
                                        isActive
                                          ? 'bg-[var(--accent)]/12 text-[var(--accent)] dark:bg-[#108486]/16 dark:text-[var(--accent-text)]'
                                          : 'text-[var(--text)] hover:bg-[var(--bg)]'
                                      }`}
                                    >
                                      <span className="font-mono text-[11px] tabular-nums opacity-75 pt-0.5 shrink-0">
                                        {formatKpiCode(kpi)}
                                      </span>
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold truncate">
                                          {kpi.title}
                                        </div>
                                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                                          {translateChartTypeLabel(kpi.chartTypeLabel, locale)}
                                        </div>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Desktop Scalable Left KPI Directory Rail */}
              <aside
                aria-label={`${t('bi.kpiListTitle')} ${getModuleName(activeModule.id, activeModule)}`}
                className="hidden lg:flex flex-col w-64 xl:w-72 shrink-0 bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden lg:sticky lg:top-4"
              >
                <div className="p-3.5 border-b border-[var(--border)] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text)]">
                      {t('bi.kpiListTitle')}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {t('bi.activeCount', { count: activeModule.kpiMenus.length })}
                    </span>
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={moduleKpiSearch}
                      onChange={(e) => setModuleKpiSearch(e.target.value)}
                      placeholder={t('bi.searchMenuKpi')}
                      className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    {moduleKpiSearch && (
                      <button
                        type="button"
                        onClick={() => setModuleKpiSearch('')}
                        aria-label={t('bi.clearMenuFilter')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                <nav className="p-2 divide-y divide-[var(--border)]/70 max-h-[calc(100vh-220px)] overflow-y-auto">
                  {groupedModuleKpis.length === 0 ? (
                    <p className="px-2.5 py-4 text-xs text-[var(--text-muted)] text-center">
                      {t('bi.noKpiMatch')}
                    </p>
                  ) : (
                    groupedModuleKpis.map((group) => {
                      const isExpanded =
                        isSearchingModuleKpi || activeOpenCategory === group.category;
                      const hasActiveChild = group.items.some((k) => k.id === activeKpiMenu.id);
                      return (
                        <div key={group.category} className="py-1.5 first:pt-0 last:pb-0">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => handleToggleCategory(activeModule.id, group.category)}
                            className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                              isExpanded
                                ? 'bg-[var(--bg)]/80 text-[var(--accent)] dark:text-[var(--accent-text)]'
                                : 'text-[var(--text)] hover:bg-[var(--bg)]'
                            }`}
                          >
                            <span
                              className={`text-xs font-semibold truncate ${
                                isExpanded || hasActiveChild
                                  ? 'text-[var(--accent)] dark:text-[var(--accent-text)]'
                                  : 'text-[var(--text)]'
                              }`}
                            >
                              {getCategoryLabel(group.category)}
                            </span>
                            <span className="inline-flex items-center gap-1.5 shrink-0">
                              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                                {group.items.length}
                              </span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                  isExpanded
                                    ? 'rotate-180 text-[var(--accent)] dark:text-[var(--accent-text)]'
                                    : 'text-[var(--text-muted)]'
                                }`}
                              />
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="mt-1 space-y-0.5 pl-1">
                              {group.items.map((kpi) => {
                                const isActive = kpi.id === activeKpiMenu.id;
                                return (
                                  <button
                                    key={kpi.id}
                                    type="button"
                                    onClick={() =>
                                      handleSelectKpiMenu(activeModule.id, kpi.id, group.category)
                                    }
                                    className={`w-full px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer flex items-start gap-2.5 ${
                                      isActive
                                        ? 'bg-[var(--accent)]/12 text-[var(--accent)] dark:bg-[#108486]/16 dark:text-[var(--accent-text)]'
                                        : 'text-[var(--text)] hover:bg-[var(--bg)]'
                                    }`}
                                  >
                                    <span
                                      className={`font-mono text-[11px] tabular-nums pt-0.5 shrink-0 w-7 ${
                                        isActive
                                          ? 'text-[var(--accent)] dark:text-[var(--accent-text)] font-bold'
                                          : 'text-[var(--text-muted)]'
                                      }`}
                                    >
                                      {formatKpiCode(kpi)}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div className="text-xs font-semibold leading-snug truncate">
                                        {kpi.title}
                                      </div>
                                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                        {translateChartTypeLabel(kpi.chartTypeLabel, locale)}
                                      </div>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </nav>
              </aside>

              {/* Main Right Dashboard Canvas */}
              <div className="flex-1 min-w-0 w-full">
                <BiChartActionsProvider
                  value={{
                    pinnedCharts,
                    onPinChart,
                    onOpenDashboard,
                    sourceModuleLabel: `Business Intelligence · ${getModuleName(activeModule.id, activeModule)} · ${activeKpiMenu.title}`,
                  }}
                >
                  {activeKpiMenu.render({ idToken, onDownloadBridge })}
                </BiChartActionsProvider>
              </div>
            </div>
          ) : (
            /* Clean Empty Module Workspace */
            <div className="bg-[var(--surface)] border border-dashed border-[var(--border)] rounded-xl p-8 sm:p-10">
              <div className="max-w-2xl mx-auto text-center space-y-4">
                <div className="w-12 h-12 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[var(--accent)] flex items-center justify-center mx-auto">
                  <PieChart className="w-6 h-6" />
                </div>

                <div className="space-y-1.5">
                  <h4 className="font-display text-base font-bold text-[var(--text)]">
                    {t('bi.emptyModuleTitle', {
                      module: getModuleName(activeEntry.id, activeModule),
                    })}
                  </h4>
                  <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
                    {t('bi.emptyModuleDesc', {
                      module: getModuleName(activeEntry.id, activeModule),
                    })}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
