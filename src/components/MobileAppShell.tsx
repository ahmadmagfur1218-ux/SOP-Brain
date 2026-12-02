import React, { useEffect } from 'react';
import {
  Bell,
  ChevronRight,
  FileDown,
  KeyRound,
  LayoutGrid,
  LogOut,
  Moon,
  Server,
  Sun,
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
import type { ErpModuleTab } from './ErpStockView';

const MOBILE_LOCALE_OPTIONS: { code: LocaleCode; shortLabel: string }[] = [
  { code: 'id', shortLabel: 'ID' },
  { code: 'en', shortLabel: 'EN' },
  { code: 'ja', shortLabel: 'JP' },
];

export interface MobileNavItem {
  id: string;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
  badgeCount?: number;
  badgeUrgency?: PendingUrgencyLevel | null;
  highlight?: boolean;
}

export interface MobileErpQuickItem {
  id: ErpModuleTab;
  label: string;
  icon: React.ReactNode;
  pendingCount?: number;
  pendingUrgency?: PendingUrgencyLevel | null;
  pendingLoading?: boolean;
}

interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}

export const MobileBottomSheet: React.FC<MobileBottomSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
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
      className="fixed inset-0 z-50 lg:hidden flex items-end bg-[var(--overlay-bg)] backdrop-blur-[2px] animate-backdrop-in"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[86dvh] flex flex-col rounded-t-[24px] bg-[var(--surface)] border-t border-[var(--border)] shadow-[var(--modal-shadow)] animate-sheet-up pb-safe overflow-hidden"
      >
        {/* Native Drag Handle */}
        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-10 h-1 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* Sheet Header */}
        <div className="px-5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-[15px] font-semibold text-[var(--text)] truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">{subtitle}</p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Tutup', 'Close', '閉じる')}
              className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] bg-[var(--surface-2)] active:scale-95 transition-transform cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain">{children}</div>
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
  onOpenNotifications,
  onOpenAccount,
}) => {
  const { t } = useI18n();

  return (
    <header className="lg:hidden shrink-0 sticky top-0 z-30 pt-safe bg-[var(--surface)]/92 backdrop-blur-md border-b border-[var(--border)]">
      <div className="h-14 px-3.5 flex items-center justify-between gap-2">
        {/* Left: App Brand Mark + Current Screen Title */}
        <button
          type="button"
          onClick={onLogoClick}
          className="flex items-center gap-2.5 min-w-0 text-left active:opacity-80 transition-opacity cursor-pointer"
        >
          <span className="w-9 h-9 rounded-xl bg-[linear-gradient(135deg,#042F42_0%,#0A5E6A_100%)] border border-[#5EEAD4]/25 flex items-center justify-center shrink-0 shadow-xs">
            <NaraLogoMark size={20} accentScheme="tosca" />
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

        {/* Right: 2 Clean 44px Native Action Buttons (Notifications + Account) */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label={t('menu.notifications')}
            className="relative w-11 h-11 rounded-full inline-flex items-center justify-center text-[var(--text)] hover:bg-[var(--surface-2)] active:scale-95 transition-transform cursor-pointer"
          >
            <Bell className="w-5 h-5" />
            {totalNotifCount > 0 && (
              <span
                className={`absolute top-1.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full font-mono tabular-nums text-[10px] font-bold flex items-center justify-center ring-2 ring-[var(--surface)] ${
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
            className="w-11 h-11 rounded-full inline-flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
          >
            <span className="w-8 h-8 rounded-full bg-[var(--accent)] text-[var(--on-accent)] text-xs font-bold flex items-center justify-center shadow-xs ring-2 ring-[var(--border)]">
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
  onSelectTab: (viewId: string) => void;
  onOpenMore: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  tabs,
  activeView,
  isMoreActive,
  moreBadgeCount,
  onSelectTab,
  onOpenMore,
}) => {
  const { tr } = useI18n();

  return (
    <nav
      aria-label={tr('Navigasi utama mobile', 'Mobile primary navigation', 'モバイルメインナビゲーション')}
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe bg-[var(--surface)]/95 backdrop-blur-xl border-t border-[var(--border)] shadow-[0_-4px_20px_rgba(4,29,38,0.08)] dark:shadow-[0_-4px_24px_rgba(0,0,0,0.45)]"
    >
      <div className="h-[60px] px-1.5 max-w-lg mx-auto grid grid-flow-col auto-cols-fr items-center">
        {tabs.map((tab) => {
          const isActive = activeView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-[52px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl active:scale-95 transition-all cursor-pointer ${
                isActive
                  ? 'text-[var(--accent-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {/* Active top bar accent */}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 w-7 h-[3px] rounded-full bg-[var(--accent)]"
                />
              )}

              <span
                className={`relative inline-flex items-center justify-center transition-colors ${
                  tab.highlight
                    ? isActive
                      ? 'w-9 h-7 rounded-xl bg-[var(--accent)] text-[var(--on-accent)] shadow-xs'
                      : 'w-9 h-7 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'w-7 h-6'
                }`}
              >
                {tab.icon}
                {Boolean(tab.badgeCount && tab.badgeCount > 0) && (
                  <span
                    className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full font-mono tabular-nums text-[9px] font-bold flex items-center justify-center leading-none ring-2 ring-[var(--surface)] ${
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

        {/* Last tab: App Menu / More */}
        <button
          type="button"
          onClick={onOpenMore}
          aria-expanded={isMoreActive}
          className={`relative h-[52px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl active:scale-95 transition-all cursor-pointer ${
            isMoreActive
              ? 'text-[var(--accent-text)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          {isMoreActive && (
            <span
              aria-hidden="true"
              className="absolute top-0.5 w-7 h-[3px] rounded-full bg-[var(--accent)]"
            />
          )}
          <span className="relative inline-flex items-center justify-center w-7 h-6">
            <LayoutGrid className="w-[20px] h-[20px]" />
            {moreBadgeCount > 0 && (
              <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full font-mono tabular-nums text-[9px] font-bold flex items-center justify-center leading-none bg-[var(--accent)] text-[var(--on-accent)] ring-2 ring-[var(--surface)]">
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

interface MobileAppMenuSheetProps {
  open: boolean;
  onClose: () => void;
  activeView: string;
  activeErpModule: ErpModuleTab;
  allItems: MobileNavItem[];
  erpSubItems: MobileErpQuickItem[];
  onSelectView: (viewId: string) => void;
  onSelectErpModule: (mod: ErpModuleTab) => void;
}

export const MobileAppMenuSheet: React.FC<MobileAppMenuSheetProps> = ({
  open,
  onClose,
  activeView,
  activeErpModule,
  allItems,
  erpSubItems,
  onSelectView,
  onSelectErpModule,
}) => {
  const { locale, setLocale, tr, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      title={tr('Semua Menu NARA AI', 'All NARA AI Menus', 'NARA AI メニュー一覧')}
      subtitle={tr(
        'Pilih modul kerja, ERP Live, atau pengaturan aplikasi',
        'Choose a workspace module, ERP Live, or app preferences',
        'モジュール・ERP Live・設定を選択'
      )}
    >
      <div className="p-4 space-y-5">
        {/* PWA Install Banner Card (auto-hides if already installed as standalone app) */}
        <PWAInstallButton variant="card" onActionComplete={onClose} />

        {/* ERP Live Direct Modules */}
        {erpSubItems.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {t('menu.erpLive')}
              </h3>
              <button
                type="button"
                onClick={() => {
                  onSelectView('erp-stock');
                  onClose();
                }}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--accent-text)] cursor-pointer"
              >
                <span>{tr('Buka ERP', 'Open ERP', 'ERPを開く')}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {erpSubItems.map((sub) => {
                const isActive = activeView === 'erp-stock' && activeErpModule === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      onSelectErpModule(sub.id);
                      onClose();
                    }}
                    className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 active:scale-[0.98] transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-text)] font-semibold'
                        : 'bg-[var(--surface-2)]/65 border-[var(--border)] text-[var(--text)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`shrink-0 ${
                          isActive ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {sub.icon}
                      </span>
                      <span className="text-xs truncate">{sub.label}</span>
                    </span>
                    {(sub.pendingCount || sub.pendingLoading) ? (
                      <PendingCountBadge
                        count={sub.pendingCount || 0}
                        urgency={sub.pendingUrgency}
                        loading={sub.pendingLoading}
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* All Workspace Modules Launcher Grid */}
        <section className="space-y-2.5">
          <h3 className="px-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {tr('Modul Aplikasi', 'Workspace Modules', 'ワークスペース機能')}
          </h3>
          <div className="grid grid-cols-3 gap-2">
            {allItems.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    onClose();
                  }}
                  className={`relative min-h-[78px] p-2.5 rounded-2xl border flex flex-col items-center justify-center gap-1.5 text-center active:scale-[0.97] transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-text)]'
                      : 'bg-[var(--surface-2)]/55 border-[var(--border)] text-[var(--text)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {Boolean(item.badgeCount && item.badgeCount > 0) && (
                    <span
                      className={`absolute top-2 right-2 min-w-[18px] h-[18px] px-1 rounded-full font-mono tabular-nums text-[9px] font-bold flex items-center justify-center leading-none ${
                        item.badgeUrgency === 'overdue'
                          ? 'bg-[var(--danger)] text-[var(--on-danger)]'
                          : 'bg-[var(--accent)] text-[var(--on-accent)]'
                      }`}
                    >
                      {formatBadgeCount(item.badgeCount || 0)}
                    </span>
                  )}
                  <span
                    className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                      isActive
                        ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--accent-text)]'
                    }`}
                  >
                    {item.icon}
                  </span>
                  <span className="text-[11px] font-semibold leading-tight line-clamp-2">
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Quick Language & Theme Preferences */}
        <section className="pt-2 border-t border-[var(--border)] space-y-2.5">
          <h3 className="px-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {tr('Tampilan & Bahasa', 'Appearance & Language', '表示と設定')}
          </h3>
          <div className="flex items-center justify-between gap-2.5">
            {/* 3-way Language Segmented Control */}
            <div className="flex-1 grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--surface-2)] border border-[var(--border)]">
              {MOBILE_LOCALE_OPTIONS.map((opt) => {
                const active = locale === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setLocale(opt.code)}
                    className={`h-9 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--surface)] text-[var(--accent-text)] shadow-xs border border-[var(--border)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>

            {/* Theme Toggle Button */}
            <button
              type="button"
              onClick={toggleTheme}
              className="h-11 px-3.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-xs font-semibold text-[var(--text)] inline-flex items-center gap-2 active:scale-95 transition-transform shrink-0 cursor-pointer"
            >
              {isDark ? (
                <Sun className="w-4 h-4 text-[var(--accent-text)]" />
              ) : (
                <Moon className="w-4 h-4 text-[var(--accent-text)]" />
              )}
              <span>{isDark ? t('theme.light') : t('theme.dark')}</span>
            </button>
          </div>
        </section>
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
        {/* User Identity Card */}
        <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-[var(--surface-2)]/70 border border-[var(--border)]">
          <div className="w-12 h-12 rounded-2xl bg-[var(--accent)] text-[var(--on-accent)] text-base font-bold flex items-center justify-center shrink-0">
            {userInitials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm font-bold text-[var(--text)] truncate">
              {displayName}
            </p>
            <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
              {roleLabel} · {divisionLabel}
            </p>
          </div>
        </div>

        {/* Install PWA CTA */}
        <PWAInstallButton variant="card" onActionComplete={onClose} />

        {/* Preferences: Language + Theme */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/35 divide-y divide-[var(--border)] overflow-hidden">
          <div className="p-3.5 flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-[var(--text)]">
              {tr('Bahasa', 'Language', '言語')}
            </span>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
              {MOBILE_LOCALE_OPTIONS.map((opt) => {
                const active = locale === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setLocale(opt.code)}
                    className={`h-8 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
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
            className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs font-semibold text-[var(--text)] active:bg-[var(--surface-2)] cursor-pointer"
          >
            <span>{tr('Tema Aplikasi', 'App Theme', 'テーマ')}</span>
            <span className="inline-flex items-center gap-1.5 text-[var(--accent-text)]">
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{isDark ? t('theme.dark') : t('theme.light')}</span>
            </span>
          </button>
        </div>

        {/* Account Actions */}
        <div className="space-y-2">
          {onDownloadUserManual && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onDownloadUserManual();
              }}
              className="w-full min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/50 text-xs font-semibold text-[var(--text)] flex items-center justify-between active:scale-[0.99] transition-transform cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <FileDown className="w-4 h-4 text-[var(--accent-text)]" />
                <span>{tr('Buku Panduan Pengguna (PDF)', 'User Manual (PDF)', '操作マニュアル (PDF)')}</span>
              </span>
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
            </button>
          )}

          {canDownloadAdminManual && onDownloadAdminManual && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onDownloadAdminManual();
              }}
              className="w-full min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/50 text-xs font-semibold text-[var(--text)] flex items-center justify-between active:scale-[0.99] transition-transform cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <Server className="w-4 h-4 text-[var(--accent-text)]" />
                <span>{tr('Panduan Setup & VPS (PDF)', 'Setup & VPS Guide (PDF)', '導入・VPSガイド (PDF)')}</span>
              </span>
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
            </button>
          )}

          {canChangePassword && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onChangePassword();
              }}
              className="w-full min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/50 text-xs font-semibold text-[var(--text)] flex items-center justify-between active:scale-[0.99] transition-transform cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <KeyRound className="w-4 h-4 text-[var(--text-muted)]" />
                <span>{tr('Ganti Kata Sandi', 'Change Password', 'パスワード変更')}</span>
              </span>
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onClose();
              onSignOut();
            }}
            className="w-full min-h-[48px] px-4 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-xs font-semibold text-[var(--danger)] flex items-center justify-center gap-2 active:scale-[0.99] transition-transform cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>{t('menu.signOut')}</span>
          </button>
        </div>
      </div>
    </MobileBottomSheet>
  );
};
