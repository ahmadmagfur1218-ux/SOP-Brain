import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onIdTokenChanged, signOut } from 'firebase/auth';
import {
  BarChart3,
  Bell,
  BellRing,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronRight,
  Database,
  FileDown,
  FilePlus2,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { AccessDeniedView } from './components/AccessDeniedView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { AiStudioView } from './components/AiStudioView';
import { AssetMaintenanceView } from './components/AssetMaintenanceView';
import { BrandLogo } from './components/BrandLogo';
import { ChatQaView } from './components/ChatQaView';
import { ErpDocDetailModal, type ErpInspectTarget } from './components/ErpDocDetailModal';
import { ErpStockView, type ErpModuleTab } from './components/ErpStockView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExecutiveDashboardView } from './components/ExecutiveDashboardView';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { LoginView } from './components/LoginView';
import { MeetingView } from './components/MeetingView';
import {
  MobileAccountSheet,
  MobileAppMenuSheet,
  MobileBottomNav,
  MobileBottomSheet,
  MobileTopBar,
  type MobileErpQuickModule,
  type MobileNavGroupKey,
  type MobileNavItem,
} from './components/MobileAppShell';
import { NotificationCenterView } from './components/NotificationCenterView';
import {
  HeaderPendingDropdownSection,
  PendingCountBadge,
  PendingSummaryToast,
} from './components/PendingTransactionWidgets';
import { OfflineIndicator, PWAInstallButton } from './components/PwaUi';
import { SopComplianceGuardView } from './components/SopComplianceGuardView';
import { SopDetailModal } from './components/SopDetailModal';
import { SopRepositoryView } from './components/SopRepositoryView';
import { UserLoginManagementView } from './components/UserLoginManagementView';
import { UserRoleManagementView } from './components/UserRoleManagementView';
import {
  canAccessAnyErpModule,
  hasMenuPermission,
  type RolePermissionMatrix,
} from './config/menuRegistry';
import {
  formatBadgeCount,
  type PendingNavigationTarget,
  type PendingRuleEvaluation,
  type PendingUrgencyLevel,
} from './config/pendingTransactionRules';
import { usePendingTransactions } from './hooks/usePendingTransactions';
import {
  computeEffectiveMaintenanceStatus,
  fetchAccessibleAssets,
  fetchAccessibleMaintenanceSchedules,
  seedSampleAssetsAndMaintenance,
} from './lib/assetService';
import { LOCAL_BRIDGE_SCRIPT } from './lib/erpBridgeTemplate';
import {
  auth,
  changeOwnPassword,
  DEFAULT_ROLE_ACCOUNTS,
  formatAuthError,
  getRoleDisplayLabel,
  isBootstrapAdminEmail,
  signInWithCredentials,
} from './lib/firebase';
import {
  clearRbacToken,
  fetchRbacMeApi,
  rbacLoginApi,
  type RbacSessionState,
} from './lib/rbacClient';
import { I18nProvider, LanguageSwitcher, useI18n } from './lib/i18n';
import { fetchAccessibleMeetings } from './lib/meetingService';
import { fetchAccessibleNotifications } from './lib/notificationService';
import {
  createPinnedChart,
  deletePinnedChart,
  fetchAccessiblePinnedCharts,
  sortPinnedCharts,
  updatePinnedChart,
  type CreatePinnedChartInput,
  type UpdatePinnedChartInput,
} from './lib/pinnedChartService';
import {
  exportDeploymentOnboardingManualPdf,
  exportUserManualPdf,
} from './lib/systemManualsPdf';
import { ThemeProvider, ThemeToggleButton, useTheme } from './lib/theme';
import {
  fetchAccessibleSops,
  fetchDepartments,
  fetchDirectoryMembers,
  fetchDivisions,
  fetchSopById,
  seedInitialEnterpriseData,
  syncUserProfileAndDirectory,
} from './lib/sopService';
import type {
  AssetMaintenanceSchedule,
  CompanyAsset,
  Department,
  DirectoryMember,
  Division,
  MeetingDocument,
  NotificationRecord,
  NotificationSourceType,
  PinnedChartDocument,
  QueryLog,
  ReminderComposeDraft,
  SopDocument,
  UserProfile,
} from './types/sop';

export type ActiveView =
  | 'chat'
  | 'dashboard'
  | 'notifications'
  | 'repository'
  | 'sop-compliance'
  | 'meetings'
  | 'assets'
  | 'erp-stock'
  | 'ai-studio'
  | 'admin'
  | 'user-login'
  | 'user-role';

const VIEW_REQUIRED_MENU: Partial<Record<ActiveView, string>> = {
  dashboard: 'dashboard',
  chat: 'ask_ai',
  notifications: 'notifications',
  assets: 'assets_maint',
  repository: 'sop_repo',
  meetings: 'meetings',
  'ai-studio': 'ai_studio',
  admin: 'admin_console',
  'user-login': 'user_login',
  'user-role': 'user_role',
};

const ERP_TAB_TO_MENU: Record<ErpModuleTab, string> = {
  stock: 'erp_inventory',
  purchasing: 'erp_purchasing',
  sales: 'erp_sales',
  bi: 'erp_bi',
  finance: 'erp_finance',
  assets: 'erp_assets',
};

function mapRbacSessionToProfile(session: RbacSessionState, fallbackUid?: string): UserProfile {
  const mappedRole: UserProfile['role'] = session.role.isSystemAdmin
    ? 'Super Admin'
    : hasMenuPermission(session.permissions, 'sop_manage', 'insert') ||
        hasMenuPermission(session.permissions, 'admin_console', 'view')
      ? 'Admin Divisi'
      : 'Karyawan';

  return {
    uid: fallbackUid || session.user.id,
    rbacUserId: session.user.id,
    username: session.user.username,
    email: session.user.email,
    displayName: session.user.fullName,
    role: mappedRole,
    divisionId: session.user.divisionId || session.role.code.toLowerCase(),
    divisionName: session.user.divisionName || session.role.name,
  };
}

function pickFirstPermittedView(perms: RolePermissionMatrix | null | undefined): ActiveView {
  if (hasMenuPermission(perms, 'dashboard', 'view')) return 'dashboard';
  if (hasMenuPermission(perms, 'ask_ai', 'view')) return 'chat';
  if (canAccessAnyErpModule(perms)) return 'erp-stock';
  if (hasMenuPermission(perms, 'sop_repo', 'view')) return 'repository';
  if (hasMenuPermission(perms, 'sop_compliance', 'view')) return 'sop-compliance';
  if (hasMenuPermission(perms, 'meetings', 'view')) return 'meetings';
  if (hasMenuPermission(perms, 'assets_maint', 'view')) return 'assets';
  if (hasMenuPermission(perms, 'notifications', 'view')) return 'notifications';
  if (hasMenuPermission(perms, 'user_login', 'view')) return 'user-login';
  if (hasMenuPermission(perms, 'user_role', 'view')) return 'user-role';
  return 'dashboard';
}

function pickFirstPermittedErpTab(perms: RolePermissionMatrix | null | undefined): ErpModuleTab {
  if (canAccessAnyErpModule(perms)) return 'bi';
  const order: ErpModuleTab[] = ['bi', 'finance', 'purchasing', 'sales', 'stock', 'assets'];
  for (const tab of order) {
    if (hasMenuPermission(perms, ERP_TAB_TO_MENU[tab], 'view')) return tab;
  }
  return 'bi';
}

const SIDEBAR_STORAGE_KEY = 'sop-brain-sidebar-collapsed';

function readInitialSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function getUserInitials(name: string): string {
  const parts = String(name || 'U')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function SopBrainApp() {
  const { theme } = useTheme();
  const { t, tr } = useI18n();
  const appDark = theme === 'dark';
  const [authLoading, setAuthLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [authProviderDisabled, setAuthProviderDisabled] = useState(false);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [rbacSession, setRbacSession] = useState<RbacSessionState | null>(null);
  const rbacSessionRef = useRef<RbacSessionState | null>(null);
  const [idToken, setIdToken] = useState<string>('');
  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [activeErpModule, setActiveErpModule] = useState<ErpModuleTab>('bi');
  const [erpNavNonce, setErpNavNonce] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readInitialSidebarCollapsed);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileNotifOpen, setMobileNotifOpen] = useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    rbacSessionRef.current = rbacSession;
  }, [rbacSession]);

  const [divisions, setDivisions] = useState<Division[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [directory, setDirectory] = useState<DirectoryMember[]>([]);
  const [sops, setSops] = useState<SopDocument[]>([]);
  const [meetings, setMeetings] = useState<MeetingDocument[]>([]);
  const [assets, setAssets] = useState<CompanyAsset[]>([]);
  const [maintenanceSchedules, setMaintenanceSchedules] = useState<AssetMaintenanceSchedule[]>([]);
  const [pinnedCharts, setPinnedCharts] = useState<PinnedChartDocument[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [pendingReminderDraft, setPendingReminderDraft] = useState<ReminderComposeDraft | null>(null);
  const [pendingErpNavTarget, setPendingErpNavTarget] = useState<PendingNavigationTarget | null>(null);
  const [pendingToastVisible, setPendingToastVisible] = useState(false);
  const [pendingChatQuestion, setPendingChatQuestion] = useState<string | null>(null);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalInspectTarget, setGlobalInspectTarget] = useState<ErpInspectTarget | null>(null);
  const [complianceViolationCount, setComplianceViolationCount] = useState<number>(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [dismissedReminderIds, setDismissedReminderIds] = useState<string[]>([]);
  const notifiedBrowserIdsRef = useRef<Set<string>>(new Set());

  // Global Ctrl+K / Cmd+K search shortcut
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  const handleDownloadErpBridge = useCallback(() => {
    const blob = new Blob([LOCAL_BRIDGE_SCRIPT], { type: 'text/javascript;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'erp-mysql-bridge.mjs';
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const {
    summary: pendingSummary,
    loading: pendingLoading,
    error: pendingError,
    refresh: refreshPending,
  } = usePendingTransactions({
    enabled: Boolean(user && (idToken || rbacSession)),
    idToken,
    userUid: user?.rbacUserId || user?.uid,
  });

  // Once-per-session login summary toast (silent, non-intrusive, never repeats in the same session)
  useEffect(() => {
    if (!user) {
      setPendingToastVisible(false);
      setPendingErpNavTarget(null);
      return;
    }
    if (!pendingSummary || pendingSummary.totalCount <= 0) return;
    const sessionKey = `erp_pending_toast_shown_${user.rbacUserId || user.uid}`;
    try {
      if (window.sessionStorage.getItem(sessionKey) === '1') return;
      window.sessionStorage.setItem(sessionKey, '1');
    } catch {
      // Ignore storage access restrictions
    }
    setPendingToastVisible(true);
  }, [user, pendingSummary]);

  useEffect(() => {
    if (!pendingToastVisible) return;
    const timer = window.setTimeout(() => {
      setPendingToastVisible(false);
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [pendingToastVisible]);
  const [browserNotifPermission, setBrowserNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );
  const [dataLoading, setDataLoading] = useState(false);
  const [seedingLabel, setSeedingLabel] = useState<string | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);

  // SOP Modal State
  const [modalSop, setModalSop] = useState<SopDocument | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'read' | 'edit'>('read');
  const [modalHighlightSection, setModalHighlightSection] = useState<string | undefined>(undefined);
  const [modalRevisionContext, setModalRevisionContext] = useState<{
    feedbackLogs: QueryLog[];
  } | null>(null);
  const [adminRefreshTick, setAdminRefreshTick] = useState(0);

  // Self-service Change Password Modal (non-bootstrap users only; Super User stays fixed)
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNext, setPwNext] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  const handleSubmitOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwSaving) return;
    setPwError(null);
    setPwSuccess(null);
    if (pwNext.length < 6) {
      setPwError(
        tr(
          'Kata sandi baru minimal 6 karakter.',
          'New password must be at least 6 characters.',
          '新しいパスワードは6文字以上で入力してください。'
        )
      );
      return;
    }
    if (pwNext !== pwConfirm) {
      setPwError(
        tr(
          'Konfirmasi kata sandi baru tidak cocok.',
          'New password confirmation does not match.',
          '確認用の新しいパスワードが一致しません。'
        )
      );
      return;
    }
    setPwSaving(true);
    try {
      await changeOwnPassword({ currentPassword: pwCurrent, newPassword: pwNext });
      setPwCurrent('');
      setPwNext('');
      setPwConfirm('');
      setPwSuccess(
        tr(
          'Kata sandi Anda berhasil diperbarui.',
          'Your password has been updated.',
          'パスワードを更新しました。'
        )
      );
    } catch (err) {
      const formatted = formatAuthError(err);
      setPwError(formatted.message);
    } finally {
      setPwSaving(false);
    }
  };

  // Prefill from Admin Unanswered Question or Meeting Notulen -> AI Writer
  const [aiPrefill, setAiPrefill] = useState<{
    notes: string;
    titleHint: string;
    logIds?: string[];
    meetingId?: string;
  } | null>(null);

  const autoAssetSeedAttemptedRef = useRef(false);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Close header dropdowns on outside click / Escape
  useEffect(() => {
    if (!notifPopoverOpen && !profileMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifPopoverOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifPopoverOpen(false);
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [notifPopoverOpen, profileMenuOpen]);

  const loadWorkspaceData = useCallback(async (profile: UserProfile, token?: string) => {
    setDataLoading(true);
    try {
      const [divs, depts, dir, sopList, meetingList, assetList, scheduleList, chartList, notifList] =
        await Promise.all([
          fetchDivisions(),
          fetchDepartments(),
          fetchDirectoryMembers(),
          fetchAccessibleSops(profile),
          fetchAccessibleMeetings(profile).catch(() => [] as MeetingDocument[]),
          fetchAccessibleAssets(profile).catch(() => [] as CompanyAsset[]),
          fetchAccessibleMaintenanceSchedules(profile).catch(() => [] as AssetMaintenanceSchedule[]),
          fetchAccessiblePinnedCharts(profile).catch(() => [] as PinnedChartDocument[]),
          fetchAccessibleNotifications(profile).catch(() => [] as NotificationRecord[]),
        ]);
      setDivisions(divs);
      setDepartments(depts);
      setDirectory(dir);
      setSops(sopList);
      setMeetings(meetingList);
      setAssets(assetList);
      setMaintenanceSchedules(scheduleList);
      setPinnedCharts(chartList);
      setNotifications(notifList);
      setSeedError(null);

      // Auto-populate sample asset & maintenance dataset once if still empty so AI testing works immediately
      const seedMarkerKey = `sopbrain_asset_sample_seeded_v2_${profile.uid}`;
      const alreadyAutoSeeded =
        typeof window !== 'undefined' && window.localStorage.getItem(seedMarkerKey) === '1';

      if (
        assetList.length === 0 &&
        profile.role !== 'Karyawan' &&
        !autoAssetSeedAttemptedRef.current &&
        !alreadyAutoSeeded
      ) {
        autoAssetSeedAttemptedRef.current = true;
        try {
          const seeded = await seedSampleAssetsAndMaintenance({
            actor: profile,
            divisions: divs,
            directory: dir,
            existingAssets: assetList,
            existingSchedules: scheduleList,
            idToken: token,
          });
          setAssets(seeded.assets);
          setMaintenanceSchedules(seeded.schedules);
          if (typeof window !== 'undefined') {
            window.localStorage.setItem(seedMarkerKey, '1');
          }
        } catch (seedErr) {
          console.warn('Auto-seed sample assets skipped:', seedErr);
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : tr(
              'Gagal memuat data workspace.',
              'Failed to load workspace data.',
              'ワークスペースデータの読み込みに失敗しました。'
            );
      setSeedError(msg);
    } finally {
      setDataLoading(false);
    }
  }, []);

  // Tick every 30 seconds for live meeting reminders across all tabs
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Proactively keep the Express backend warm while the app tab is open & wake it on focus
  useEffect(() => {
    if (!user) return;
    const pingHealth = () => {
      if (document.visibilityState !== 'visible') return;
      void fetch(`/api/health?_t=${Date.now()}`, { cache: 'no-store' }).catch(() => {});
    };
    pingHealth();
    const interval = window.setInterval(pingHealth, 180_000);
    const onVisible = () => pingHealth();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [user]);

  const activeReminders = useMemo(() => {
    if (!user) return [];
    return meetings
      .filter((m) => {
        if (m.status !== 'Terjadwal' || !m.reminderMinutes || m.reminderMinutes <= 0) return false;
        const diffMin = Math.round((m.startAtMs - nowMs) / 60_000);
        return diffMin <= m.reminderMinutes && diffMin >= -10;
      })
      .sort((a, b) => a.startAtMs - b.startAtMs);
  }, [meetings, nowMs, user]);

  const visibleReminders = useMemo(
    () => activeReminders.filter((m) => !dismissedReminderIds.includes(m.id)),
    [activeReminders, dismissedReminderIds]
  );

  const urgentMaintenanceCount = useMemo(() => {
    if (!user) return 0;
    return maintenanceSchedules.filter((s) => {
      const { effectiveStatus } = computeEffectiveMaintenanceStatus(s, nowMs);
      return effectiveStatus === 'Terlambat' || effectiveStatus === 'Mendekati Jatuh Tempo';
    }).length;
  }, [maintenanceSchedules, nowMs, user]);

  const unreadSpecialNotifs = useMemo(() => {
    if (!user) return [];
    return notifications.filter(
      (n) =>
        !n.inAppRead &&
        (n.recipientUid === user.uid || n.viewerUids.includes(user.uid))
    );
  }, [notifications, user]);

  // Fire native browser Notification once per meeting when entering its reminder window
  useEffect(() => {
    if (
      !user ||
      browserNotifPermission !== 'granted' ||
      typeof window === 'undefined' ||
      !('Notification' in window)
    ) {
      return;
    }
    for (const m of activeReminders) {
      if (notifiedBrowserIdsRef.current.has(m.id)) continue;
      notifiedBrowserIdsRef.current.add(m.id);
      const diffMin = Math.max(0, Math.round((m.startAtMs - nowMs) / 60_000));
      try {
        new window.Notification(`${t('banners.meetingReminderLabel')} ${m.title}`, {
          body:
            diffMin > 0
              ? `${t('banners.startsInMin', { count: diffMin })} (${m.startTime}–${m.endTime})${m.location ? ` · ${m.location}` : ''}`
              : `${t('banners.startsNow')} (${m.startTime}–${m.endTime})`,
        });
      } catch {
        // Ignore notification restrictions inside embedded preview iframes
      }
    }
  }, [activeReminders, browserNotifPermission, nowMs, t, user]);

  const handleRequestBrowserNotif = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setBrowserNotifPermission('unsupported');
      return;
    }
    try {
      const result = await window.Notification.requestPermission();
      setBrowserNotifPermission(result);
    } catch {
      // Ignore if blocked by iframe policy
    }
  };

  const refreshRbacProfile = useCallback(
    async (tokenOverride?: string) => {
      try {
        const me = await fetchRbacMeApi(tokenOverride || idToken || null);
        setRbacSession((prev) => ({
          token: prev?.token ?? null,
          user: me.user,
          role: me.role,
          permissions: me.permissions,
          registry: me.registry,
        }));
        setUser((prev) =>
          mapRbacSessionToProfile(
            {
              token: null,
              user: me.user,
              role: me.role,
              permissions: me.permissions,
              registry: me.registry,
            },
            prev?.uid
          )
        );
      } catch (err) {
        console.warn('Refresh RBAC session warning:', err);
      }
    },
    [idToken]
  );

  useEffect(() => {
    let lastUid: string | null = null;
    const unsub = onIdTokenChanged(auth, async (fbUser) => {
      if (!fbUser) {
        lastUid = null;
        setIdToken('');
        // Only clear app user if not logged in via an active server RBAC session
        if (!rbacSessionRef.current) {
          setUser(null);
        }
        setAuthLoading(false);
        return;
      }

      try {
        const token = await fbUser.getIdToken();
        setIdToken(token);

        // If user explicitly logged in via RBAC form, keep RBAC identity authoritative
        if (rbacSessionRef.current) {
          const activeProfile = mapRbacSessionToProfile(rbacSessionRef.current, fbUser.uid);
          setUser(activeProfile);
          if (lastUid !== `${fbUser.uid}:${rbacSessionRef.current.user.id}`) {
            lastUid = `${fbUser.uid}:${rbacSessionRef.current.user.id}`;
            await loadWorkspaceData(activeProfile, token);
          }
          setAuthLoading(false);
          return;
        }

        if (lastUid !== fbUser.uid) {
          lastUid = fbUser.uid;
          const profile = await syncUserProfileAndDirectory(fbUser);
          // Resolve authoritative server-side RBAC role & permissions
          try {
            const me = await fetchRbacMeApi(token);
            const restoredSession: RbacSessionState = {
              token: null,
              user: me.user,
              role: me.role,
              permissions: me.permissions,
              registry: me.registry,
            };
            rbacSessionRef.current = restoredSession;
            setRbacSession(restoredSession);
            const mergedProfile = mapRbacSessionToProfile(restoredSession, fbUser.uid);
            setUser(mergedProfile);
            setActiveView(pickFirstPermittedView(me.permissions));
            setActiveErpModule(pickFirstPermittedErpTab(me.permissions));
            setLoginError(null);
            setAuthProviderDisabled(false);
            await loadWorkspaceData(mergedProfile, token);
          } catch {
            setUser(profile);
            setActiveView('dashboard');
            setLoginError(null);
            setAuthProviderDisabled(false);
            await loadWorkspaceData(profile, token);
          }
        }
      } catch (err) {
        console.error('Auth initialization error:', err);
        setLoginError(err instanceof Error ? err.message : 'Gagal memuat profil pengguna.');
      } finally {
        setAuthLoading(false);
      }
    });

    return () => unsub();
  }, [loadWorkspaceData]);

  const handleSignIn = async (identifier: string, password: string, rememberMe = true) => {
    setSigningIn(true);
    setLoginError(null);
    setAuthProviderDisabled(false);
    try {
      // 1. Primary server-side authentication (verifies scrypt password hash, active status, & Role)
      const session = await rbacLoginApi(identifier, password);
      rbacSessionRef.current = session;
      setRbacSession(session);

      // 2. Ensure background Firebase read session is available for Firestore SOP/Meetings/Assets
      let fbUid: string | undefined = auth.currentUser?.uid;
      let fbToken = idToken;
      if (!auth.currentUser) {
        try {
          const fallbackDemo = DEFAULT_ROLE_ACCOUNTS[0];
          const cred = await signInWithCredentials(
            fallbackDemo?.username || identifier,
            fallbackDemo?.password || password,
            rememberMe
          );
          fbUid = cred.user.uid;
          fbToken = await cred.user.getIdToken();
          setIdToken(fbToken);
        } catch {
          // App still operates cleanly with authoritative RBAC server token
        }
      }

      const profile = mapRbacSessionToProfile(session, fbUid);
      setUser(profile);
      setActiveView(pickFirstPermittedView(session.permissions));
      setActiveErpModule(pickFirstPermittedErpTab(session.permissions));
      void loadWorkspaceData(profile, fbToken || undefined);
    } catch (err) {
      // Fallback: if account is a legacy Firebase-only user not in RBAC store, try Firebase Auth
      const errMessage = err instanceof Error ? err.message : 'Gagal login.';
      const isDeactivated = /nonaktif/i.test(errMessage);
      if (isDeactivated) {
        setLoginError(errMessage);
        return;
      }
      try {
        await signInWithCredentials(identifier, password, rememberMe);
      } catch (fbErr) {
        const formatted = formatAuthError(fbErr);
        setLoginError(errMessage || formatted.message);
        setAuthProviderDisabled(formatted.isProviderDisabled);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setProfileMenuOpen(false);
    setNotifPopoverOpen(false);
    clearRbacToken();
    rbacSessionRef.current = null;
    setRbacSession(null);
    setUser(null);
    setIdToken('');
    setActiveView('dashboard');
    setModalOpen(false);
    setModalSop(null);
    setAiPrefill(null);
    setPendingChatQuestion(null);
    setAssets([]);
    setMaintenanceSchedules([]);
    setNotifications([]);
    setPendingReminderDraft(null);
    try {
      await signOut(auth);
    } catch {
      // Ignore if Firebase wasn't signed in
    }
  };

  const handleSeedDemo = async () => {
    if (!user || !idToken || seedingLabel) return;
    setSeedError(null);
    setSeedingLabel(t('banners.seedingInitialSop'));
    try {
      const freshToken = (await auth.currentUser?.getIdToken()) || idToken;
      setIdToken(freshToken);
      await seedInitialEnterpriseData({
        actor: user,
        directory,
        idToken: freshToken,
        onProgress: (label) => setSeedingLabel(label),
      });
      await loadWorkspaceData(user);
    } catch (err) {
      console.error('Seeding failed:', err);
      setSeedError(err instanceof Error ? err.message : 'Gagal memuat data SOP awal.');
    } finally {
      setSeedingLabel(null);
    }
  };

  const handleOpenSopCitation = async (sopId: string, sectionTitle?: string) => {
    let found: SopDocument | null | undefined = sops.find((s) => s.id === sopId);
    if (!found) {
      try {
        found = await fetchSopById(sopId);
        if (found) {
          setSops((prev) => [found!, ...prev.filter((s) => s.id !== found!.id)]);
        }
      } catch (err) {
        setSeedError(err instanceof Error ? err.message : 'Gagal membuka dokumen SOP sumber.');
        return;
      }
    }
    if (!found) return;
    setModalSop(found);
    setModalMode('read');
    setModalHighlightSection(sectionTitle);
    setModalRevisionContext(null);
    setModalOpen(true);
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[var(--bg)] flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-[var(--text-muted)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
          <span>{t('common.loadingApp')}</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        onSignIn={handleSignIn}
        loading={signingIn}
        error={loginError}
        isProviderDisabled={authProviderDisabled}
      />
    );
  }

  const rbacPerms = rbacSession?.permissions ?? null;
  const canViewMenu = (menuId: string) =>
    rbacPerms ? hasMenuPermission(rbacPerms, menuId, 'view') : true;

  const canWrite = rbacPerms
    ? hasMenuPermission(rbacPerms, 'ai_studio', 'view')
    : user.role !== 'Karyawan';
  const isAdmin = rbacPerms
    ? hasMenuPermission(rbacPerms, 'admin_console', 'view')
    : user.role === 'Super Admin' || user.role === 'Admin Divisi';
  const canManageUsers = rbacPerms
    ? hasMenuPermission(rbacPerms, 'user_login', 'view')
    : isAdmin;
  const canManageRoles = rbacPerms
    ? hasMenuPermission(rbacPerms, 'user_role', 'view')
    : isAdmin;
  const canViewAnyErp = rbacPerms ? canAccessAnyErpModule(rbacPerms) : true;

  const pendingTxCount = pendingSummary?.totalCount || 0;
  const totalNotifCount =
    activeReminders.length +
    urgentMaintenanceCount +
    unreadSpecialNotifs.length +
    pendingTxCount;

  const handleSelectPendingRule = (rule: PendingRuleEvaluation) => {
    setActiveErpModule(rule.targetErpTab);
    setErpNavNonce((n) => n + 1);
    setActiveView('erp-stock');
    setPendingErpNavTarget({
      ruleId: rule.ruleId,
      module: rule.module,
      erpTab: rule.targetErpTab,
      subTab: rule.targetSubTab,
      filterKey: rule.targetFilterKey,
      statusChip: rule.targetStatusChip,
      nonce: Date.now(),
    });
    setNotifPopoverOpen(false);
    setMobileMenuOpen(false);
    setMobileNotifOpen(false);
    setMobileAccountOpen(false);
    setPendingToastVisible(false);
  };

  const handleTriggerReminderDraft = (draft: ReminderComposeDraft) => {
    setPendingReminderDraft(draft);
    setActiveView('notifications');
  };

  const handleNavigateNotificationSource = (sourceType: NotificationSourceType, sourceId: string) => {
    if (sourceType === 'ASSET_MAINTENANCE') {
      setActiveView('assets');
    } else if (sourceType === 'MEETING') {
      if (sourceId) setSelectedMeetingId(sourceId);
      setActiveView('meetings');
    } else if (sourceType === 'SOP' && sourceId) {
      void handleOpenSopCitation(sourceId);
    }
  };

  const erpModuleBreadcrumbLabel: Record<ErpModuleTab, string> = {
    bi: t('menu.erpBi'),
    finance: t('menu.erpFinance'),
    purchasing: t('menu.erpPurchasing'),
    sales: t('menu.erpSales'),
    stock: t('menu.erpStock'),
    assets: t('menu.erpAssets'),
  };

  interface NavItemDef {
    id: ActiveView;
    label: string;
    icon: React.ReactNode;
    visible: boolean;
    count?: number;
    isErpHub?: boolean;
  }

  const navGroups: { key: string; label: string; items: NavItemDef[] }[] = [
    {
      key: 'main',
      label: t('menu.groups.main'),
      items: [
        {
          id: 'dashboard',
          label: t('menu.dashboard'),
          icon: <BarChart3 className="w-4 h-4" />,
          visible: canViewMenu('dashboard'),
          count: pinnedCharts.length > 0 ? pinnedCharts.length : undefined,
        },
        {
          id: 'chat',
          label: t('menu.chat'),
          icon: <MessageSquareText className="w-4 h-4" />,
          visible: canViewMenu('ask_ai'),
        },
        {
          id: 'notifications',
          label: t('menu.notificationsCenter'),
          icon: <BellRing className="w-4 h-4" />,
          visible: canViewMenu('notifications'),
          count: totalNotifCount > 0 ? totalNotifCount : undefined,
        },
      ],
    },
    {
      key: 'erp',
      label: t('menu.groups.erp'),
      items: [
        {
          id: 'erp-stock',
          label: tr('ERP Live & BI', 'ERP Live & BI', 'ERP Live・BI'),
          icon: <PieChart className="w-4 h-4" />,
          visible: canViewAnyErp,
          isErpHub: true,
        },
        {
          id: 'assets',
          label: t('menu.assets'),
          icon: <Wrench className="w-4 h-4" />,
          visible: canViewMenu('assets_maint'),
          count: urgentMaintenanceCount > 0 ? urgentMaintenanceCount : undefined,
        },
      ],
    },
    {
      key: 'governance',
      label: t('menu.groups.governance'),
      items: [
        {
          id: 'repository',
          label: t('menu.repository'),
          icon: <BookOpen className="w-4 h-4" />,
          visible: canViewMenu('sop_repo'),
        },
        {
          id: 'sop-compliance',
          label: tr('Compliance Guard', 'Compliance Guard', 'コンプライアンス監視'),
          icon: <ShieldCheck className="w-4 h-4" />,
          visible: canViewMenu('sop_compliance') || canViewMenu('sop_repo'),
          count: complianceViolationCount > 0 ? complianceViolationCount : undefined,
        },
        {
          id: 'meetings',
          label: t('menu.meetings'),
          icon: <Calendar className="w-4 h-4" />,
          visible: canViewMenu('meetings'),
          count: activeReminders.length > 0 ? activeReminders.length : undefined,
        },
        {
          id: 'ai-studio',
          label: t('menu.aiStudio'),
          icon: <FilePlus2 className="w-4 h-4" />,
          visible: canWrite,
        },
      ],
    },
    {
      key: 'admin',
      label: t('menu.groups.admin'),
      items: [
        {
          id: 'user-login',
          label: t('menu.userLogin'),
          icon: <Users className="w-4 h-4" />,
          visible: canManageUsers,
        },
        {
          id: 'user-role',
          label: t('menu.userRole'),
          icon: <Shield className="w-4 h-4" />,
          visible: canManageRoles,
        },
        {
          id: 'admin',
          label: t('menu.admin'),
          icon: <LayoutDashboard className="w-4 h-4" />,
          visible: isAdmin,
        },
      ],
    },
  ];

  // Check if current activeView is permitted by RBAC
  const requiredMenuForActiveView = VIEW_REQUIRED_MENU[activeView];
  const isActiveViewPermitted =
    activeView === 'erp-stock'
      ? canViewAnyErp
      : activeView === 'sop-compliance'
        ? canViewMenu('sop_compliance') || canViewMenu('sop_repo')
        : requiredMenuForActiveView
          ? canViewMenu(requiredMenuForActiveView)
          : true;

  // Breadcrumb calculation
  let activeGroupLabel = t('menu.groups.main');
  let activePageLabel = t('menu.dashboard');
  for (const grp of navGroups) {
    const found = grp.items.find((item) => item.id === activeView);
    if (found) {
      activeGroupLabel = grp.label;
      activePageLabel = found.label;
      break;
    }
  }
  const activeErpSubLabel =
    activeView === 'erp-stock' ? erpModuleBreadcrumbLabel[activeErpModule] : undefined;

  const rbacRoleTranslated = rbacSession
    ? (() => {
        const key = `roles.${rbacSession.role.code}`;
        const localized = t(key);
        const displayName = localized !== key ? localized : rbacSession.role.name;
        return `${rbacSession.role.code} · ${displayName}`;
      })()
    : null;
  const translatedRole =
    rbacRoleTranslated || t(`roles.${user.role}`) || getRoleDisplayLabel(user.role);

  const mobileShortLabelByView: Record<ActiveView, string> = {
    dashboard: tr('Beranda', 'Home', 'ホーム'),
    'erp-stock': tr('ERP & BI', 'ERP & BI', 'ERP・BI'),
    chat: tr('Tanya AI', 'Ask AI', 'AI質問'),
    repository: tr('SOP', 'SOP', 'SOP'),
    'sop-compliance': tr('Guard', 'Guard', '監視'),
    notifications: tr('Notifikasi', 'Alerts', '通知'),
    meetings: tr('Meeting', 'Meetings', '会議'),
    assets: tr('Aset', 'Assets', '資産'),
    'ai-studio': tr('AI Studio', 'AI Studio', 'AI作成'),
    'user-login': tr('Pengguna', 'Users', 'ユーザー'),
    'user-role': tr('Role', 'Roles', '権限'),
    admin: tr('Admin', 'Admin', '管理'),
  };

  const mobileItemMetaByView: Record<
    ActiveView,
    {
      description: string;
      tone: MobileNavItem['tone'];
      keywords: string;
    }
  > = {
    dashboard: {
      description: tr('Ringkasan eksekutif & KPI', 'Executive overview & KPIs', '経営サマリー・KPI'),
      tone: 'accent',
      keywords: 'dashboard beranda home kpi ringkasan omzet',
    },
    'erp-stock': {
      description: tr('Analitik BI & transaksi live', 'BI analytics & live ERP', 'BI分析・ERPライブ'),
      tone: 'accent',
      keywords: 'erp bi finance sales purchasing stock inventory assets',
    },
    chat: {
      description: tr('Tanya AI SOP & data ERP', 'Ask AI about SOP & ERP', 'AIアシスタント'),
      tone: 'accent',
      keywords: 'ai chat tanya asisten sop erp',
    },
    notifications: {
      description: tr('Peringatan, email & WA', 'Alerts, email & WhatsApp', '通知・リマインダー'),
      tone: 'warning',
      keywords: 'notifikasi alerts email whatsapp reminder',
    },
    assets: {
      description: tr('Jadwal perawatan & servis', 'Maintenance & service schedules', '設備保全スケジュール'),
      tone: 'warning',
      keywords: 'aset maintenance perawatan servis mesin kendaraan',
    },
    repository: {
      description: tr('Dokumen & prosedur standar', 'Standard operating procedures', 'SOP標準手順書'),
      tone: 'info',
      keywords: 'sop dokumen prosedur manual repository',
    },
    'sop-compliance': {
      description: tr('Audit kepatuhan SOP-to-ERP', 'SOP-to-ERP compliance guard', 'コンプライアンス監視'),
      tone: 'success',
      keywords: 'guard compliance kepatuhan audit pelanggaran',
    },
    meetings: {
      description: tr('Agenda rapat & notulensi', 'Meeting schedule & minutes', '会議・議事録'),
      tone: 'info',
      keywords: 'meeting rapat agenda jadwal notulen',
    },
    'ai-studio': {
      description: tr('Buat & susun SOP otomatis', 'Draft & structure SOPs with AI', 'AI SOP作成'),
      tone: 'accent',
      keywords: 'ai studio buat sop generator draft',
    },
    'user-login': {
      description: tr('Kelola akun, divisi & akses login', 'Manage user accounts & login access', 'ユーザー・ログイン管理'),
      tone: 'neutral',
      keywords: 'pengguna user akun login karyawan staff',
    },
    'user-role': {
      description: tr('Atur hak akses menu & notifikasi', 'Configure menu & alert permissions', 'ロール・権限設定'),
      tone: 'neutral',
      keywords: 'role hak akses rbac permission izin menu',
    },
    admin: {
      description: tr('Log audit & pengaturan sistem', 'Audit logs & system settings', '管理パネル・監査ログ'),
      tone: 'neutral',
      keywords: 'admin panel audit log pengaturan sistem',
    },
  };

  const allMobileNavItems: MobileNavItem[] = navGroups.flatMap((grp) =>
    grp.items
      .filter((item) => item.visible)
      .map((item) => {
        const meta = mobileItemMetaByView[item.id];
        // Keep badges strictly actionable (avoid noisy pinned chart count on Beranda)
        const mobileBadgeCount =
          item.id === 'dashboard'
            ? undefined
            : item.isErpHub
              ? pendingTxCount
              : item.count;
        const mobileBadgeUrgency: PendingUrgencyLevel | null | undefined = item.isErpHub
          ? pendingSummary?.highestUrgency
          : item.id === 'assets' && urgentMaintenanceCount > 0
            ? 'overdue'
            : item.id === 'sop-compliance' && complianceViolationCount > 0
              ? 'warning'
              : null;

        return {
          id: item.id,
          label: item.label,
          shortLabel: mobileShortLabelByView[item.id] || item.label,
          description: meta?.description,
          groupKey: grp.key as MobileNavGroupKey,
          icon: item.icon,
          badgeCount: mobileBadgeCount,
          badgeUrgency: mobileBadgeUrgency,
          highlight: item.id === 'chat',
          tone: meta?.tone || 'neutral',
          keywords: meta?.keywords,
        };
      })
  );

  // 1-tap ERP module shortcuts inside Mobile Menu Sheet (strictly filtered by RBAC)
  const mobileErpQuickModules: MobileErpQuickModule[] = [
    ...(canViewMenu('erp_finance') || canViewMenu('erp_bi')
      ? [{ id: 'finance' as const, label: tr('Keuangan', 'Finance', '財務') }]
      : []),
    ...(canViewMenu('erp_sales') || canViewMenu('erp_bi')
      ? [
          {
            id: 'sales' as const,
            label: tr('Penjualan', 'Sales', '販売'),
            badgeCount: pendingSummary?.byModule?.sales?.count || 0,
            badgeUrgency: pendingSummary?.byModule?.sales?.highestUrgency || null,
          },
        ]
      : []),
    ...(canViewMenu('erp_purchasing') || canViewMenu('erp_bi')
      ? [
          {
            id: 'purchasing' as const,
            label: tr('Pembelian', 'Purchasing', '購買'),
            badgeCount: pendingSummary?.byModule?.purchasing?.count || 0,
            badgeUrgency: pendingSummary?.byModule?.purchasing?.highestUrgency || null,
          },
        ]
      : []),
    ...(canViewMenu('erp_stock') || canViewMenu('erp_bi')
      ? [{ id: 'stock' as const, label: tr('Stok', 'Stock', '在庫') }]
      : []),
    ...(canViewMenu('erp_assets')
      ? [{ id: 'assets' as const, label: tr('Aset', 'Assets', '資産') }]
      : []),
  ];

  // Pick up to 4 ergonomic primary tabs for the mobile bottom bar in priority order
  const primaryTabPriority: ActiveView[] = [
    'dashboard',
    'erp-stock',
    'chat',
    'repository',
    'meetings',
    'assets',
    'notifications',
  ];
  const mobileBottomTabs: MobileNavItem[] = [];
  for (const viewId of primaryTabPriority) {
    if (mobileBottomTabs.length >= 4) break;
    const found = allMobileNavItems.find((item) => item.id === viewId);
    if (found) mobileBottomTabs.push(found);
  }
  const bottomTabIds = new Set(mobileBottomTabs.map((tab) => tab.id));
  const isMoreTabActive = mobileMenuOpen || !bottomTabIds.has(activeView);
  // Keep bottom "Menu" tab badge calm & actionable (urgent maintenance + active meeting reminders only, not huge static rule totals)
  const moreTabBadgeCount =
    (!bottomTabIds.has('assets') && canViewMenu('assets_maint') ? urgentMaintenanceCount : 0) +
    (!bottomTabIds.has('meetings') && canViewMenu('meetings') ? activeReminders.length : 0);
  const moreTabBadgeUrgency: PendingUrgencyLevel | null =
    !bottomTabIds.has('assets') && urgentMaintenanceCount > 0 ? 'overdue' : null;

  const mobileHeaderSubtitle =
    activeView === 'erp-stock'
      ? activeErpSubLabel || t('menu.erpLive')
      : activeView === 'dashboard'
        ? user.divisionName || translatedRole
        : activeGroupLabel;

  const renderSidebarNav = (isMobileDrawer = false) => {
    const isCompact = !isMobileDrawer && sidebarCollapsed;
    return (
      <nav className="flex-1 overflow-y-auto py-4 px-2.5 space-y-5">
        {navGroups.map((group) => {
          const visibleItems = group.items.filter((it) => it.visible);
          if (visibleItems.length === 0) return null;

          return (
            <div key={group.key} className="space-y-1">
              {!isCompact ? (
                <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.11em] text-[#9BCACA]/85 dark:text-[#64748B] truncate">
                  {group.label}
                </p>
              ) : (
                <div className="mx-2 my-1.5 border-t border-white/12 dark:border-[#232D3B]" />
              )}

              {visibleItems.map((item) => {
                const isActive = activeView === item.id;
                return (
                  <div key={item.id} className="space-y-0.5">
                    <div className="relative flex items-center">
                      {isActive && (
                        <span
                          className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r-full bg-[#5EEAD4] dark:bg-[#45C8C4]"
                          aria-hidden="true"
                        />
                      )}
                      <button
                        type="button"
                        title={isCompact ? item.label : undefined}
                        onClick={() => {
                          setActiveView(item.id);
                          if (isMobileDrawer) {
                            setMobileMenuOpen(false);
                          }
                        }}
                        className={`relative w-full flex items-center ${
                          isCompact ? 'justify-center px-0' : 'justify-between px-3'
                        } h-10 rounded-[8px] text-[13px] transition-colors duration-150 cursor-pointer ${
                          isActive
                            ? 'bg-white/[0.13] dark:bg-[#108486]/18 dark:ring-1 dark:ring-inset dark:ring-[#45C8C4]/22 text-white font-semibold'
                            : 'text-[#CBE6E6] dark:text-[#94A3B8] hover:bg-white/[0.07] dark:hover:bg-white/[0.05] hover:text-white font-medium'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`shrink-0 ${
                              isActive
                                ? 'text-[#5EEAD4] dark:text-[#45C8C4]'
                                : 'text-[#8EC2C2] dark:text-[#64748B]'
                            }`}
                          >
                            {item.icon}
                          </span>
                          {!isCompact && <span className="truncate">{item.label}</span>}
                        </span>

                        {isCompact && item.isErpHub && (
                          <PendingCountBadge
                            count={pendingTxCount}
                            urgency={pendingSummary?.highestUrgency}
                            loading={pendingLoading && !pendingSummary}
                            corner
                            onDarkSurface
                          />
                        )}

                        {isCompact && !item.isErpHub && Boolean(item.count) && (
                          <PendingCountBadge count={item.count || 0} corner onDarkSurface />
                        )}

                        {!isCompact && (
                          <span className="flex items-center gap-1.5 shrink-0 ml-2">
                            {item.isErpHub && (
                              <PendingCountBadge
                                count={pendingTxCount}
                                urgency={pendingSummary?.highestUrgency}
                                loading={pendingLoading && !pendingSummary}
                                onDarkSurface
                              />
                            )}
                            {Boolean(item.count) && (
                              <span className="font-mono tabular-nums text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white/[0.12] text-[#7CEEE0] dark:bg-[#1A222D] dark:text-[#45C8C4] dark:border dark:border-[#232D3B]">
                                {formatBadgeCount(item.count || 0)}
                              </span>
                            )}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </nav>
    );
  };

  return (
    <div
      className={`${
        activeView === 'chat' ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      } bg-[var(--bg)] text-[var(--text)] flex`}
    >
      {/* Desktop Fixed Left Sidebar — Corporate Deep Marine Teal echoing Login Page */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-screen bg-[linear-gradient(180deg,#042F42_0%,#074659_55%,#0C6672_100%)] dark:bg-[linear-gradient(180deg,#0F141B_0%,#0D1218_100%)] text-white border-r border-[#5EEAD4]/15 dark:border-[#232D3B] transition-[width] duration-200 ease-out z-30 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div
          className={`h-16 border-b border-white/[0.1] dark:border-[#232D3B] flex items-center ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <BrandLogo size="sm" variant="onDark" accentScheme="tosca" showText={!sidebarCollapsed} />
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={t('menu.collapseSidebar')}
              aria-label={t('menu.collapseSidebar')}
              className="p-1.5 rounded-[8px] text-[#9BCACA] dark:text-[#94A3B8] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {renderSidebarNav(false)}

        <div className="border-t border-white/[0.1] dark:border-[#232D3B] p-2.5">
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={t('menu.expandSidebar')}
              aria-label={t('menu.expandSidebar')}
              className="w-full h-10 flex items-center justify-center rounded-[8px] text-[#9BCACA] dark:text-[#94A3B8] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          ) : (
            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] bg-white/[0.07] border border-white/[0.08] dark:bg-[#131921] dark:border-[#232D3B]">
              <div className="w-8 h-8 rounded-[6px] bg-[#5EEAD4] text-[#042A35] dark:bg-[#108486] dark:text-white flex items-center justify-center text-xs font-bold shrink-0">
                {getUserInitials(user.displayName)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-white truncate">
                  {user.displayName}
                </p>
                <p className="text-[11px] text-[#A8D5D5] dark:text-[#94A3B8] truncate">
                  {translatedRole} · {user.divisionName || t('common.general')}
                </p>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Right Shell: Sticky Header + Main Content */}
      <div
        className={`flex-1 min-w-0 flex flex-col ${
          activeView === 'chat' ? 'min-h-0 overflow-hidden' : ''
        }`}
      >
        {/* Native Mobile PWA Top App Bar (< lg) */}
        <MobileTopBar
          title={activePageLabel}
          subtitle={mobileHeaderSubtitle}
          totalNotifCount={totalNotifCount}
          notifUrgency={pendingSummary?.highestUrgency}
          userInitials={getUserInitials(user.displayName)}
          userName={user.displayName}
          onLogoClick={() => {
            if (canViewMenu('dashboard')) {
              setActiveView('dashboard');
            } else {
              setMobileMenuOpen(true);
            }
          }}
          onOpenSearch={() => {
            setMobileAccountOpen(false);
            setMobileMenuOpen(false);
            setMobileNotifOpen(false);
            setGlobalSearchOpen(true);
          }}
          onOpenNotifications={() => {
            setMobileAccountOpen(false);
            setMobileMenuOpen(false);
            setMobileNotifOpen(true);
          }}
          onOpenAccount={() => {
            setMobileNotifOpen(false);
            setMobileMenuOpen(false);
            setMobileAccountOpen(true);
          }}
        />

        {/* Desktop Top Header (64px, lg+) */}
        <header className="hidden lg:flex h-16 shrink-0 sticky top-0 z-20 bg-[var(--surface)] border-b border-[var(--border)] px-6 items-center justify-between gap-3">
          {/* Left: Breadcrumb */}
          <div className="flex items-center gap-2.5 min-w-0">
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1.5 text-sm min-w-0"
            >
              <span className="text-[var(--text-muted)] whitespace-nowrap shrink-0">
                {activeGroupLabel}
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span className="font-display font-semibold text-[var(--text)] truncate">
                {activePageLabel}
              </span>
              {activeErpSubLabel && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  <span className="text-xs font-medium text-[var(--text-muted)] truncate">
                    {activeErpSubLabel}
                  </span>
                </>
              )}
            </nav>
          </div>

          {/* Right: Global Search (Ctrl+K), Language Pill, Theme Toggle, Notifications, User Profile */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setGlobalSearchOpen(true)}
              title={tr(
                'Pencarian global lintas SOP, Rapat, Aset, dan ERP (Ctrl+K)',
                'Global search across SOPs, Meetings, Assets & ERP (Ctrl+K)',
                'SOP・会議・資産・ERPを横断検索 (Ctrl+K)'
              )}
              className="inline-flex items-center gap-2 h-9 px-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] hover:border-[var(--text-muted)] text-xs text-[var(--text-muted)] hover:text-[var(--text)] transition-colors cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">
                {tr('Cari cepat...', 'Quick search...', 'クイック検索...')}
              </span>
              <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[var(--text-subtle)]">
                Ctrl+K
              </kbd>
            </button>
            <LanguageSwitcher />
            <ThemeToggleButton iconOnly />

            {/* Notifications Popover */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifPopoverOpen((v) => !v);
                  setProfileMenuOpen(false);
                }}
                aria-label={t('menu.notifications')}
                title={t('menu.notifications')}
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] hover:border-[var(--text-muted)] transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {totalNotifCount > 0 && (
                  <span
                    className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full font-mono tabular-nums text-[10px] font-bold flex items-center justify-center ${
                      pendingSummary?.highestUrgency === 'overdue'
                        ? 'bg-[var(--danger)] text-[var(--on-danger)]'
                        : 'bg-[var(--accent)] text-[var(--on-accent)]'
                    }`}
                  >
                    {formatBadgeCount(totalNotifCount)}
                  </span>
                )}
              </button>

              {notifPopoverOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-[var(--modal-shadow)] dark:shadow-xl overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-[var(--border)] flex items-center justify-between">
                    <span className="font-display text-xs font-semibold text-[var(--text)]">
                      {t('menu.notifications')}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-[var(--text-muted)]">
                      {formatBadgeCount(totalNotifCount)}
                    </span>
                  </div>
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-[var(--border)]">
                    <HeaderPendingDropdownSection
                      summary={pendingSummary}
                      loading={pendingLoading}
                      error={pendingError}
                      onSelectRule={handleSelectPendingRule}
                      onRetry={() => void refreshPending(true)}
                    />
                    {totalNotifCount === 0 &&
                    !pendingLoading &&
                    !pendingError &&
                    (!pendingSummary ||
                      !Array.isArray(pendingSummary.allowedRuleIds) ||
                      pendingSummary.allowedRuleIds.length === 0) ? (
                      <div className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                        {t('menu.noNotifications')}
                      </div>
                    ) : (
                      <>
                        {activeReminders.map((mtg) => (
                          <button
                            key={mtg.id}
                            type="button"
                            onClick={() => {
                              setSelectedMeetingId(mtg.id);
                              setActiveView('meetings');
                              setNotifPopoverOpen(false);
                            }}
                            className="w-full text-left px-4 py-3 hover:bg-[var(--surface-2)] transition-colors flex items-start gap-2.5 cursor-pointer"
                          >
                            <BellRing className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-[var(--text)] truncate">
                                {mtg.title}
                              </p>
                              <p className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono tabular-nums">
                                {mtg.startTime}–{mtg.endTime}
                                {mtg.location ? ` · ${mtg.location}` : ''}
                              </p>
                            </div>
                          </button>
                        ))}
                        {urgentMaintenanceCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveView('assets');
                              setNotifPopoverOpen(false);
                            }}
                            className="w-full text-left px-4 py-3 hover:bg-[var(--surface-2)] transition-colors flex items-start gap-2.5 cursor-pointer"
                          >
                            <Wrench className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5" />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-[var(--text)]">
                                {t('menu.urgentMaintenance')}
                              </p>
                              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                {t('dashboard.kpi.urgentCount', { count: urgentMaintenanceCount })}
                              </p>
                            </div>
                          </button>
                        )}
                        {unreadSpecialNotifs.slice(0, 4).map((sn) => (
                          <button
                            key={sn.id}
                            type="button"
                            onClick={() => {
                              setActiveView('notifications');
                              setNotifPopoverOpen(false);
                            }}
                            className="w-full text-left px-4 py-3 hover:bg-[var(--surface-2)] transition-colors flex items-start gap-2.5 cursor-pointer"
                          >
                            <Bell className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-[var(--text)] truncate">
                                {sn.title}
                              </p>
                              <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                {sn.recipientName} · {sn.senderName}
                              </p>
                            </div>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                  <div className="p-2 border-t border-[var(--border)] bg-[var(--surface-2)]/60">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveView('notifications');
                        setNotifPopoverOpen(false);
                      }}
                      className="w-full h-8 px-3 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
                    >
                      {t('menu.openNotificationCenter')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Dropdown */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen((v) => !v);
                  setNotifPopoverOpen(false);
                }}
                aria-label={t('menu.profile')}
                className="inline-flex items-center gap-2 h-9 pl-1.5 pr-2.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] hover:border-[var(--text-muted)] transition-colors cursor-pointer"
              >
                <span className="w-6 h-6 rounded-md bg-[var(--accent)] text-[var(--on-accent)] text-[11px] font-bold flex items-center justify-center shrink-0">
                  {getUserInitials(user.displayName)}
                </span>
                <span className="hidden md:inline text-xs font-semibold text-[var(--text)] max-w-[120px] truncate">
                  {user.displayName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-[var(--modal-shadow)] dark:shadow-xl py-1.5 z-50">
                  <div className="px-3.5 py-2.5 border-b border-[var(--border)]">
                    <p className="text-xs font-semibold text-[var(--text)] truncate">
                      {user.displayName}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {translatedRole} · {user.divisionName || t('common.general')}
                    </p>
                  </div>
                  <div className="p-1.5 space-y-0.5">
                    <PWAInstallButton
                      variant="menu-item"
                      onActionComplete={() => setProfileMenuOpen(false)}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void exportUserManualPdf();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] rounded-lg transition-colors cursor-pointer text-left"
                    >
                      <FileDown className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                      <span className="truncate">
                        {tr('Panduan Pengguna (PDF)', 'User Manual (PDF)', '操作マニュアル (PDF)')}
                      </span>
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          void exportDeploymentOnboardingManualPdf();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] rounded-lg transition-colors cursor-pointer text-left"
                      >
                        <Server className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                        <span className="truncate">
                          {tr('Panduan Setup & VPS (PDF)', 'Setup & VPS Guide (PDF)', '導入・VPSガイド (PDF)')}
                        </span>
                      </button>
                    )}
                    {!isBootstrapAdminEmail(user.email) && (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setPwError(null);
                          setPwSuccess(null);
                          setPwCurrent('');
                          setPwNext('');
                          setPwConfirm('');
                          setPwModalOpen(true);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] rounded-lg transition-colors cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>{tr('Ganti Kata Sandi', 'Change Password', 'パスワード変更')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] rounded-lg transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{t('menu.signOut')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Active Meeting Reminder Banner (Global across all tabs) */}
        {visibleReminders.length > 0 && (
          <div className="bg-[var(--warning-soft)] border-b border-[var(--warning)]/30 px-4 sm:px-6 py-2.5">
            <div className="max-w-7xl mx-auto space-y-2">
              {visibleReminders.slice(0, 2).map((mtg) => {
                const diffMin = Math.round((mtg.startAtMs - nowMs) / 60_000);
                const timingText =
                  diffMin > 0
                    ? t('banners.startsInMin', { count: diffMin })
                    : diffMin === 0
                      ? t('banners.startsNow')
                      : t('banners.inProgressAgo', { count: Math.abs(diffMin) });
                return (
                  <div
                    key={mtg.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[var(--text)]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <BellRing className="w-4 h-4 text-[var(--warning)] shrink-0" />
                      <span className="truncate">
                        <strong>{t('banners.meetingReminderLabel')}</strong> {mtg.title} —{' '}
                        {timingText} (
                        <span className="font-mono tabular-nums">
                          {mtg.startTime}–{mtg.endTime}
                        </span>
                        {mtg.location ? ` · ${mtg.location}` : ''})
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMeetingId(mtg.id);
                          setActiveView('meetings');
                        }}
                        className="h-7 px-3 text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {t('banners.openMeeting')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDismissedReminderIds((prev) => [...prev, mtg.id])
                        }
                        className="text-[var(--text-muted)] hover:text-[var(--text)] font-medium cursor-pointer"
                      >
                        {t('common.close')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Initial Empty Workspace Bootstrap Banner for Super Admin */}
        {!dataLoading && divisions.length === 0 && user.role === 'Super Admin' && (
          <div className="bg-[var(--surface)] border-b border-[var(--border)] px-4 sm:px-6 py-3">
            <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-[var(--text-muted)]">
                <strong className="text-[var(--text)]">{t('banners.newWorkspaceTitle')}</strong>{' '}
                {t('banners.newWorkspaceDesc')}
              </div>
              <button
                type="button"
                disabled={Boolean(seedingLabel)}
                onClick={handleSeedDemo}
                className="inline-flex items-center gap-2 h-9 px-4 text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {seedingLabel ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5" />
                )}
                <span>{seedingLabel || t('banners.seedInitialSop')}</span>
              </button>
            </div>
          </div>
        )}

        {seedError && (
          <div className="bg-[var(--danger-soft)] border-b border-[var(--danger)]/30 px-4 sm:px-6 py-2.5 text-xs text-[var(--danger)] flex items-center justify-between gap-3">
            <span>
              {t('common.dataIssue')}: {seedError}
            </span>
            <button
              type="button"
              onClick={() => setSeedError(null)}
              className="font-semibold hover:underline cursor-pointer shrink-0"
            >
              {t('common.close')}
            </button>
          </div>
        )}

        {/* Main Content Area — clear fixed mobile bottom tab bar on all views including full-height chat */}
        <main
          className={`flex-1 min-w-0 ${
            activeView === 'chat'
              ? 'min-h-0 flex flex-col overflow-hidden pb-[calc(61px+env(safe-area-inset-bottom))] lg:pb-0'
              : 'pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-0'
          }`}
        >
          {!isActiveViewPermitted ? (
            <AccessDeniedView
              menuLabel={activePageLabel}
              roleCode={rbacSession?.role.code}
              roleName={rbacSession?.role.name}
              onGoHome={() => setActiveView(pickFirstPermittedView(rbacPerms))}
            />
          ) : (
            <>
              {activeView === 'chat' && (
                <ChatQaView
                  key={user.rbacUserId || user.uid}
                  user={user}
                  idToken={idToken}
                  divisions={divisions}
                  directory={directory}
                  sops={sops}
                  pinnedCharts={pinnedCharts}
                  onPinChart={async (payload: CreatePinnedChartInput) => {
                    const saved = await createPinnedChart(user, {
                      ...payload,
                      displayOrder: pinnedCharts.length,
                    });
                    setPinnedCharts((prev) =>
                      sortPinnedCharts([saved, ...prev.filter((c) => c.id !== saved.id)])
                    );
                  }}
                  onOpenDashboard={() => setActiveView('dashboard')}
                  onOpenSopCitation={handleOpenSopCitation}
                  pendingQuestion={pendingChatQuestion}
                  onConsumePendingQuestion={() => setPendingChatQuestion(null)}
                />
              )}

              {activeView === 'dashboard' && (
                <ExecutiveDashboardView
                  user={user}
                  sops={sops}
                  meetings={meetings}
                  assets={assets}
                  urgentMaintenanceCount={urgentMaintenanceCount}
                  activeRemindersCount={activeReminders.length}
                  pinnedCharts={pinnedCharts}
                  loading={dataLoading}
                  appDark={appDark}
                  pendingSummary={pendingSummary}
                  pendingLoading={pendingLoading}
                  pendingError={pendingError}
                  onSelectPendingRule={handleSelectPendingRule}
                  onRefreshPending={() => void refreshPending(true)}
                  idToken={idToken}
                  onNavigateErpModule={(mod) => {
                    setActiveErpModule(mod);
                    setErpNavNonce((n) => n + 1);
                    setActiveView('erp-stock');
                  }}
                  onNavigateView={(view) => setActiveView(view)}
                  onOpenSop={(sop) => {
                    setModalSop(sop);
                    setModalMode('read');
                    setModalHighlightSection(undefined);
                    setModalRevisionContext(null);
                    setModalOpen(true);
                  }}
                  onRefresh={async () => {
                    const fresh = await fetchAccessiblePinnedCharts(user);
                    setPinnedCharts(fresh);
                    void refreshPending(true);
                  }}
                  onUpdatePinned={async (doc: PinnedChartDocument, patch: UpdatePinnedChartInput) => {
                    const updated = await updatePinnedChart(doc, patch);
                    setPinnedCharts((prev) =>
                      sortPinnedCharts(prev.map((c) => (c.id === updated.id ? updated : c)))
                    );
                  }}
                  onDeletePinned={async (chartId: string) => {
                    await deletePinnedChart(chartId);
                    setPinnedCharts((prev) => prev.filter((c) => c.id !== chartId));
                  }}
                  onAskAiQuestion={(question) => {
                    if (question.trim()) {
                      setPendingChatQuestion(question);
                    }
                    setActiveView('chat');
                  }}
                />
              )}

              {activeView === 'repository' && (
                <SopRepositoryView
                  user={user}
                  divisions={divisions}
                  departments={departments}
                  sops={sops}
                  onSelectSop={(sop, mode) => {
                    setModalSop(sop);
                    setModalMode(mode);
                    setModalHighlightSection(undefined);
                    setModalRevisionContext(null);
                    setModalOpen(true);
                  }}
                  onCreateNewSop={() => {
                    setModalSop(null);
                    setModalMode('edit');
                    setModalHighlightSection(undefined);
                    setModalRevisionContext(null);
                    setModalOpen(true);
                  }}
                />
              )}

              {activeView === 'sop-compliance' && (
                <SopComplianceGuardView
                  idToken={idToken}
                  sops={sops}
                  onOpenSop={(sop) => {
                    setModalSop(sop);
                    setModalMode('read');
                    setModalHighlightSection(undefined);
                    setModalRevisionContext(null);
                    setModalOpen(true);
                  }}
                  onInspectErp={(target) => {
                    setGlobalInspectTarget(target);
                  }}
                  onAskAiQuestion={(question) => {
                    if (question.trim()) {
                      setPendingChatQuestion(question);
                    }
                    setActiveView('chat');
                  }}
                  onViolationCountChange={setComplianceViolationCount}
                />
              )}

              {activeView === 'notifications' && (
                <NotificationCenterView
                  user={user}
                  idToken={idToken}
                  divisions={divisions}
                  directory={directory}
                  sops={sops}
                  meetings={meetings}
                  schedules={maintenanceSchedules}
                  notifications={notifications}
                  onNotificationsChange={setNotifications}
                  initialDraft={pendingReminderDraft}
                  onClearInitialDraft={() => setPendingReminderDraft(null)}
                  onNavigateSource={handleNavigateNotificationSource}
                />
              )}

              {activeView === 'meetings' && (
                <MeetingView
                  user={user}
                  idToken={idToken}
                  divisions={divisions}
                  departments={departments}
                  directory={directory}
                  meetings={meetings}
                  initialSelectedMeetingId={selectedMeetingId}
                  onClearInitialSelection={() => setSelectedMeetingId(null)}
                  onMeetingsChange={setMeetings}
                  onConvertMinutesToSop={(notes, titleHint, meetingId) => {
                    setAiPrefill({ notes, titleHint, meetingId });
                    setActiveView('ai-studio');
                  }}
                  onSopCreated={(saved) => {
                    setSops((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
                  }}
                  onOpenLinkedSop={(sopId) => {
                    void handleOpenSopCitation(sopId);
                  }}
                  browserNotifPermission={browserNotifPermission}
                  onRequestBrowserNotif={handleRequestBrowserNotif}
                  onSendReminder={handleTriggerReminderDraft}
                />
              )}

              {activeView === 'assets' && (
                <AssetMaintenanceView
                  user={user}
                  idToken={idToken}
                  divisions={divisions}
                  directory={directory}
                  assets={assets}
                  schedules={maintenanceSchedules}
                  loading={dataLoading}
                  rbacPermissions={rbacPerms}
                  roleCode={rbacSession?.role.code}
                  roleName={rbacSession?.role.name}
                  onAssetsChange={setAssets}
                  onSchedulesChange={setMaintenanceSchedules}
                  onAskAiQuestion={(question) => {
                    setPendingChatQuestion(question);
                    setActiveView('chat');
                  }}
                  onSendReminder={handleTriggerReminderDraft}
                />
              )}

              {activeView === 'erp-stock' && (
                <ErpStockView
                  idToken={idToken}
                  user={user}
                  // [ACCESS-CONTROL] Hanya username 'administrator' (role Administrator) yang boleh melihat/mengatur tombol mode Live/Demo & koneksi database
                  isSystemAdmin={Boolean(
                    (rbacSession?.role?.isSystemAdmin || rbacSession?.role?.code === 'ADM01') &&
                      rbacSession?.user?.username?.trim().toLowerCase() === 'administrator'
                  )}
                  directory={directory}
                  activeModuleExternal={activeErpModule}
                  erpNavNonce={erpNavNonce}
                  onActiveModuleChange={setActiveErpModule}
                  pendingSummary={pendingSummary}
                  pendingNavTarget={pendingErpNavTarget}
                  onClearPendingNav={() => setPendingErpNavTarget(null)}
                  rbacPermissions={rbacPerms}
                  pinnedCharts={pinnedCharts}
                  onPinChart={async (payload: CreatePinnedChartInput) => {
                    const saved = await createPinnedChart(user, {
                      ...payload,
                      displayOrder: pinnedCharts.length,
                    });
                    setPinnedCharts((prev) =>
                      sortPinnedCharts([saved, ...prev.filter((c) => c.id !== saved.id)])
                    );
                  }}
                  onOpenDashboard={() => setActiveView('dashboard')}
                  onAskAiQuestion={(question) => {
                    setPendingChatQuestion(question);
                    setActiveView('chat');
                  }}
                />
              )}

              {activeView === 'ai-studio' && canWrite && (
                <AiStudioView
                  user={user}
                  idToken={idToken}
                  divisions={divisions}
                  departments={departments}
                  directory={directory}
                  sops={sops}
                  prefillNotes={aiPrefill}
                  onClearPrefill={() => setAiPrefill(null)}
                  onSopCreated={(saved) => {
                    setSops((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
                  }}
                  onMeetingSopLinked={(meetingId, saved) => {
                    setMeetings((prev) =>
                      prev.map((m) =>
                        m.id === meetingId
                          ? {
                              ...m,
                              linkedSopId: saved.id,
                              linkedSopDocNumber: saved.docNumber,
                              linkedSopTitle: saved.title,
                              linkedSops: [
                                ...(m.linkedSops || []).filter((r) => r.sopId !== saved.id),
                                {
                                  sopId: saved.id,
                                  docNumber: saved.docNumber,
                                  title: saved.title,
                                  createdAtIso: new Date().toISOString(),
                                },
                              ],
                            }
                          : m
                      )
                    );
                  }}
                  onOrgUpdated={() => loadWorkspaceData(user)}
                />
              )}

              {activeView === 'user-login' && canManageUsers && (
                <UserLoginManagementView
                  idToken={idToken}
                  currentUserId={rbacSession?.user.id}
                  permissions={rbacPerms}
                  divisions={divisions}
                  onNavigateUserRole={() => setActiveView('user-role')}
                  onUsersMutated={async () => {
                    await refreshRbacProfile();
                    void refreshPending(true);
                  }}
                />
              )}

              {activeView === 'user-role' && canManageRoles && (
                <UserRoleManagementView
                  idToken={idToken}
                  permissions={rbacPerms}
                  onNavigateUserLogin={() => setActiveView('user-login')}
                  onPermissionsMutated={async () => {
                    await refreshRbacProfile();
                    void refreshPending(true);
                  }}
                />
              )}

              {activeView === 'admin' && isAdmin && (
                <AdminDashboardView
                  user={user}
                  idToken={idToken}
                  divisions={divisions}
                  departments={departments}
                  directory={directory}
                  sops={sops}
                  seedingLabel={seedingLabel}
                  onSeedDemo={handleSeedDemo}
                  onOpenSop={(sop) => {
                    setModalSop(sop);
                    setModalMode('read');
                    setModalHighlightSection(undefined);
                    setModalRevisionContext(null);
                    setModalOpen(true);
                  }}
                  onDraftFromQuestion={(notes, titleHint, logIds) => {
                    setAiPrefill({ notes, titleHint, logIds });
                    setActiveView('ai-studio');
                  }}
                  onReviseSopFromFeedback={(sopDoc, feedbackLogs) => {
                    setModalSop(sopDoc);
                    setModalMode('edit');
                    setModalHighlightSection(undefined);
                    setModalRevisionContext({ feedbackLogs });
                    setModalOpen(true);
                  }}
                  onOrgUpdated={() => loadWorkspaceData(user)}
                  refreshTick={adminRefreshTick}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Native Mobile Bottom Navigation Bar (< lg) */}
      <MobileBottomNav
        tabs={mobileBottomTabs}
        activeView={activeView}
        isMoreActive={isMoreTabActive}
        moreBadgeCount={moreTabBadgeCount}
        moreBadgeUrgency={moreTabBadgeUrgency}
        onSelectTab={(viewId) => {
          setMobileMenuOpen(false);
          setMobileNotifOpen(false);
          setMobileAccountOpen(false);
          setActiveView(viewId as ActiveView);
        }}
        onOpenMore={() => {
          setMobileNotifOpen(false);
          setMobileAccountOpen(false);
          setMobileMenuOpen((v) => !v);
        }}
      />

      {/* Native Mobile App Menu Bottom Sheet (< lg) */}
      <MobileAppMenuSheet
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        activeView={activeView}
        activeErpModule={activeErpModule}
        allItems={allMobileNavItems}
        canViewErp={canViewAnyErp}
        erpQuickModules={mobileErpQuickModules}
        erpPendingCount={pendingTxCount}
        erpPendingUrgency={pendingSummary?.highestUrgency}
        erpPendingLoading={pendingLoading && !pendingSummary}
        onSelectView={(viewId) => {
          setActiveView(viewId as ActiveView);
        }}
        onSelectErpModule={(moduleId) => {
          setActiveErpModule(moduleId);
          setErpNavNonce((n) => n + 1);
          setActiveView('erp-stock');
        }}
        onOpenGlobalSearch={() => {
          setGlobalSearchOpen(true);
        }}
      />

      {/* Native Mobile Account & Preferences Bottom Sheet (< lg) */}
      <MobileAccountSheet
        open={mobileAccountOpen}
        onClose={() => setMobileAccountOpen(false)}
        userInitials={getUserInitials(user.displayName)}
        displayName={user.displayName}
        roleLabel={translatedRole}
        divisionLabel={user.divisionName || t('common.general')}
        canChangePassword={!isBootstrapAdminEmail(user.email)}
        onChangePassword={() => {
          setPwError(null);
          setPwSuccess(null);
          setPwCurrent('');
          setPwNext('');
          setPwConfirm('');
          setPwModalOpen(true);
        }}
        canDownloadAdminManual={isAdmin}
        onDownloadUserManual={() => void exportUserManualPdf()}
        onDownloadAdminManual={() => void exportDeploymentOnboardingManualPdf()}
        onSignOut={handleSignOut}
      />

      {/* Native Mobile Notifications Bottom Sheet (< lg) */}
      <MobileBottomSheet
        open={mobileNotifOpen}
        onClose={() => setMobileNotifOpen(false)}
        title={t('menu.notifications')}
        subtitle={
          totalNotifCount > 0
            ? tr(
                `${formatBadgeCount(totalNotifCount)} item perlu perhatian Anda`,
                `${formatBadgeCount(totalNotifCount)} items need your attention`,
                `${formatBadgeCount(totalNotifCount)}件の通知があります`
              )
            : t('menu.noNotifications')
        }
      >
        <div className="divide-y divide-[var(--border)]">
          <HeaderPendingDropdownSection
            summary={pendingSummary}
            loading={pendingLoading}
            error={pendingError}
            onSelectRule={handleSelectPendingRule}
            onRetry={() => void refreshPending(true)}
          />
          {totalNotifCount === 0 &&
          !pendingLoading &&
          !pendingError &&
          (!pendingSummary ||
            !Array.isArray(pendingSummary.allowedRuleIds) ||
            pendingSummary.allowedRuleIds.length === 0) ? (
            <div className="px-5 py-8 text-center text-xs text-[var(--text-muted)]">
              {t('menu.noNotifications')}
            </div>
          ) : (
            <>
              {activeReminders.map((mtg) => (
                <button
                  key={mtg.id}
                  type="button"
                  onClick={() => {
                    setSelectedMeetingId(mtg.id);
                    setActiveView('meetings');
                    setMobileNotifOpen(false);
                  }}
                  className="w-full text-left px-5 py-3.5 active:bg-[var(--surface-2)] transition-colors flex items-start gap-3 cursor-pointer"
                >
                  <BellRing className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[var(--text)] truncate">{mtg.title}</p>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono tabular-nums">
                      {mtg.startTime}–{mtg.endTime}
                      {mtg.location ? ` · ${mtg.location}` : ''}
                    </p>
                  </div>
                </button>
              ))}
              {urgentMaintenanceCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveView('assets');
                    setMobileNotifOpen(false);
                  }}
                  className="w-full text-left px-5 py-3.5 active:bg-[var(--surface-2)] transition-colors flex items-start gap-3 cursor-pointer"
                >
                  <Wrench className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[var(--text)]">
                      {t('menu.urgentMaintenance')}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {t('dashboard.kpi.urgentCount', { count: urgentMaintenanceCount })}
                    </p>
                  </div>
                </button>
              )}
              {unreadSpecialNotifs.slice(0, 6).map((sn) => (
                <button
                  key={sn.id}
                  type="button"
                  onClick={() => {
                    setActiveView('notifications');
                    setMobileNotifOpen(false);
                  }}
                  className="w-full text-left px-5 py-3.5 active:bg-[var(--surface-2)] transition-colors flex items-start gap-3 cursor-pointer"
                >
                  <Bell className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[var(--text)] truncate">{sn.title}</p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {sn.recipientName} · {sn.senderName}
                    </p>
                  </div>
                </button>
              ))}
            </>
          )}
        </div>
        <div className="p-4 border-t border-[var(--border)] bg-[var(--surface-2)]/50">
          <button
            type="button"
            onClick={() => {
              setActiveView('notifications');
              setMobileNotifOpen(false);
            }}
            className="w-full h-11 px-4 rounded-xl text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] active:scale-[0.99] transition-all cursor-pointer"
          >
            {t('menu.openNotificationCenter')}
          </button>
        </div>
      </MobileBottomSheet>

      <OfflineIndicator />

      {pendingToastVisible && pendingSummary && pendingSummary.totalCount > 0 && (
        <PendingSummaryToast
          totalCount={pendingSummary.totalCount}
          highestUrgency={pendingSummary.highestUrgency}
          onViewDashboard={() => {
            setActiveView('dashboard');
            setPendingToastVisible(false);
          }}
          onDismiss={() => setPendingToastVisible(false)}
        />
      )}

      {modalOpen && (
        <SopDetailModal
          sop={modalSop}
          initialMode={modalMode}
          highlightSection={modalHighlightSection}
          user={user}
          idToken={idToken}
          divisions={divisions}
          departments={departments}
          directory={directory}
          allSops={sops}
          revisionContext={modalRevisionContext}
          onFeedbackLogsResolved={() => {
            setModalRevisionContext(null);
            setAdminRefreshTick((n) => n + 1);
          }}
          onClose={() => {
            setModalOpen(false);
            setModalRevisionContext(null);
          }}
          onSaved={(saved) => {
            setSops((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
            setAdminRefreshTick((n) => n + 1);
          }}
          onDeleted={(sopId) => {
            setSops((prev) => prev.filter((s) => s.id !== sopId));
          }}
          onOrgUpdated={() => loadWorkspaceData(user)}
        />
      )}

      {pwModalOpen && !isBootstrapAdminEmail(user.email) && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr('Ganti Kata Sandi', 'Change Password', 'パスワード変更')}
        >
          <div className="w-full max-w-sm rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-[var(--modal-shadow)] overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[var(--accent-text)]" />
                <h2 className="font-display text-sm font-semibold text-[var(--text)]">
                  {tr('Ganti Kata Sandi', 'Change Password', 'パスワード変更')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setPwModalOpen(false)}
                className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-2)] cursor-pointer"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitOwnPassword} className="p-5 space-y-3.5">
              {pwError && (
                <div className="p-2.5 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-xs text-[var(--danger)]">
                  {pwError}
                </div>
              )}
              {pwSuccess && (
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300">
                  {pwSuccess}
                </div>
              )}
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[var(--text-muted)]">
                  {tr('Kata Sandi Saat Ini', 'Current Password', '現在のパスワード')}
                </label>
                <input
                  type="password"
                  required
                  value={pwCurrent}
                  onChange={(e) => setPwCurrent(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-[var(--input-bg)] border border-[var(--border-strong)] text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[var(--text-muted)]">
                  {tr(
                    'Kata Sandi Baru (min. 6 karakter)',
                    'New Password (min. 6 characters)',
                    '新しいパスワード（6文字以上）'
                  )}
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={pwNext}
                  onChange={(e) => setPwNext(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-[var(--input-bg)] border border-[var(--border-strong)] text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[var(--text-muted)]">
                  {tr('Ulangi Kata Sandi Baru', 'Confirm New Password', '新しいパスワード（確認）')}
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={pwConfirm}
                  onChange={(e) => setPwConfirm(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-[var(--input-bg)] border border-[var(--border-strong)] text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwModalOpen(false)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] cursor-pointer"
                >
                  {t('common.close')}
                </button>
                <button
                  type="submit"
                  disabled={pwSaving || !pwCurrent || pwNext.length < 6 || !pwConfirm}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  {pwSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{tr('Simpan Kata Sandi', 'Save Password', 'パスワードを保存')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Global Cross-Module Search Modal (Ctrl+K / Cmd+K) */}
      <GlobalSearchModal
        isOpen={globalSearchOpen}
        onClose={() => setGlobalSearchOpen(false)}
        idToken={idToken}
        sops={sops}
        meetings={meetings}
        assets={assets}
        onSelectSop={(sop) => {
          setModalSop(sop);
          setModalMode('read');
          setModalHighlightSection(undefined);
          setModalRevisionContext(null);
          setModalOpen(true);
        }}
        onSelectMeeting={(meetingId) => {
          setSelectedMeetingId(meetingId);
          setActiveView('meetings');
        }}
        onSelectAssets={() => setActiveView('assets')}
        onSelectErpStock={() => {
          setActiveErpModule('stock');
          setErpNavNonce((n) => n + 1);
          setActiveView('erp-stock');
        }}
        onInspectErp={(target) => setGlobalInspectTarget(target)}
      />

      {/* Global ERP Document / Contact Detail Modal (opened from Global Search) */}
      <ErpDocDetailModal
        target={globalInspectTarget}
        idToken={idToken}
        onClose={() => setGlobalInspectTarget(null)}
        // [ACCESS-CONTROL] Sembunyikan tombol unduh bridge untuk akun selain username 'administrator'
        onDownloadBridge={
          Boolean(
            (rbacSession?.role?.isSystemAdmin || rbacSession?.role?.code === 'ADM01') &&
              rbacSession?.user?.username?.trim().toLowerCase() === 'administrator'
          )
            ? handleDownloadErpBridge
            : undefined
        }
      />
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <ThemeProvider>
        <ErrorBoundary>
          <SopBrainApp />
        </ErrorBoundary>
      </ThemeProvider>
    </I18nProvider>
  );
}
