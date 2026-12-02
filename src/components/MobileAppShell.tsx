import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Boxes,
  Building2,
  Check,
  ChevronRight,
  FileDown,
  KeyRound,
  Landmark,
  LayoutGrid,
  LogOut,
  Moon,
  PieChart,
  Search,
  Server,
  ShoppingBag,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import { NaraLogoMark } from './BrandLogo';
import { PendingCountBadge } from './PendingTransactionWidgets';
import { PWAInstallButton } from './PwaUi';
import { useI18n, type LocaleCode } from '../lib/i18n';
import { useTheme } from '../lib/theme';
import {
  formatBadgeCount,
  type PendingUrgencyLevel,
} from '../config/pendingTransactionRules';

const MOBILE_LOCALE_OPTIONS: { code: LocaleCode; shortLabel: string; label: string }[] = [
  { code: 'id', shortLabel: 'ID', label: 'Indonesia' },
  { code: 'en', shortLabel: 'EN', label: 'English' },
  { code: 'ja', shortLabel: 'JP', label: '日本語' },
];

export type MobileNavGroupKey = 'main' | 'erp' | 'governance' | 'admin';

export interface MobileNavItem {
  id: string;
  label: string;
  shortLabel: string;
  description?: string;
  groupKey?: MobileNavGroupKey;
  icon: React.ReactNode;
  badgeCount?: number;
  badgeUrgency?: PendingUrgencyLevel | null;
  highlight?: boolean;
  /** Subtle semantic tint for the native squircle icon tile */
  tone?: 'accent' | 'info' | 'warning' | 'success' | 'neutral';
  /** Keywords to improve instant menu search on mobile */
  keywords?: string;
}

export interface MobileErpQuickModule {
  id: 'bi' | 'finance' | 'sales' | 'purchasing' | 'stock' | 'assets';
  label: string;
  badgeCount?: number;
  badgeUrgency?: PendingUrgencyLevel | null;
}

interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  stickyTop?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const MobileBottomSheet: React.FC<MobileBottomSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
  stickyTop,
  footer,
  children,
}) => {
  const { tr } = useI18n();

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 lg:hidden flex items-end bg-[var(--overlay-bg)] backdrop-blur-[3px] animate-backdrop-in"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[88dvh] flex flex-col rounded-t-[28px] bg-[var(--surface)] border-t border-[var(--border)] shadow-[var(--modal-shadow)] animate-sheet-up pb-safe overflow-hidden"
      >
        {/* Native Drag Handle Affordance */}
        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-9 h-1 rounded-full bg-[var(--border-strong)]/80" />
        </div>

        {/* Clean Native Sheet Header */}
        <div className="px-4 pt-1 pb-3 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-[17px] font-bold tracking-tight text-[var(--text)] truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">{subtitle}</p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Tutup', 'Close', '閉じる')}
              className="w-10 h-10 rounded-full inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] bg-[var(--surface-2)] active:scale-95 transition-transform cursor-pointer"
            >
              <X className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>

        {/* Optional Fixed Top Sub-bar (e.g., Search Field) */}
        {stickyTop && (
          <div className="px-4 pb-3 border-b border-[var(--border)]/80 shrink-0">
            {stickyTop}
          </div>
        )}

        {!stickyTop && <div className="border-b border-[var(--border)]/80 shrink-0" />}

        {/* Scrollable Sheet Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain">{children}</div>

        {/* Optional Pinned Sheet Footer */}
        {footer && (
          <div className="shrink-0 border-t border-[var(--border)]/80 bg-[var(--surface)]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

interface MobileTopBarProps {
  title: string;
  subtitle?: string | null;
  totalNotifCount: number;
  notifUrgency?: PendingUrgencyLevel | null;
  userInitials: string;
  userName: string;
  onLogoClick: () => void;
  onOpenSearch?: () => void;
  onOpenNotifications: () => void;
  onOpenAccount: () => void;
}

export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  title,
  subtitle,
  totalNotifCount,
  notifUrgency,
  userInitials,
  userName,
  onLogoClick,
  onOpenSearch,
  onOpenNotifications,
  onOpenAccount,
}) => {
  const { t, tr } = useI18n();

  return (
    <header className="lg:hidden shrink-0 sticky top-0 z-30 pt-safe bg-[var(--surface)]/92 backdrop-blur-md border-b border-[var(--border)]/80">
      <div className="h-[54px] px-3.5 flex items-center justify-between gap-2">
        {/* Left: App Brand Mark + Current Screen Title */}
        <button
          type="button"
          onClick={onLogoClick}
          className="flex items-center gap-2.5 min-w-0 min-h-[44px] text-left active:opacity-75 transition-opacity cursor-pointer"
        >
          <span className="w-8 h-8 rounded-[10px] bg-[linear-gradient(135deg,#042F42_0%,#0A5E6A_100%)] border border-[#5EEAD4]/25 flex items-center justify-center shrink-0">
            <NaraLogoMark size={18} accentScheme="tosca" />
          </span>
          <div className="min-w-0 leading-tight">
            <h1 className="font-display text-[15px] font-bold text-[var(--text)] truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="text-[11px] font-medium text-[var(--text-muted)] truncate mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
        </button>

        {/* Right: Clean 44px Native Action Buttons (Search + Notifications + Account) */}
        <div className="flex items-center gap-0.5 shrink-0">
          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label={tr('Pencarian cepat', 'Quick search', 'クイック検索')}
              className="w-10 h-11 rounded-full inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] active:scale-95 transition-transform cursor-pointer"
            >
              <Search className="w-[19px] h-[19px]" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label={t('menu.notifications')}
            className="relative w-10 h-11 rounded-full inline-flex items-center justify-center text-[var(--text)] hover:bg-[var(--surface-2)] active:scale-95 transition-transform cursor-pointer"
          >
            <Bell className="w-[19px] h-[19px]" />
            {totalNotifCount > 0 && (
              <span
                className={`absolute top-1.5 right-0.5 min-w-[17px] h-[17px] px-1 rounded-full font-mono tabular-nums text-[9px] font-bold flex items-center justify-center ring-2 ring-[var(--surface)] ${
                  notifUrgency === 'overdue'
                    ? 'bg-[var(--danger)] text-[var(--on-danger)]'
                    : 'bg-[var(--accent)] text-[var(--on-accent)]'
                }`}
              >
                {formatBadgeCount(totalNotifCount)}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenAccount}
            aria-label={`${t('menu.profile')} — ${userName}`}
            className="w-10 h-11 rounded-full inline-flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
          >
            <span className="w-8 h-8 rounded-full bg-[var(--accent)] text-[var(--on-accent)] text-[11px] font-bold flex items-center justify-center ring-2 ring-[var(--border)]">
              {userInitials}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
};

interface MobileBottomNavProps {
  tabs: MobileNavItem[];
  activeView: string;
  isMoreActive: boolean;
  moreBadgeCount: number;
  moreBadgeUrgency?: PendingUrgencyLevel | null;
  onSelectTab: (viewId: string) => void;
  onOpenMore: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  tabs,
  activeView,
  isMoreActive,
  moreBadgeCount,
  moreBadgeUrgency,
  onSelectTab,
  onOpenMore,
}) => {
  const { tr } = useI18n();

  return (
    <nav
      aria-label={tr(
        'Navigasi utama mobile',
        'Mobile primary navigation',
        'モバイルメインナビゲーション'
      )}
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe bg-[var(--surface)]/95 backdrop-blur-xl border-t border-[var(--border)]/85 shadow-[0_-2px_16px_rgba(4,29,38,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.4)]"
    >
      <div className="h-[58px] px-1.5 max-w-lg mx-auto grid grid-flow-col auto-cols-fr items-center">
        {tabs.map((tab) => {
          const isActive = activeView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-[52px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl active:scale-95 transition-transform cursor-pointer ${
                isActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
              }`}
            >
              {/* Material 3 / Native Pill Active Container behind icon */}
              <span
                className={`relative inline-flex items-center justify-center w-12 h-7 rounded-full transition-colors ${
                  isActive
                    ? tab.highlight
                      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                      : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : tab.highlight
                      ? 'bg-[var(--surface-2)] text-[var(--accent-text)]'
                      : 'bg-transparent'
                }`}
              >
                {tab.icon}
                {Boolean(tab.badgeCount && tab.badgeCount > 0) && (
                  <span
                    className={`absolute -top-1 right-1 min-w-[16px] h-[16px] px-1 rounded-full font-mono tabular-nums text-[9px] font-bold flex items-center justify-center leading-none ring-2 ring-[var(--surface)] ${
                      tab.badgeUrgency === 'overdue'
                        ? 'bg-[var(--danger)] text-[var(--on-danger)]'
                        : tab.badgeUrgency === 'warning'
                          ? 'bg-[#D97706] text-white'
                          : 'bg-[var(--accent)] text-[var(--on-accent)]'
                    }`}
                  >
                    {formatBadgeCount(tab.badgeCount || 0)}
                  </span>
                )}
              </span>

              <span
                className={`text-[10px] leading-tight truncate max-w-[68px] ${
                  isActive ? 'font-bold text-[var(--accent-text)]' : 'font-medium'
                }`}
              >
                {tab.shortLabel}
              </span>
            </button>
          );
        })}

        {/* Last tab: App Menu Launcher */}
        <button
          type="button"
          onClick={onOpenMore}
          aria-expanded={isMoreActive}
          className={`relative h-[52px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl active:scale-95 transition-transform cursor-pointer ${
            isMoreActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <span
            className={`relative inline-flex items-center justify-center w-12 h-7 rounded-full transition-colors ${
              isMoreActive ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'bg-transparent'
            }`}
          >
            <LayoutGrid className="w-[19px] h-[19px]" />
            {moreBadgeCount > 0 && (
              <span
                className={`absolute -top-1 right-1 min-w-[16px] h-[16px] px-1 rounded-full font-mono tabular-nums text-[9px] font-bold flex items-center justify-center leading-none ring-2 ring-[var(--surface)] ${
                  moreBadgeUrgency === 'overdue'
                    ? 'bg-[var(--danger)] text-[var(--on-danger)]'
                    : 'bg-[var(--accent)] text-[var(--on-accent)]'
                }`}
              >
                {formatBadgeCount(moreBadgeCount)}
              </span>
            )}
          </span>
          <span
            className={`text-[10px] leading-tight truncate max-w-[68px] ${
              isMoreActive ? 'font-bold text-[var(--accent-text)]' : 'font-medium'
            }`}
          >
            {tr('Menu', 'Menu', 'メニュー')}
          </span>
        </button>
      </div>
    </nav>
  );
};

function getSquircleToneClass(tone: MobileNavItem['tone'], isActive: boolean): string {
  if (isActive) {
    return 'bg-[var(--accent)] text-[var(--on-accent)] shadow-[0_6px_14px_rgba(13,118,120,0.24)] dark:shadow-[0_6px_16px_rgba(0,0,0,0.45)]';
  }
  switch (tone) {
    case 'info':
      return 'bg-[var(--info-soft)] text-[var(--info)]';
    case 'warning':
      return 'bg-[var(--warning-soft)] text-[var(--warning)]';
    case 'success':
      return 'bg-[var(--success-soft)] text-[var(--success)]';
    case 'accent':
      return 'bg-[var(--accent-soft)] text-[var(--accent-text)]';
    default:
      return 'bg-[var(--surface-2)] text-[var(--text)]';
  }
}

function getErpQuickIcon(id: MobileErpQuickModule['id']): React.ReactNode {
  switch (id) {
    case 'finance':
      return <Landmark className="w-3.5 h-3.5 shrink-0" />;
    case 'sales':
      return <TrendingUp className="w-3.5 h-3.5 shrink-0" />;
    case 'purchasing':
      return <ShoppingBag className="w-3.5 h-3.5 shrink-0" />;
    case 'stock':
      return <Boxes className="w-3.5 h-3.5 shrink-0" />;
    case 'assets':
      return <Building2 className="w-3.5 h-3.5 shrink-0" />;
    default:
      return <PieChart className="w-3.5 h-3.5 shrink-0" />;
  }
}

interface MobileAppMenuSheetProps {
  open: boolean;
  onClose: () => void;
  activeView: string;
  activeErpModule?: string;
  allItems: MobileNavItem[];
  canViewErp?: boolean;
  erpQuickModules?: MobileErpQuickModule[];
  erpPendingCount?: number;
  erpPendingUrgency?: PendingUrgencyLevel | null;
  erpPendingLoading?: boolean;
  onSelectView: (viewId: string) => void;
  onSelectErpModule?: (moduleId: MobileErpQuickModule['id']) => void;
  onOpenGlobalSearch?: () => void;
}

export const MobileAppMenuSheet: React.FC<MobileAppMenuSheetProps> = ({
  open,
  onClose,
  activeView,
  activeErpModule,
  allItems,
  canViewErp = false,
  erpQuickModules = [],
  erpPendingCount = 0,
  erpPendingUrgency = null,
  erpPendingLoading = false,
  onSelectView,
  onSelectErpModule,
  onOpenGlobalSearch,
}) => {
  const { locale, setLocale, tr, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const [menuQuery, setMenuQuery] = useState('');

  useEffect(() => {
    if (!open) setMenuQuery('');
  }, [open]);

  const normalizedQuery = menuQuery.trim().toLowerCase();

  // Exclude duplicate `erp-stock` tile when featured ERP Live & BI card is rendered at top
  const nonErpItems = useMemo(
    () => (canViewErp ? allItems.filter((item) => item.id !== 'erp-stock') : allItems),
    [allItems, canViewErp]
  );

  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return nonErpItems;
    return nonErpItems.filter((item) => {
      const hay = `${item.label} ${item.shortLabel} ${item.description || ''} ${item.keywords || ''}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [nonErpItems, normalizedQuery]);

  const filteredErpModules = useMemo(() => {
    if (!canViewErp) return [];
    if (!normalizedQuery) return erpQuickModules;
    const erpBaseMatches =
      'erp live bi analitik keuangan penjualan pembelian stok aset produksi'.includes(
        normalizedQuery
      );
    if (erpBaseMatches) return erpQuickModules;
    return erpQuickModules.filter((m) => m.label.toLowerCase().includes(normalizedQuery));
  }, [canViewErp, erpQuickModules, normalizedQuery]);

  const showErpSection =
    canViewErp &&
    (!normalizedQuery ||
      filteredErpModules.length > 0 ||
      'erp live bi business intelligence'.includes(normalizedQuery));

  // Separate daily workspace modules (4-col native squircle launcher) from admin settings (native grouped list)
  const launcherItems = useMemo(
    () => filteredItems.filter((item) => item.groupKey !== 'admin'),
    [filteredItems]
  );
  const adminItems = useMemo(
    () => filteredItems.filter((item) => item.groupKey === 'admin'),
    [filteredItems]
  );

  const hasAnyResult = showErpSection || launcherItems.length > 0 || adminItems.length > 0;

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      title={tr('Menu Aplikasi', 'App Menu', 'アプリメニュー')}
      headerRight={
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isDark ? t('theme.light') : t('theme.dark')}
          title={isDark ? t('theme.light') : t('theme.dark')}
          className="w-10 h-10 rounded-full inline-flex items-center justify-center text-[var(--accent-text)] bg-[var(--surface-2)] active:scale-95 transition-transform cursor-pointer"
        >
          {isDark ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
        </button>
      }
      stickyTop={
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={menuQuery}
            onChange={(e) => setMenuQuery(e.target.value)}
            placeholder={tr(
              'Cari menu, modul ERP, atau pengaturan...',
              'Search menu, ERP module, or settings...',
              'メニュー・ERP・設定を検索...'
            )}
            className="w-full h-10 pl-10 pr-9 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
          {menuQuery && (
            <button
              type="button"
              onClick={() => setMenuQuery('')}
              aria-label={tr('Hapus pencarian', 'Clear search', '検索をクリア')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      }
      footer={
        <div className="px-4 py-3 flex items-center justify-between gap-2.5">
          {/* Compact 3-way Language Switcher */}
          <div className="flex-1 grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--surface-2)]">
            {MOBILE_LOCALE_OPTIONS.map((opt) => {
              const active = locale === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setLocale(opt.code)}
                  className={`h-8 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    active
                      ? 'bg-[var(--surface)] text-[var(--accent-text)] shadow-xs'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              );
            })}
          </div>

          {onOpenGlobalSearch && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGlobalSearch();
              }}
              className="h-10 px-3.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-transform shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" />
              <span>{tr('Cari Data', 'Search Data', 'データ検索')}</span>
            </button>
          )}
        </div>
      }
    >
      <div className="px-4 py-4 space-y-5">
        {/* PWA Install Prompt Card (only visible if installable & not searching) */}
        {!normalizedQuery && <PWAInstallButton variant="card" onActionComplete={onClose} />}

        {/* Featured ERP Live & BI Hub + Direct 1-Tap Sub-module Shortcuts (No Duplicate!) */}
        {showErpSection && (
          <section className="space-y-2.5">
            <div
              className={`rounded-2xl overflow-hidden transition-colors ${
                activeView === 'erp-stock'
                  ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/40'
                  : 'bg-[var(--surface-2)]/75'
              }`}
            >
              {/* Primary ERP Hub Header Tap Area */}
              <button
                type="button"
                onClick={() => {
                  onSelectView('erp-stock');
                  onClose();
                }}
                className="w-full px-3.5 py-3 text-left flex items-center justify-between gap-3 active:opacity-80 transition-opacity cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0 ${
                      activeView === 'erp-stock'
                        ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[linear-gradient(135deg,#042F42_0%,#0D7678_100%)] text-white'
                    }`}
                  >
                    <PieChart className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[14px] font-bold text-[var(--text)] truncate">
                      {tr('ERP Live & BI', 'ERP Live & BI', 'ERP Live・BI')}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {tr(
                        'Analitik KPI & transaksi live terpadu',
                        'Unified KPI analytics & live ERP data',
                        '統合KPI分析・ライブ取引データ'
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(erpPendingCount > 0 || erpPendingLoading) && (
                    <PendingCountBadge
                      count={erpPendingCount}
                      urgency={erpPendingUrgency}
                      loading={erpPendingLoading}
                    />
                  )}
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                </div>
              </button>

              {/* 1-Tap Horizontal Quick-Jump Chips for ERP Modules */}
              {filteredErpModules.length > 0 && onSelectErpModule && (
                <div className="px-3 pb-3 pt-0.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {filteredErpModules.map((mod) => {
                    const isModActive =
                      activeView === 'erp-stock' && activeErpModule === mod.id;
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => {
                          onSelectErpModule(mod.id);
                          onClose();
                        }}
                        className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-all cursor-pointer ${
                          isModActive
                            ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                            : 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)]/70'
                        }`}
                      >
                        {getErpQuickIcon(mod.id)}
                        <span>{mod.label}</span>
                        {Boolean(mod.badgeCount && mod.badgeCount > 0) && (
                          <span
                            className={`font-mono tabular-nums text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none ${
                              isModActive
                                ? 'bg-white/20 text-white'
                                : mod.badgeUrgency === 'overdue'
                                  ? 'bg-[var(--danger)] text-[var(--on-danger)]'
                                  : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            }`}
                          >
                            {formatBadgeCount(mod.badgeCount || 0)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Section 1: Native 4-Column Borderless Squircle App Launcher (Daily Workspace) */}
        {launcherItems.length > 0 && (
          <section className="space-y-3">
            <h3 className="px-1 text-[12px] font-semibold text-[var(--text-muted)]">
              {tr('Ruang Kerja', 'Workspace', 'ワークスペース')}
            </h3>
            <div className="grid grid-cols-4 gap-x-2 gap-y-3.5">
              {launcherItems.map((item) => {
                const isActive = activeView === item.id;
                const showBadge = Boolean(item.badgeCount && item.badgeCount > 0);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectView(item.id);
                      onClose();
                    }}
                    className="group min-h-[76px] flex flex-col items-center justify-start gap-1.5 py-1 rounded-2xl active:scale-95 transition-transform cursor-pointer"
                  >
                    <span
                      className={`relative w-[52px] h-[52px] rounded-[16px] flex items-center justify-center transition-all ${getSquircleToneClass(
                        item.tone,
                        isActive
                      )}`}
                    >
                      <span className="[&>svg]:w-[22px] [&>svg]:h-[22px]">{item.icon}</span>
                      {showBadge && (
                        <span
                          className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full font-mono tabular-nums text-[9px] font-bold flex items-center justify-center leading-none ring-2 ring-[var(--surface)] ${
                            item.badgeUrgency === 'overdue'
                              ? 'bg-[var(--danger)] text-[var(--on-danger)]'
                              : item.badgeUrgency === 'warning'
                                ? 'bg-[#D97706] text-white'
                                : 'bg-[var(--accent)] text-[var(--on-accent)]'
                          }`}
                        >
                          {formatBadgeCount(item.badgeCount || 0)}
                        </span>
                      )}
                    </span>
                    <span
                      className={`text-[11px] leading-tight text-center line-clamp-1 max-w-full px-0.5 ${
                        isActive
                          ? 'font-bold text-[var(--accent-text)]'
                          : 'font-medium text-[var(--text)]'
                      }`}
                    >
                      {item.shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Section 2: Native Inset Grouped List for Administration & System */}
        {adminItems.length > 0 && (
          <section className="space-y-2">
            <h3 className="px-1 text-[12px] font-semibold text-[var(--text-muted)]">
              {tr('Administrasi & Sistem', 'Administration & System', '管理・システム')}
            </h3>
            <div className="rounded-2xl bg-[var(--surface-2)]/65 divide-y divide-[var(--border)]/70 overflow-hidden">
              {adminItems.map((item) => {
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectView(item.id);
                      onClose();
                    }}
                    className={`w-full min-h-[54px] px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors active:bg-[var(--surface-3)]/70 cursor-pointer ${
                      isActive ? 'bg-[var(--accent-soft)]/70' : ''
                    }`}
                  >
                    <span
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        isActive
                          ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                          : 'bg-[var(--surface)] text-[var(--accent-text)]'
                      }`}
                    >
                      {item.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-[13px] truncate ${
                          isActive
                            ? 'font-bold text-[var(--accent-text)]'
                            : 'font-semibold text-[var(--text)]'
                        }`}
                      >
                        {item.label}
                      </div>
                      {item.description && (
                        <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                          {item.description}
                        </div>
                      )}
                    </div>
                    {isActive ? (
                      <Check className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Empty Search State */}
        {!hasAnyResult && (
          <div className="py-10 text-center space-y-2">
            <p className="text-[13px] font-semibold text-[var(--text)]">
              {tr('Menu tidak ditemukan', 'No matching menu found', '一致するメニューがありません')}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {tr(
                'Coba kata kunci lain atau gunakan Pencarian Data di bawah.',
                'Try another keyword or use Search Data below.',
                '別のキーワードを試すか、下のデータ検索をご利用ください。'
              )}
            </p>
          </div>
        )}
      </div>
    </MobileBottomSheet>
  );
};

interface MobileAccountSheetProps {
  open: boolean;
  onClose: () => void;
  userInitials: string;
  displayName: string;
  roleLabel: string;
  divisionLabel: string;
  canChangePassword: boolean;
  onChangePassword: () => void;
  canDownloadAdminManual?: boolean;
  onDownloadUserManual?: () => void;
  onDownloadAdminManual?: () => void;
  onSignOut: () => void;
}

export const MobileAccountSheet: React.FC<MobileAccountSheetProps> = ({
  open,
  onClose,
  userInitials,
  displayName,
  roleLabel,
  divisionLabel,
  canChangePassword,
  onChangePassword,
  canDownloadAdminManual = false,
  onDownloadUserManual,
  onDownloadAdminManual,
  onSignOut,
}) => {
  const { locale, setLocale, tr, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      title={t('menu.profile')}
      subtitle={`${roleLabel} · ${divisionLabel}`}
    >
      <div className="p-4 space-y-4">
        {/* Native User Identity Card */}
        <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-[var(--surface-2)]/75">
          <div className="w-12 h-12 rounded-2xl bg-[var(--accent)] text-[var(--on-accent)] text-base font-bold flex items-center justify-center shrink-0">
            {userInitials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-[15px] font-bold text-[var(--text)] truncate">
              {displayName}
            </p>
            <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
              {roleLabel} · {divisionLabel}
            </p>
          </div>
        </div>

        {/* Install PWA CTA */}
        <PWAInstallButton variant="card" onActionComplete={onClose} />

        {/* Preferences: Inset Grouped List */}
        <div className="rounded-2xl bg-[var(--surface-2)]/65 divide-y divide-[var(--border)]/70 overflow-hidden">
          <div className="px-3.5 py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-semibold text-[var(--text)]">
              {tr('Bahasa', 'Language', '言語')}
            </span>
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--surface)]">
              {MOBILE_LOCALE_OPTIONS.map((opt) => {
                const active = locale === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setLocale(opt.code)}
                    className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-[13px] font-semibold text-[var(--text)] active:bg-[var(--surface-3)]/70 cursor-pointer"
          >
            <span>{tr('Tema Aplikasi', 'App Theme', 'テーマ')}</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-text)]">
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{isDark ? t('theme.dark') : t('theme.light')}</span>
            </span>
          </button>
        </div>

        {/* Guides & Account Actions: Inset Grouped List */}
        {(onDownloadUserManual || (canDownloadAdminManual && onDownloadAdminManual) || canChangePassword) && (
          <div className="rounded-2xl bg-[var(--surface-2)]/65 divide-y divide-[var(--border)]/70 overflow-hidden">
            {onDownloadUserManual && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onDownloadUserManual();
                }}
                className="w-full min-h-[52px] px-3.5 py-2.5 text-[13px] font-semibold text-[var(--text)] flex items-center justify-between gap-3 active:bg-[var(--surface-3)]/70 cursor-pointer"
              >
                <span className="inline-flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-[var(--surface)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                    <FileDown className="w-4 h-4" />
                  </span>
                  <span className="truncate">
                    {tr('Buku Panduan Pengguna (PDF)', 'User Manual (PDF)', '操作マニュアル (PDF)')}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              </button>
            )}

            {canDownloadAdminManual && onDownloadAdminManual && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onDownloadAdminManual();
                }}
                className="w-full min-h-[52px] px-3.5 py-2.5 text-[13px] font-semibold text-[var(--text)] flex items-center justify-between gap-3 active:bg-[var(--surface-3)]/70 cursor-pointer"
              >
                <span className="inline-flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-[var(--surface)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                    <Server className="w-4 h-4" />
                  </span>
                  <span className="truncate">
                    {tr('Panduan Setup & VPS (PDF)', 'Setup & VPS Guide (PDF)', '導入・VPSガイド (PDF)')}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              </button>
            )}

            {canChangePassword && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onChangePassword();
                }}
                className="w-full min-h-[52px] px-3.5 py-2.5 text-[13px] font-semibold text-[var(--text)] flex items-center justify-between gap-3 active:bg-[var(--surface-3)]/70 cursor-pointer"
              >
                <span className="inline-flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-[var(--surface)] text-[var(--text-muted)] flex items-center justify-center shrink-0">
                    <KeyRound className="w-4 h-4" />
                  </span>
                  <span className="truncate">
                    {tr('Ganti Kata Sandi', 'Change Password', 'パスワード変更')}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              </button>
            )}
          </div>
        )}

        {/* Destructive Sign-Out Button */}
        <button
          type="button"
          onClick={() => {
            onClose();
            onSignOut();
          }}
          className="w-full min-h-[48px] px-4 rounded-2xl bg-[var(--danger-soft)] text-[13px] font-semibold text-[var(--danger)] flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>{t('menu.signOut')}</span>
        </button>
      </div>
    </MobileBottomSheet>
  );
};
