import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import multer from 'multer';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  analyzeModuleImageWithAi,
  buildRetrievalQuery,
  checkPrePublishConflictsWithAi,
  conductHandoverInterview,
  detectSopConflictsWithAi,
  embedSopLogicalChunks,
  formatGeminiErrorMessage,
  generateGroundedSopAnswer,
  isConversationalOrGreetingQuery,
  reviseSopWithFeedbackAi,
  streamGroundedSopAnswer,
  structureSopWithAi,
  summarizeVisualPdfAttachment,
  tryEmbedText,
} from './server/ai.ts';
import {
  analyzeMeetingTranscriptWithAi,
  resolveAllowedAudioMime,
  transcribeMeetingAudioChunk,
} from './server/meetingAudioAi.ts';
import {
  buildAssetMaintenanceAiContext,
  isAssetMaintenanceQuery,
  type AssetMaintenanceAiContext,
} from './server/assetAiContext.ts';
import {
  ACTIVE_ERP_CUTOFF_DATE,
  buildErpCombinedAiContext,
  invalidateErpStockCache,
  isErpAnyQuery,
  queryErpAssetsData,
  queryErpContactProfile,
  queryErpDocumentDetail,
  queryErpEmployees,
  queryErpExecutivePulse,
  queryErpFinanceData,
  queryErpGlobalSearch,
  queryErpPurchasingData,
  queryErpSalesData,
  queryErpWarehouseStock,
  queryErpWarehousesMaster,
  testErpMysqlConnection,
  type ErpDocDetailType,
  type ErpStockAiContext,
} from './server/erpMysql.ts';
import {
  deleteEmbeddedDemoDb,
  getEmbeddedDemoStatusInfo,
  isEmbeddedDemoModeActive,
  rebuildEmbeddedDemoDb,
  setEmbeddedDemoMode,
} from './server/erpEmbeddedDemoDb.ts';
import {
  createComplianceRule,
  deleteComplianceRule,
  evaluateComplianceGuard,
  extractComplianceRulesFromSop,
  listComplianceRules,
  resetDefaultComplianceRules,
  updateComplianceRule,
  type UpsertComplianceRuleInput,
} from './server/complianceGuard.ts';
import {
  buildAccurateAiContext,
  invalidateAccurateCache,
  isAccurateProviderActive,
  queryAccurateAssetsData,
  queryAccurateFinanceData,
  queryAccuratePurchasingData,
  queryAccurateSalesData,
  queryAccurateWarehousesMaster,
  queryAccurateWarehouseStock,
  testAccurateConnection,
} from './server/erpAccurate.ts';
import { invalidateErpSalesBiCache, queryErpSalesBiData } from './server/erpSalesBi.ts';
import {
  invalidateErpPurchasingBiCache,
  queryErpPurchasingBiData,
} from './server/erpPurchasingBi.ts';
import {
  invalidateErpInventoryBiCache,
  queryErpInventoryBiData,
} from './server/erpInventoryBi.ts';
import {
  invalidateErpProductionBiCache,
  queryErpProductionBiData,
} from './server/erpProductionBi.ts';
import {
  dispatchMultiChannelNotification,
  getNotificationGatewayStatus,
  type CalendarEventInput,
  type DispatchNotificationRequest,
} from './server/notificationDispatcher.ts';
import {
  cancelScheduledReminder,
  createScheduledReminder,
  deleteScheduledReminder,
  getScheduledReminderById,
  getSchedulerStats,
  listScheduledReminders,
  processDueScheduledReminders,
  runScheduledReminderNow,
  startNotificationScheduler,
  type ScheduledReminderCategory,
  type ScheduledReminderPriority,
  type ScheduledReminderSourceType,
  type ScheduledReminderStatus,
} from './server/notificationScheduler.ts';
import {
  fetchAccessibleApprovedChunks,
  fetchAccessibleAssetsAndMaintenance,
  fetchCallerUserProfile,
  getCachedAccessibleChunks,
  invalidateAssetCache,
  invalidateCallerProfileCache,
  invalidateChunkCache,
} from './server/firestoreRest.ts';
import {
  invalidatePendingTransactionsCache,
  queryErpPendingTransactions,
} from './server/erpPendingTransactions.ts';
import {
  invalidateErpUserAccessCache,
  queryErpUsersPurchasingAccess,
} from './server/erpUserAccess.ts';
import type { SopVisualCatalogEntry } from './src/lib/visualIntent.ts';
import type { CitationSource, Division, FeedbackType, SopDocument } from './src/types/sop.ts';
import {
  appendUserChatMessage,
  createUserChatSession,
  deleteUserChatSession,
  listUserChatMessages,
  listUserChatSessions,
  updateUserChatMessageFeedback,
  updateUserChatSession,
} from './server/chatHistoryStore.ts';
import {
  getAllowedAiDataScopes,
  hasAnyErpPendingNotifyPermission,
  hasMenuPermission,
  type AllowedAiDataScopes,
  type PermissionAction,
  type RolePermissionMatrix,
} from './src/config/menuRegistry.ts';
import {
  authenticateRbacUser,
  createRbacRole,
  createRbacUser,
  deleteRbacRole,
  deleteRbacUser,
  getMenuRegistryPayload,
  getPublicDemoDirectory,
  listRbacAuditLogs,
  listRbacRoles,
  listRbacUsers,
  resetRbacUserPassword,
  resolveRbacSessionByEmailOrUsername,
  resolveRbacSessionByUserId,
  updateRbacRole,
  updateRbacUser,
  verifyRbacToken,
  type RbacActorContext,
  type RbacRoleRecord,
  type SafeRbacUser,
} from './server/rbacStore.ts';

dotenv.config();

function resolveServerRootDir(): string {
  if (typeof __dirname === 'string' && __dirname) {
    return __dirname;
  }
  try {
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      return path.dirname(fileURLToPath(import.meta.url));
    }
  } catch {
    // Fallback to cwd when bundled to CJS
  }
  return process.cwd();
}

const SERVER_ROOT_DIR = resolveServerRootDir();

const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(SERVER_ROOT_DIR, 'firebase-applet-config.json'), 'utf8')
) as { projectId: string };

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();

interface AuthRequest extends Request {
  user?: DecodedIdToken;
  idToken?: string;
  rbacUser?: SafeRbacUser;
  rbacRole?: RbacRoleRecord;
  rbacPermissions?: RolePermissionMatrix;
}

function getRbacActor(req: AuthRequest): RbacActorContext {
  return {
    id: req.rbacUser?.id ?? req.user?.uid ?? 'unknown',
    username: req.rbacUser?.username ?? req.user?.email ?? 'unknown',
    fullName: req.rbacUser?.fullName ?? req.user?.name ?? req.user?.email ?? 'User',
    roleCode: req.rbacRole?.code ?? 'STAFF',
  };
}

function buildAllowedScopeLabels(scopes: AllowedAiDataScopes): string[] {
  const labels: string[] = [];
  if (scopes.sop) labels.push('SOP & Prosedur Perusahaan');
  if (scopes.assetsMaintenance) labels.push('Inventaris Aset & Jadwal Maintenance');
  if (scopes.stock) labels.push('Stok Gudang (Inventory)');
  if (scopes.purchasing && scopes.purchasingPayment) {
    labels.push('Pembelian, Supplier, Hutang & Pembayaran (Purchasing)');
  } else if (scopes.purchasing) {
    labels.push('Pembelian Operasional PR/PO/GRN (tanpa data Pembayaran/Hutang)');
  }
  if (scopes.sales) labels.push('Penjualan & Customer (Sales)');
  if (scopes.finance) labels.push('Keuangan, Laba Rugi, Neraca & Kas/Bank (Finance)');
  if (scopes.erpAssets) labels.push('Aset Tetap ERP & Penyusutan');
  return labels;
}

const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  const rbacHeader =
    typeof req.headers['x-rbac-token'] === 'string' ? req.headers['x-rbac-token'].trim() : '';

  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';

  const rbacToken = rbacHeader || (bearerToken.startsWith('rbac_') ? bearerToken : '');
  const firebaseToken = bearerToken && !bearerToken.startsWith('rbac_') ? bearerToken : '';

  if (!rbacToken && !firebaseToken) {
    res.status(401).json({ error: 'Autentikasi diperlukan (token tidak ditemukan).' });
    return;
  }

  try {
    // 1. Verify Firebase ID Token if provided (used for Firestore REST reads)
    if (firebaseToken) {
      try {
        const decoded = await adminAuth.verifyIdToken(firebaseToken);
        req.user = decoded;
        req.idToken = firebaseToken;
      } catch (fbErr) {
        if (!rbacToken) {
          console.error('Firebase token verification error:', fbErr);
          res.status(401).json({ error: 'Sesi login tidak valid atau telah kedaluwarsa.' });
          return;
        }
      }
    }

    // 2. Authoritative RBAC resolution (always checks live isActive + current Role permissions)
    if (rbacToken) {
      const payload = verifyRbacToken(rbacToken);
      if (!payload) {
        res.status(401).json({ error: 'Sesi RBAC tidak valid atau telah kedaluwarsa. Silakan login kembali.' });
        return;
      }
      const resolved = resolveRbacSessionByUserId(payload.uid);
      if (!resolved) {
        res.status(403).json({
          error: 'Akun Anda tidak aktif atau tidak ditemukan. Hubungi Administrator.',
        });
        return;
      }
      req.rbacUser = resolved.user;
      req.rbacRole = resolved.role;
      req.rbacPermissions = resolved.permissions;
      next();
      return;
    }

    // 3. Fallback: resolve RBAC profile from verified Firebase token email
    const resolvedFromFb = resolveRbacSessionByEmailOrUsername(req.user?.email);
    if (!resolvedFromFb) {
      res.status(403).json({
        error: 'Akun Anda sedang nonaktif atau belum memiliki role yang valid.',
      });
      return;
    }
    req.rbacUser = resolvedFromFb.user;
    req.rbacRole = resolvedFromFb.role;
    req.rbacPermissions = resolvedFromFb.permissions;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(401).json({ error: 'Sesi login tidak valid atau telah kedaluwarsa.' });
  }
};

const requireMenuAccess =
  (menuIds: string | string[], action: PermissionAction = 'view') =>
  (req: AuthRequest, res: Response, next: NextFunction) => {
    const ids = Array.isArray(menuIds) ? menuIds : [menuIds];
    const allowed = ids.some((id) => hasMenuPermission(req.rbacPermissions, id, action));
    if (!allowed) {
      res.status(403).json({
        error:
          'Anda tidak memiliki akses untuk halaman ini karena pembatasan hak akses yang berlaku sesuai ketentuan role akun Anda.',
        code: 'FORBIDDEN_ROLE_ACCESS',
        requiredMenu: ids,
        requiredAction: action,
      });
      return;
    }
    next();
  };

// [ACCESS-CONTROL] Helper & middleware khusus pengaturan koneksi DB & switcher Mode Live/Demo:
// Dibatasi KETAT hanya untuk akun dengan username 'administrator' (dan role Administrator ADM01).
const isSystemAdministrator = (req: AuthRequest): boolean =>
  Boolean(req.rbacRole?.isSystemAdmin || req.rbacRole?.code === 'ADM01');

const isConnectionSettingsAdministrator = (req: AuthRequest): boolean =>
  Boolean(
    isSystemAdministrator(req) &&
      req.rbacUser?.username?.trim().toLowerCase() === 'administrator',
  );

const requireConnectionSettingsAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!isConnectionSettingsAdministrator(req)) {
    res.status(403).json({
      error:
        'Pengaturan koneksi database dan tombol ganti mode Live/Demo hanya dapat diakses oleh username administrator.',
      code: 'FORBIDDEN_ADMIN_ONLY',
    });
    return;
  }
  next();
};

// [ACCESS-CONTROL] Sanitasi pesan error koneksi ERP untuk user selain username administrator
const formatErpErrorForCaller = (req: AuthRequest, err: unknown, fallback: string): string => {
  if (isConnectionSettingsAdministrator(req)) {
    return err instanceof Error ? err.message : fallback;
  }
  return 'Database tidak terkoneksi';
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 45 * 1024 * 1024 },
});

async function extractTextFromUploadedFile(file: Express.Multer.File): Promise<{
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  extractedPreview: string;
}> {
  const lowerName = file.originalname.toLowerCase();
  const mime = file.mimetype || '';

  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return {
      fileBase64: file.buffer.toString('base64'),
      mimeType: 'application/pdf',
      extractedPreview: `Dokumen PDF (${file.originalname}, ${(file.size / 1024).toFixed(1)} KB)`,
    };
  }

  if (
    lowerName.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    const text = (result.value || '').trim();
    return {
      rawText: text,
      extractedPreview: text.slice(0, 3500),
    };
  }

  if (
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.csv') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv'
  ) {
    const workbook = XLSX.read(file.buffer, { type: 'buffer' });
    const sheetTexts = workbook.SheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      const csv = XLSX.utils.sheet_to_csv(sheet);
      return `=== Sheet: ${name} ===\n${csv}`;
    });
    const combined = sheetTexts.join('\n\n').trim();
    return {
      rawText: combined,
      extractedPreview: combined.slice(0, 3500),
    };
  }

  let utf8Text: string;
  if (file.buffer.length >= 2 && file.buffer[0] === 0xff && file.buffer[1] === 0xfe) {
    utf8Text = file.buffer.subarray(2).toString('utf16le');
  } else if (file.buffer.length >= 2 && file.buffer[0] === 0xfe && file.buffer[1] === 0xff) {
    const swapped = Buffer.alloc(file.buffer.length - 2);
    for (let i = 2; i + 1 < file.buffer.length; i += 2) {
      swapped[i - 2] = file.buffer[i + 1];
      swapped[i - 1] = file.buffer[i];
    }
    utf8Text = swapped.toString('utf16le');
  } else {
    utf8Text = file.buffer.toString('utf-8').replace(/^\uFEFF/, '');
  }
  const cleanedText = utf8Text.replace(/\u0000/g, '').trim();
  return {
    rawText: cleanedText,
    extractedPreview: cleanedText.slice(0, 3500),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '45mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'sop-brain' });
  });

  // External Cron Job trigger for cPanel / shared hosting where Passenger may idle between requests
  app.get('/api/notifications/cron-tick', async (req: Request, res: Response) => {
    const configuredSecret = (process.env.CRON_SECRET || '').trim();
    if (!configuredSecret) {
      res.status(503).json({
        error: 'CRON_SECRET belum dikonfigurasi pada environment variables server.',
      });
      return;
    }
    const provided =
      (typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'] : '') ||
      (typeof req.query.secret === 'string' ? req.query.secret : '');
    const a = Buffer.from(provided.trim(), 'utf8');
    const b = Buffer.from(configuredSecret, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Token cron tidak valid.' });
      return;
    }
    try {
      const result = await processDueScheduledReminders();
      res.json({ ok: true, ...result, ranAt: new Date().toISOString() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menjalankan cron pengingat.',
      });
    }
  });

  // ===================== RBAC: AUTHENTICATION, USER LOGIN & USER ROLE APIs =====================

  app.post('/api/rbac/login', (req: Request, res: Response) => {
    const { identifier, password } = (req.body || {}) as {
      identifier?: string;
      password?: string;
    };
    const result = authenticateRbacUser(String(identifier || ''), String(password || ''));
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      token: result.token,
      user: result.user,
      role: result.role,
      permissions: result.permissions,
      registry: getMenuRegistryPayload(),
    });
  });

  app.get('/api/rbac/demo-accounts', (_req: Request, res: Response) => {
    res.json({ accounts: getPublicDemoDirectory() });
  });

  app.get('/api/rbac/me', requireAuth, (req: AuthRequest, res: Response) => {
    res.json({
      user: req.rbacUser,
      role: req.rbacRole,
      permissions: req.rbacPermissions,
      registry: getMenuRegistryPayload(),
    });
  });

  app.get(
    '/api/rbac/roles',
    requireAuth,
    requireMenuAccess(['user_role', 'user_login'], 'view'),
    (_req: AuthRequest, res: Response) => {
      res.json({
        roles: listRbacRoles(),
        registry: getMenuRegistryPayload(),
      });
    }
  );

  app.post(
    '/api/rbac/roles',
    requireAuth,
    requireMenuAccess('user_role', 'insert'),
    (req: AuthRequest, res: Response) => {
      const body = (req.body || {}) as {
        code?: string;
        name?: string;
        description?: string;
        permissions?: Partial<RolePermissionMatrix>;
      };
      const result = createRbacRole(
        {
          code: String(body.code || ''),
          name: String(body.name || ''),
          description: typeof body.description === 'string' ? body.description : '',
          permissions: body.permissions,
        },
        getRbacActor(req)
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    }
  );

  app.put(
    '/api/rbac/roles/:id',
    requireAuth,
    requireMenuAccess('user_role', 'update'),
    (req: AuthRequest, res: Response) => {
      const body = (req.body || {}) as {
        code?: string;
        name?: string;
        description?: string;
        permissions?: Partial<RolePermissionMatrix>;
      };
      const result = updateRbacRole(
        req.params.id,
        {
          code: body.code,
          name: body.name,
          description: body.description,
          permissions: body.permissions,
        },
        getRbacActor(req)
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.delete(
    '/api/rbac/roles/:id',
    requireAuth,
    requireMenuAccess('user_role', 'delete'),
    (req: AuthRequest, res: Response) => {
      const result = deleteRbacRole(req.params.id, getRbacActor(req));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.get(
    '/api/rbac/users',
    requireAuth,
    requireMenuAccess('user_login', 'view'),
    (_req: AuthRequest, res: Response) => {
      res.json({ users: listRbacUsers() });
    }
  );

  app.post(
    '/api/rbac/users',
    requireAuth,
    requireMenuAccess('user_login', 'insert'),
    (req: AuthRequest, res: Response) => {
      const body = (req.body || {}) as {
        username?: string;
        fullName?: string;
        email?: string;
        roleId?: string;
        divisionId?: string;
        divisionName?: string;
        password?: string;
        isActive?: boolean;
      };
      const result = createRbacUser(
        {
          username: String(body.username || ''),
          fullName: String(body.fullName || ''),
          email: String(body.email || ''),
          roleId: String(body.roleId || ''),
          divisionId: body.divisionId ? String(body.divisionId) : undefined,
          divisionName: body.divisionName ? String(body.divisionName) : undefined,
          password: String(body.password || ''),
          isActive: body.isActive,
        },
        getRbacActor(req)
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    }
  );

  app.put(
    '/api/rbac/users/:id',
    requireAuth,
    requireMenuAccess('user_login', 'update'),
    (req: AuthRequest, res: Response) => {
      const body = (req.body || {}) as {
        username?: string;
        fullName?: string;
        email?: string;
        roleId?: string;
        divisionId?: string;
        divisionName?: string;
        isActive?: boolean;
      };
      const result = updateRbacUser(req.params.id, body, getRbacActor(req));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.patch(
    '/api/rbac/users/:id/status',
    requireAuth,
    requireMenuAccess('user_login', 'update'),
    (req: AuthRequest, res: Response) => {
      const body = (req.body || {}) as { isActive?: boolean };
      const result = updateRbacUser(
        req.params.id,
        { isActive: Boolean(body.isActive) },
        getRbacActor(req)
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.post(
    '/api/rbac/users/:id/reset-password',
    requireAuth,
    requireMenuAccess('user_login', 'update'),
    (req: AuthRequest, res: Response) => {
      const body = (req.body || {}) as { newPassword?: string };
      const result = resetRbacUserPassword(
        req.params.id,
        String(body.newPassword || ''),
        getRbacActor(req)
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.delete(
    '/api/rbac/users/:id',
    requireAuth,
    requireMenuAccess('user_login', 'delete'),
    (req: AuthRequest, res: Response) => {
      const result = deleteRbacUser(req.params.id, getRbacActor(req));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.get(
    '/api/rbac/audit-logs',
    requireAuth,
    requireMenuAccess(['admin_audit', 'user_role', 'user_login'], 'view'),
    (req: AuthRequest, res: Response) => {
      const limit = Number(req.query.limit) || 150;
      res.json({ logs: listRbacAuditLogs(limit) });
    }
  );

  // ---------------------------------------------------------------------------
  // Per-User Isolated AI Chat History Endpoints (strictly scoped to req.rbacUser.id)
  // ---------------------------------------------------------------------------
  const getChatOwnerId = (req: AuthRequest): string =>
    String(req.rbacUser?.id || req.user?.uid || '').trim();

  app.get(
    '/api/chat-sessions',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    (req: AuthRequest, res: Response) => {
      const ownerId = getChatOwnerId(req);
      if (!ownerId) {
        res.status(401).json({ error: 'Identitas pengguna tidak ditemukan.' });
        return;
      }
      const sessions = listUserChatSessions(ownerId, 50);
      res.json({ sessions });
    }
  );

  app.post(
    '/api/chat-sessions',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    (req: AuthRequest, res: Response) => {
      const ownerId = getChatOwnerId(req);
      if (!ownerId) {
        res.status(401).json({ error: 'Identitas pengguna tidak ditemukan.' });
        return;
      }
      const body = (req.body || {}) as { title?: string };
      const session = createUserChatSession({
        ownerUserId: ownerId,
        userName: req.rbacUser?.fullName || req.user?.name || req.user?.email || 'User',
        divisionId: req.rbacUser?.divisionId || req.rbacRole?.code?.toLowerCase() || '',
        title: String(body.title || 'Percakapan Baru'),
      });
      res.status(201).json({ session });
    }
  );

  app.patch(
    '/api/chat-sessions/:sessionId',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    (req: AuthRequest, res: Response) => {
      const ownerId = getChatOwnerId(req);
      if (!ownerId) {
        res.status(401).json({ error: 'Identitas pengguna tidak ditemukan.' });
        return;
      }
      const body = (req.body || {}) as { title?: string; isPinned?: boolean };
      const result = updateUserChatSession(ownerId, req.params.sessionId, {
        title: typeof body.title === 'string' ? body.title : undefined,
        isPinned: typeof body.isPinned === 'boolean' ? body.isPinned : undefined,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ session: result.session });
    }
  );

  app.delete(
    '/api/chat-sessions/:sessionId',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    (req: AuthRequest, res: Response) => {
      const ownerId = getChatOwnerId(req);
      if (!ownerId) {
        res.status(401).json({ error: 'Identitas pengguna tidak ditemukan.' });
        return;
      }
      const result = deleteUserChatSession(ownerId, req.params.sessionId);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.get(
    '/api/chat-sessions/:sessionId/messages',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    (req: AuthRequest, res: Response) => {
      const ownerId = getChatOwnerId(req);
      if (!ownerId) {
        res.status(401).json({ error: 'Identitas pengguna tidak ditemukan.' });
        return;
      }
      const result = listUserChatMessages(ownerId, req.params.sessionId);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ messages: result.messages });
    }
  );

  app.post(
    '/api/chat-sessions/:sessionId/messages',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    (req: AuthRequest, res: Response) => {
      const ownerId = getChatOwnerId(req);
      if (!ownerId) {
        res.status(401).json({ error: 'Identitas pengguna tidak ditemukan.' });
        return;
      }
      const body = (req.body || {}) as {
        role?: 'user' | 'assistant';
        content?: string;
        citations?: CitationSource[];
        hasConflict?: boolean;
        answered?: boolean;
        suggestedContact?: string;
        logId?: string;
      };
      const result = appendUserChatMessage(ownerId, req.params.sessionId, {
        role: body.role === 'assistant' ? 'assistant' : 'user',
        content: String(body.content || ''),
        citations: body.citations,
        hasConflict: body.hasConflict,
        answered: body.answered,
        suggestedContact: body.suggestedContact,
        logId: body.logId,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json({ message: result.message });
    }
  );

  app.patch(
    '/api/chat-sessions/:sessionId/messages/:messageId/feedback',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    (req: AuthRequest, res: Response) => {
      const ownerId = getChatOwnerId(req);
      if (!ownerId) {
        res.status(401).json({ error: 'Identitas pengguna tidak ditemukan.' });
        return;
      }
      const body = (req.body || {}) as { feedback?: FeedbackType; feedbackNote?: string };
      const result = updateUserChatMessageFeedback(
        ownerId,
        req.params.sessionId,
        req.params.messageId,
        (body.feedback || 'none') as FeedbackType,
        String(body.feedbackNote || '')
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ message: result.message });
    }
  );

  // Generate logical chunks + Gemini embeddings for an approved SOP
  app.post('/api/sop/embed', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { sop } = req.body as { sop?: SopDocument };
      if (!sop || !sop.id || !sop.title) {
        res.status(400).json({ error: 'Data SOP tidak lengkap untuk proses pengindeksan.' });
        return;
      }
      const chunks = await embedSopLogicalChunks(sop);
      invalidateChunkCache();
      res.json({ chunks });
    } catch (err) {
      console.error('Error embedding SOP chunks:', err);
      const message = formatGeminiErrorMessage(err, 'Gagal membuat embedding SOP.');
      res.status(500).json({ error: message });
    }
  });

  // Pre-warm user's accessible SOP chunk cache when entering Q&A view
  app.post('/api/rag/warm', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      if (!req.user || !req.idToken) {
        res.status(401).json({ error: 'Token pengguna tidak ditemukan.' });
        return;
      }
      const chunks = await fetchAccessibleApprovedChunks({
        idToken: req.idToken,
        uid: req.user.uid,
        email: req.user.email,
      });
      res.json({ ok: true, count: chunks.length });
    } catch (err) {
      console.warn('Chunk warmup warning:', err);
      res.json({ ok: false });
    }
  });

  // Clear cached RAG chunks when SOPs or user permissions change
  app.post('/api/rag/invalidate-cache', requireAuth, (_req: AuthRequest, res: Response) => {
    invalidateChunkCache();
    res.json({ ok: true });
  });

  // Clear cached asset & maintenance context when records are created/updated/deleted
  app.post('/api/assets/invalidate-cache', requireAuth, (_req: AuthRequest, res: Response) => {
    invalidateAssetCache();
    res.json({ ok: true });
  });

  // [ACCESS-CONTROL] Endpoint khusus pengaturan & diagnostik koneksi database (HANYA username 'administrator')
  // User lain (termasuk 'admin' biasa) yang mencoba mengakses langsung akan diblokir server (HTTP 403).
  app.get(
    '/api/erp/connection-settings',
    requireAuth,
    requireConnectionSettingsAdmin,
    async (_req: AuthRequest, res: Response) => {
      try {
        const useAccurate = isAccurateProviderActive() && !isEmbeddedDemoModeActive();
        const status = useAccurate
          ? await testAccurateConnection()
          : await testErpMysqlConnection();
        res.json({
          ...status,
          canManageConnection: true,
          demoInfo: getEmbeddedDemoStatusInfo(),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gagal memeriksa koneksi ERP.';
        res.status(500).json({
          configured: true,
          connected: false,
          canManageConnection: true,
          demoInfo: getEmbeddedDemoStatusInfo(),
          error: message,
        });
      }
    }
  );

  // [ACCESS-CONTROL] Switcher Mode Demo Lokal (Embedded) <-> Koneksi ERP Live (HANYA username 'administrator')
  // Tidak mengubah file .env atau kredensial database live sama sekali.
  app.post(
    '/api/erp/demo-mode',
    requireAuth,
    requireConnectionSettingsAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const { enabled, action } = (req.body || {}) as {
          enabled?: boolean;
          action?: 'toggle' | 'rebuild' | 'delete';
        };
        const actor = req.rbacUser?.username || req.rbacUser?.email || 'administrator';

        let demoInfo;
        if (action === 'delete') {
          demoInfo = deleteEmbeddedDemoDb(actor);
        } else if (action === 'rebuild') {
          demoInfo = rebuildEmbeddedDemoDb(actor);
        } else {
          if (typeof enabled !== 'boolean') {
            res.status(400).json({ error: 'Parameter enabled (boolean) wajib diisi.' });
            return;
          }
          demoInfo = setEmbeddedDemoMode(enabled, actor);
        }

        // Bersihkan seluruh cache ERP agar data langsung sinkron dengan sumber baru
        invalidateErpStockCache();
        invalidateAccurateCache();
        invalidateErpSalesBiCache();
        invalidateErpPurchasingBiCache();
        invalidateErpInventoryBiCache();
        invalidateErpProductionBiCache();
        invalidateErpUserAccessCache();
        invalidatePendingTransactionsCache();
        invalidateCallerProfileCache();

        const useAccurate = isAccurateProviderActive() && !isEmbeddedDemoModeActive();
        const status = useAccurate
          ? await testAccurateConnection()
          : await testErpMysqlConnection();

        res.json({
          ok: true,
          demoInfo,
          status: { ...status, canManageConnection: true, demoInfo },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gagal mengubah mode demo lokal.';
        res.status(500).json({ error: message });
      }
    }
  );

  // [ACCESS-CONTROL] Status koneksi ERP:
  // - Hanya username 'administrator' mendapat detail diagnostik lengkap & hak ganti mode Live/Demo.
  // - User lain (termasuk 'admin') hanya mendapat status minimal dan pesan "Database tidak terkoneksi" bila terputus.
  app.get('/api/erp/status', requireAuth, async (req: AuthRequest, res: Response) => {
    const canManage = isConnectionSettingsAdministrator(req);
    try {
      const useAccurate = isAccurateProviderActive() && !isEmbeddedDemoModeActive();
      const status = useAccurate
        ? await testAccurateConnection()
        : await testErpMysqlConnection();
      if (!canManage) {
        res.json({
          configured: status.connected,
          connected: status.connected,
          canManageConnection: false,
          ...(status.connected ? { mode: status.mode } : { error: 'Database tidak terkoneksi' }),
        });
        return;
      }
      res.json({
        ...status,
        canManageConnection: true,
        demoInfo: getEmbeddedDemoStatusInfo(),
      });
    } catch (err) {
      if (!canManage) {
        res.status(200).json({
          configured: false,
          connected: false,
          canManageConnection: false,
          error: 'Database tidak terkoneksi',
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Gagal memeriksa koneksi ERP.';
      res.status(500).json({
        configured: true,
        connected: false,
        canManageConnection: true,
        demoInfo: getEmbeddedDemoStatusInfo(),
        error: message,
      });
    }
  });

  // External ERP MySQL (Read-Only) warehouse stock lookup (active inventory baktif = 1, bjenis = 'P' + category + qtySort)
  app.get(
    '/api/erp/stock',
    requireAuth,
    requireMenuAccess(['erp_inventory', 'erp_bi_inventory'], 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q : '';
      const warehouse = typeof req.query.warehouse === 'string' ? req.query.warehouse : '';
      const category = typeof req.query.category === 'string' ? req.query.category : '';
      const onlyLowStock = req.query.low === '1' || req.query.low === 'true';
      const summaryOnly = req.query.summaryOnly === '1' || req.query.summaryOnly === 'true';
      const intransitOnly =
        req.query.intransitOnly === '1' || req.query.intransitOnly === 'true';
      const rawSort = typeof req.query.qtySort === 'string' ? req.query.qtySort.trim().toLowerCase() : '';
      const qtySort: 'asc' | 'desc' | '' = rawSort === 'asc' || rawSort === 'desc' ? rawSort : '';
      const bypassCache = req.query.refresh === '1';
      const limit = Number(req.query.limit) || 100;

      const stockParams = {
        search,
        warehouse,
        category,
        onlyLowStock,
        summaryOnly,
        intransitOnly,
        qtySort,
        limit,
        bypassCache,
      };
      const data = isAccurateProviderActive()
        ? await queryAccurateWarehouseStock(stockParams)
        : await queryErpWarehouseStock(stockParams);
      res.json(data);
    } catch (err) {
      // [ACCESS-CONTROL] Sembunyikan detail koneksi/bridge dari non-Administrator
      res.status(500).json({
        error: formatErpErrorForCaller(req, err, 'Gagal mengambil data stok gudang dari ERP.'),
      });
    }
  });

  // External ERP master warehouse list
  app.get(
    '/api/erp/warehouses',
    requireAuth,
    requireMenuAccess(['erp_inventory', 'erp_bi_inventory'], 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const bypassCache = req.query.refresh === '1';
      const data = isAccurateProviderActive()
        ? await queryAccurateWarehousesMaster({ bypassCache })
        : await queryErpWarehousesMaster({ bypassCache });
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(req, err, 'Gagal mengambil daftar master gudang dari ERP.'),
      });
    }
  });

  // External ERP Sales module
  app.get(
    '/api/erp/sales',
    requireAuth,
    requireMenuAccess(['erp_sales', 'erp_bi_sales'], 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q : '';
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : '';
      const bypassCache = req.query.refresh === '1';
      const limit = Number(req.query.limit) || 35;

      const salesParams = {
        search,
        dateFrom,
        dateTo,
        limit,
        bypassCache,
      };
      const data = isAccurateProviderActive()
        ? await queryAccurateSalesData(salesParams)
        : await queryErpSalesData(salesParams);
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(
          req,
          err,
          'Gagal mengambil data penjualan (m5) dari MySQL ERP.'
        ),
      });
    }
  });

  // External ERP MySQL (Read-Only) Business Intelligence Sales KPIs (m5_so, m5_do, m5_si, m5_sr + m1_contact + m1_item)
  app.get(
    '/api/erp/sales-bi',
    requireAuth,
    requireMenuAccess('erp_bi_sales', 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : '';
      const bypassCache = req.query.refresh === '1';

      const data = await queryErpSalesBiData({
        dateFrom,
        dateTo,
        bypassCache,
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(
          req,
          err,
          'Gagal mengambil data Business Intelligence Sales (m5) dari MySQL ERP.'
        ),
      });
    }
  });

  // External ERP MySQL (Read-Only) Business Intelligence Purchasing KPIs (m4_pr/po/grn/ri/prt/vp + m1_contact + m2_transaction_journal)
  app.get(
    '/api/erp/purchasing-bi',
    requireAuth,
    requireMenuAccess('erp_bi_purchasing', 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : '';
      const bypassCache = req.query.refresh === '1';

      const data = await queryErpPurchasingBiData({
        dateFrom,
        dateTo,
        bypassCache,
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(
          req,
          err,
          'Gagal mengambil data Business Intelligence Purchasing (m4) dari MySQL ERP.'
        ),
      });
    }
  });

  // External ERP MySQL (Read-Only) Business Intelligence Inventory KPIs (m1_item/warehouse/stock + m4_grn + m5_do/si + GL, strict Intransit exclusion)
  app.get(
    '/api/erp/inventory-bi',
    requireAuth,
    requireMenuAccess('erp_bi_inventory', 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : '';
      const bypassCache = req.query.refresh === '1';

      const data = await queryErpInventoryBiData({
        dateFrom,
        dateTo,
        bypassCache,
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(
          req,
          err,
          'Gagal mengambil data Business Intelligence Inventory (m1) dari MySQL ERP.'
        ),
      });
    }
  });

  // External ERP MySQL (Read-Only) Business Intelligence Production KPIs (schema-adaptive m6_* discovery + GL production costs)
  app.get(
    '/api/erp/production-bi',
    requireAuth,
    requireMenuAccess('erp_bi_production', 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : '';
      const bypassCache = req.query.refresh === '1';

      const data = await queryErpProductionBiData({
        dateFrom,
        dateTo,
        bypassCache,
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(
          req,
          err,
          'Gagal mengambil data Business Intelligence Production (m6) dari MySQL ERP.'
        ),
      });
    }
  });

  // External ERP MySQL (Read-Only) Purchasing module (100% GL Laporan Keuangan + m4_ri/po/grn/pr/prt/vp)
  app.get(
    '/api/erp/purchasing',
    requireAuth,
    requireMenuAccess(['erp_purchasing', 'erp_bi_purchasing'], 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q : '';
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : '';
      const bypassCache = req.query.refresh === '1';
      const limit = Number(req.query.limit) || 35;

      const purchParams = {
        search,
        dateFrom,
        dateTo,
        limit,
        bypassCache,
      };
      const data = isAccurateProviderActive()
        ? await queryAccuratePurchasingData(purchParams)
        : await queryErpPurchasingData(purchParams);
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(req, err, 'Gagal mengambil data purchasing dari ERP.'),
      });
    }
  });

  // External ERP Finance module
  app.get(
    '/api/erp/finance',
    requireAuth,
    requireMenuAccess(['erp_finance', 'erp_bi_finance'], 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q : '';
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : '';
      const bypassCache = req.query.refresh === '1';

      const finParams = {
        search,
        dateFrom,
        dateTo,
        bypassCache,
      };
      const data = isAccurateProviderActive()
        ? await queryAccurateFinanceData(finParams)
        : await queryErpFinanceData(finParams);
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(req, err, 'Gagal mengambil data keuangan dari ERP.'),
      });
    }
  });

  // External ERP Fixed Assets module
  app.get(
    '/api/erp/assets',
    requireAuth,
    requireMenuAccess('erp_assets', 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q : '';
      const category = typeof req.query.category === 'string' ? req.query.category : '';
      const includeDisposed =
        req.query.includeDisposed === '1' || req.query.includeDisposed === 'true';
      const bypassCache = req.query.refresh === '1';
      const limit = Number(req.query.limit) || 500;

      const assetParams = {
        search,
        category,
        includeDisposed,
        limit,
        bypassCache,
      };
      const data = isAccurateProviderActive()
        ? await queryAccurateAssetsData(assetParams)
        : await queryErpAssetsData(assetParams);
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: formatErpErrorForCaller(
          req,
          err,
          'Gagal mengambil data aset tetap (m7) dari MySQL ERP.'
        ),
      });
    }
  });

  // External ERP MySQL (Read-Only) Employee Master (m1_contact, category Employee)
  app.get('/api/erp/employees', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q : '';
      const onlyActive = req.query.onlyActive !== '0';
      const includeAll = req.query.includeAll === '1' || req.query.includeAll === 'true';
      const bypassCache = req.query.refresh === '1';
      const limit = Number(req.query.limit) || 500;

      const data = await queryErpEmployees({
        search,
        onlyActive,
        includeAll,
        limit,
        bypassCache,
      });
      res.json(data);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal mengambil data master karyawan (m1_contact) dari MySQL ERP.';
      res.status(500).json({ error: message });
    }
  });

  // External ERP MySQL (Read-Only) Pending Transactions Summary — Routed strictly by User Role `Notif` checkboxes
  app.get(
    '/api/erp/pending-notifications',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const hasAnyNotify = hasAnyErpPendingNotifyPermission(req.rbacPermissions);

        if (!hasAnyNotify) {
          res.json({
            available: true,
            sourceMode: 'unavailable',
            cutoffDate: '2026-03-01',
            totalCount: 0,
            highestUrgency: null,
            byModule: {
              sales: { count: 0, oldestAgeDays: 0, highestUrgency: null },
              purchasing: { count: 0, oldestAgeDays: 0, highestUrgency: null },
            },
            rules: [],
            allowedRuleIds: [],
            callerScope: {
              role: req.rbacRole?.isSystemAdmin ? 'Super Admin' : 'Karyawan',
              divisionName: req.rbacUser?.divisionName || req.rbacRole?.name || '',
            },
            fetchedAt: new Date().toISOString(),
            cached: false,
          });
          return;
        }

        const bypassCache = req.query.refresh === '1';
        const summary = await queryErpPendingTransactions({
          caller: {
            role: req.rbacRole?.isSystemAdmin ? 'Super Admin' : 'Karyawan',
            divisionName: req.rbacUser?.divisionName || req.rbacRole?.name || '',
            rbacPermissions: req.rbacPermissions ?? null,
            isSystemAdmin: Boolean(req.rbacRole?.isSystemAdmin),
          },
          bypassCache,
        });

        res.json(summary);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Gagal memuat ringkasan transaksi tertunda dari ERP.';
        res.status(500).json({ error: message });
      }
    }
  );

  // External ERP MySQL (Read-Only) User & Purchasing Menu Access Matrix (m0_user + m0_role_menu) — Role guarded
  app.get(
    '/api/erp/users-access',
    requireAuth,
    requireMenuAccess(['user_login', 'user_role'], 'view'),
    async (req: AuthRequest, res: Response) => {
      try {
        const bypassCache = req.query.refresh === '1';
        const data = await queryErpUsersPurchasingAccess({ bypassCache });
        res.json(data);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Gagal mengambil daftar akun & hak akses menu ERP (m0_user / m0_role_menu).';
        res.status(500).json({ error: message });
      }
    }
  );

  // Server-side Notification Gateway Status (never exposes secrets)
  app.get('/api/notifications/status', requireAuth, (_req: AuthRequest, res: Response) => {
    const stats = getSchedulerStats();
    res.json(
      getNotificationGatewayStatus({
        schedulerActive: stats.active,
        pendingSchedulesCount: stats.pendingCount,
      })
    );
  });

  const parseCalendarEventBody = (raw: unknown): CalendarEventInput | undefined => {
    if (!raw || typeof raw !== 'object') return undefined;
    const obj = raw as Record<string, unknown>;
    const startIso = typeof obj.startIso === 'string' ? obj.startIso.trim() : '';
    if (!startIso || Number.isNaN(new Date(startIso).getTime())) return undefined;
    const endIso = typeof obj.endIso === 'string' ? obj.endIso.trim() : '';
    return {
      title: typeof obj.title === 'string' ? obj.title.trim().slice(0, 200) : 'Undangan Rapat',
      startIso,
      endIso: endIso && !Number.isNaN(new Date(endIso).getTime()) ? endIso : undefined,
      location: typeof obj.location === 'string' ? obj.location.trim().slice(0, 240) : '',
      description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 1500) : '',
      organizerName: typeof obj.organizerName === 'string' ? obj.organizerName.trim().slice(0, 120) : '',
    };
  };

  // Multi-Channel Notification Dispatch (Email via SMTP/Resend + optional .ics + WhatsApp via Fonnte/Meta)
  app.post(
    '/api/notifications/send',
    requireAuth,
    requireMenuAccess('notifications_send', 'insert'),
    async (req: AuthRequest, res: Response) => {
      try {
        const body = (req.body || {}) as Partial<DispatchNotificationRequest>;
        const allowedCategories = new Set(['maintenance', 'meeting', 'sop_review', 'general']);
        const allowedPriorities = new Set(['normal', 'warning', 'urgent']);

        const category =
          typeof body.category === 'string' && allowedCategories.has(body.category)
            ? (body.category as DispatchNotificationRequest['category'])
            : 'general';
        const priority =
          typeof body.priority === 'string' && allowedPriorities.has(body.priority)
            ? (body.priority as DispatchNotificationRequest['priority'])
            : 'normal';
        const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
        const message = typeof body.message === 'string' ? body.message.trim() : '';

        if (!subject || !message) {
          res.status(400).json({ error: 'Judul dan pesan notifikasi wajib diisi.' });
          return;
        }

        const rawRecipients = Array.isArray(body.recipients) ? body.recipients : [];
        if (rawRecipients.length === 0) {
          res.status(400).json({ error: 'Pilih minimal satu penerima notifikasi.' });
          return;
        }

        const senderName =
          (typeof body.senderName === 'string' && body.senderName.trim()) ||
          req.user?.name ||
          req.user?.email ||
          'Administrator';

        const calendarEvent = parseCalendarEventBody(body.calendarEvent);

        const result = await dispatchMultiChannelNotification({
          category,
          priority,
          subject,
          message,
          channels: {
            email: Boolean(body.channels?.email),
            whatsapp: Boolean(body.channels?.whatsapp),
          },
          recipients: rawRecipients.slice(0, 50).map((r) => ({
            uid: typeof r?.uid === 'string' ? r.uid : '',
            name: typeof r?.name === 'string' ? r.name : 'Karyawan',
            email: typeof r?.email === 'string' ? r.email : '',
            phone: typeof r?.phone === 'string' ? r.phone : '',
            erpCode: typeof r?.erpCode === 'string' ? r.erpCode : '',
          })),
          senderName,
          calendarEvent,
        });

        res.json(result);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Gagal mengirim notifikasi ke penerima.';
        res.status(500).json({ error: message });
      }
    }
  );

  // Live Gateway Test-Send (verifies server .env SMTP/Resend & WhatsApp config with 1 click)
  app.post(
    '/api/notifications/test',
    requireAuth,
    requireMenuAccess('notifications_send', 'insert'),
    async (req: AuthRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          email?: string;
          phone?: string;
          includeCalendarSample?: boolean;
        };
        const targetEmail = typeof body.email === 'string' ? body.email.trim() : '';
        const targetPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
        if (!targetEmail && !targetPhone) {
          res.status(400).json({
            error: 'Isi minimal satu tujuan uji coba (Email tujuan dan/atau Nomor WhatsApp).',
          });
          return;
        }

        const senderName = req.user?.name || req.user?.email || 'Administrator';
        const nowStr = new Date().toLocaleString('id-ID', {
          dateStyle: 'medium',
          timeStyle: 'short',
        });

        const startSample = new Date(Date.now() + 60 * 60_000);
        const endSample = new Date(startSample.getTime() + 30 * 60_000);

        const result = await dispatchMultiChannelNotification({
          category: body.includeCalendarSample ? 'meeting' : 'general',
          priority: 'normal',
          subject: '[Uji Coba Gateway] NARA AI Notifikasi Email & WhatsApp',
          message: [
            'Halo! Ini adalah pesan uji coba koneksi gateway notifikasi NARA AI.',
            `Waktu pengiriman: ${nowStr}`,
            `Diuji oleh: ${senderName}`,
            'Jika Anda menerima pesan ini secara langsung, berarti konfigurasi server SMTP/Resend atau WhatsApp Gateway Anda sudah aktif dan siap digunakan untuk pengiriman otomatis.',
          ].join('\n'),
          channels: {
            email: Boolean(targetEmail),
            whatsapp: Boolean(targetPhone),
          },
          recipients: [
            {
              uid: req.user?.uid || '',
              name: senderName,
              email: targetEmail,
              phone: targetPhone,
            },
          ],
          senderName,
          calendarEvent: body.includeCalendarSample
            ? {
                title: '[Tes Kalender] Rapat Uji Coba NARA AI',
                startIso: startSample.toISOString(),
                endIso: endSample.toISOString(),
                location: 'Ruang Rapat / Online',
                description: 'Contoh lampiran undangan kalender (.ics) otomatis dari NARA AI.',
                organizerName: senderName,
              }
            : undefined,
        });

        const stats = getSchedulerStats();
        res.json({
          ...result,
          gatewayStatus: getNotificationGatewayStatus({
            schedulerActive: stats.active,
            pendingSchedulesCount: stats.pendingCount,
          }),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gagal menjalankan uji coba gateway.';
        res.status(500).json({ error: message });
      }
    }
  );

  // List server-side scheduled automatic reminders
  app.get(
    '/api/notifications/schedules',
    requireAuth,
    (req: AuthRequest, res: Response) => {
      const canView =
        isSystemAdministrator(req) ||
        hasMenuPermission(req.rbacPermissions, 'notifications', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'notifications_send', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'meetings', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'assets_maintenance', 'view');
      if (!canView) {
        res.status(403).json({
          code: 'FORBIDDEN_ROLE_ACCESS',
          error: 'Anda tidak memiliki akses untuk melihat daftar jadwal notifikasi otomatis.',
        });
        return;
      }
      const statusParam = typeof req.query.status === 'string' ? req.query.status : 'all';
      const allowedStatus = new Set([
        'all',
        'pending',
        'processing',
        'sent',
        'partial',
        'manual_fallback',
        'failed',
        'cancelled',
      ]);
      const jobs = listScheduledReminders({
        status: allowedStatus.has(statusParam)
          ? (statusParam as ScheduledReminderStatus | 'all')
          : 'all',
      });
      res.json({
        jobs,
        stats: getSchedulerStats(),
      });
    }
  );

  // Create/Register a scheduled automatic reminder job (used by Meeting, Maintenance, and Notification Center)
  app.post(
    '/api/notifications/schedules',
    requireAuth,
    requireMenuAccess('notifications_send', 'insert'),
    (req: AuthRequest, res: Response) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const channelsRaw = (body.channels || {}) as { email?: boolean; whatsapp?: boolean };
        const rawRecipients = Array.isArray(body.recipients) ? body.recipients : [];
        const created = createScheduledReminder({
          sourceType:
            typeof body.sourceType === 'string'
              ? (body.sourceType as ScheduledReminderSourceType)
              : 'MANUAL',
          sourceId: typeof body.sourceId === 'string' ? body.sourceId : '',
          sourceLabel: typeof body.sourceLabel === 'string' ? body.sourceLabel : '',
          category:
            typeof body.category === 'string'
              ? (body.category as ScheduledReminderCategory)
              : 'general',
          priority:
            typeof body.priority === 'string'
              ? (body.priority as ScheduledReminderPriority)
              : 'normal',
          subject: typeof body.subject === 'string' ? body.subject : '',
          message: typeof body.message === 'string' ? body.message : '',
          scheduledAtIso: typeof body.scheduledAtIso === 'string' ? body.scheduledAtIso : '',
          leadLabel: typeof body.leadLabel === 'string' ? body.leadLabel : 'Jadwal Otomatis',
          channels: {
            email: Boolean(channelsRaw.email),
            whatsapp: Boolean(channelsRaw.whatsapp),
          },
          recipients: rawRecipients.slice(0, 50).map((r) => {
            const item = (r || {}) as Record<string, unknown>;
            return {
              uid: typeof item.uid === 'string' ? item.uid : '',
              name: typeof item.name === 'string' ? item.name : 'Penerima',
              email: typeof item.email === 'string' ? item.email : '',
              phone: typeof item.phone === 'string' ? item.phone : '',
              erpCode: typeof item.erpCode === 'string' ? item.erpCode : '',
            };
          }),
          calendarEvent: parseCalendarEventBody(body.calendarEvent),
          createdByUid: req.user?.uid || '',
          createdByName: req.user?.name || req.user?.email || 'Administrator',
          replaceExistingForSource: Boolean(body.replaceExistingForSource),
        });
        res.status(201).json({ job: created, stats: getSchedulerStats() });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gagal membuat jadwal notifikasi.';
        res.status(400).json({ error: message });
      }
    }
  );

  // Manually run a scheduled reminder immediately (dual-mode manual trigger)
  app.post(
    '/api/notifications/schedules/:id/run-now',
    requireAuth,
    requireMenuAccess('notifications_send', 'insert'),
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const existing = getScheduledReminderById(id);
        if (!existing) {
          res.status(404).json({ error: 'Jadwal notifikasi tidak ditemukan.' });
          return;
        }
        const updated = await runScheduledReminderNow(id);
        res.json({ job: updated, stats: getSchedulerStats() });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gagal mengirim jadwal notifikasi.';
        res.status(500).json({ error: message });
      }
    }
  );

  // Cancel or permanently delete a scheduled reminder
  app.delete('/api/notifications/schedules/:id', requireAuth, (req: AuthRequest, res: Response) => {
    const id = String(req.params.id || '').trim();
    const existing = getScheduledReminderById(id);
    if (!existing) {
      res.status(404).json({ error: 'Jadwal notifikasi tidak ditemukan.' });
      return;
    }

    const isOwner = Boolean(req.user?.uid && existing.createdByUid === req.user.uid);
    const canDelete =
      isSystemAdministrator(req) ||
      hasMenuPermission(req.rbacPermissions, 'notifications_send', 'delete') ||
      hasMenuPermission(req.rbacPermissions, 'notifications', 'delete') ||
      (isOwner && hasMenuPermission(req.rbacPermissions, 'notifications_send', 'insert'));

    if (!canDelete) {
      res.status(403).json({
        code: 'FORBIDDEN_ROLE_ACCESS',
        error: 'Anda tidak memiliki hak untuk menghapus jadwal notifikasi ini.',
      });
      return;
    }

    const mode = req.query.mode === 'cancel' ? 'cancel' : 'delete';
    if (mode === 'cancel') {
      const cancelled = cancelScheduledReminder(id);
      res.json({ ok: true, job: cancelled, stats: getSchedulerStats() });
      return;
    }
    deleteScheduledReminder(id);
    res.json({ ok: true, id, stats: getSchedulerStats() });
  });

  // Executive ERP Pulse for main Dashboard (strictly gated per user's RBAC module access)
  app.get('/api/erp/executive-pulse', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const includeSales =
        hasMenuPermission(req.rbacPermissions, 'erp_sales', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'erp_bi_sales', 'view');
      const includePurchasing =
        hasMenuPermission(req.rbacPermissions, 'erp_purchasing', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'erp_bi_purchasing', 'view');
      const includeStock =
        hasMenuPermission(req.rbacPermissions, 'erp_inventory', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'erp_bi_inventory', 'view');

      if (!includeSales && !includePurchasing && !includeStock) {
        res.json({
          connected: false,
          source: 'mysql_direct',
          periodLabel: '',
          dateFrom: '',
          dateTo: '',
          sales: null,
          purchasing: null,
          stock: null,
          fetchedAt: new Date().toISOString(),
        });
        return;
      }

      const bypassCache = req.query.refresh === '1';
      const period: 'active' | 'this_month' =
        req.query.period === 'active' ? 'active' : 'this_month';
      if (isAccurateProviderActive() && !isEmbeddedDemoModeActive()) {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
        const effectiveFrom =
          period === 'this_month'
            ? monthStart >= ACTIVE_ERP_CUTOFF_DATE
              ? monthStart
              : ACTIVE_ERP_CUTOFF_DATE
            : ACTIVE_ERP_CUTOFF_DATE;
        const effectiveTo = period === 'this_month' ? todayStr : '';
        const periodLabel =
          period === 'this_month'
            ? `${effectiveFrom} → ${effectiveTo}`
            : `≥ ${effectiveFrom} (Aktif)`;
        const [salesRes, purchRes, stockRes] = await Promise.allSettled([
          includeSales ? queryAccurateSalesData({ dateFrom: effectiveFrom, dateTo: effectiveTo, limit: 15, bypassCache }) : Promise.resolve(null),
          includePurchasing ? queryAccuratePurchasingData({ dateFrom: effectiveFrom, dateTo: effectiveTo, limit: 15, bypassCache }) : Promise.resolve(null),
          includeStock ? queryAccurateWarehouseStock({ summaryOnly: true, bypassCache }) : Promise.resolve(null),
        ]);
        const s = salesRes.status === 'fulfilled' ? salesRes.value : null;
        const p = purchRes.status === 'fulfilled' ? purchRes.value : null;
        const st = stockRes.status === 'fulfilled' ? stockRes.value : null;
        res.json({
          connected: Boolean(s || p || st),
          source: 'mysql_direct',
          periodLabel,
          dateFrom: effectiveFrom,
          dateTo: effectiveTo,
          sales: s ? {
            revenue: Number(s.kpi.totalRevenue || 0),
            invoiceCount: Number(s.kpi.invoiceCount || 0),
            paid: Number(s.kpi.totalPaid || 0),
            receivable: Number(s.kpi.totalReceivable || 0),
            unpaidCount: Number(s.kpi.unpaidInvoiceCount || 0),
            overdueAmount: Number(s.kpi.overdueAmount || 0),
            overdueCount: Number(s.kpi.overdueInvoiceCount || 0),
            collectionRatePct: s.kpi.totalRevenue > 0 ? (s.kpi.totalPaid / s.kpi.totalRevenue) * 100 : 0,
          } : null,
          purchasing: p ? {
            netPurchase: Number(p.kpi.glNetPurchase || p.kpi.riTotalIdr || 0),
            apTotal: Number(p.kpi.apSubLedgerTotalIdr || p.kpi.apJournalTotal || 0),
            apUnpaidCount: Number(p.kpi.apUnpaidInvoiceCount || 0),
            apOverdueAmount: Number(p.kpi.apOverdueAmountIdr || 0),
            apOverdueCount: Number(p.kpi.apOverdueInvoiceCount || 0),
            poOutstandingCount: Number(p.kpi.poOutstandingCount || 0),
          } : null,
          stock: st ? {
            totalActiveSkus: Number(st.totalActiveRows ?? st.totalRows ?? 0),
            totalQty: (st.warehouses || []).reduce((acc, w) => acc + Number(w.totalQty || 0), 0),
            zeroStockCount: (st.warehouses || []).reduce((acc, w) => acc + Number(w.zeroStockCount || 0), 0),
            lowStockCount: (st.warehouses || []).reduce((acc, w) => acc + Number(w.zeroStockCount || 0), 0),
            warehouseCount: (st.warehouses || []).length,
          } : null,
          fetchedAt: new Date().toISOString(),
        });
        return;
      }

      const data = await queryErpExecutivePulse({
        bypassCache,
        includeSales,
        includePurchasing,
        includeStock,
        period,
      });
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memuat ringkasan ERP.';
      res.status(500).json({ error: message });
    }
  });

  // Read-only ERP Document Detail Drill-Down (Sales & Purchasing documents)
  app.get('/api/erp/doc-detail', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const rawType = String(req.query.type || '').trim().toLowerCase();
      const salesTypes = new Set(['si', 'so', 'do', 'sr']);
      const purchTypes = new Set(['po', 'grn', 'ri', 'pr']);
      if (!salesTypes.has(rawType) && !purchTypes.has(rawType)) {
        res.status(400).json({ error: 'Jenis dokumen tidak valid.' });
        return;
      }
      if (salesTypes.has(rawType)) {
        const ok =
          hasMenuPermission(req.rbacPermissions, 'erp_sales', 'view') ||
          hasMenuPermission(req.rbacPermissions, 'erp_bi_sales', 'view');
        if (!ok) {
          res.status(403).json({ code: 'FORBIDDEN_ROLE_ACCESS', error: 'Anda tidak memiliki akses ke dokumen Penjualan.' });
          return;
        }
      } else {
        const ok =
          hasMenuPermission(req.rbacPermissions, 'erp_purchasing', 'view') ||
          hasMenuPermission(req.rbacPermissions, 'erp_bi_purchasing', 'view');
        if (!ok) {
          res.status(403).json({ code: 'FORBIDDEN_ROLE_ACCESS', error: 'Anda tidak memiliki akses ke dokumen Pembelian.' });
          return;
        }
      }

      const id = Number(req.query.id) || 0;
      const docNo = typeof req.query.docNo === 'string' ? req.query.docNo : '';
      const data = await queryErpDocumentDetail({
        type: rawType as ErpDocDetailType,
        id,
        docNo,
      });
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengambil rincian dokumen ERP.';
      res.status(500).json({ error: message });
    }
  });

  // Read-only ERP Customer / Supplier Profile Drill-Down
  app.get('/api/erp/contact-profile', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const type: 'customer' | 'supplier' = req.query.type === 'supplier' ? 'supplier' : 'customer';
      const hasAccess =
        type === 'customer'
          ? hasMenuPermission(req.rbacPermissions, 'erp_sales', 'view') ||
            hasMenuPermission(req.rbacPermissions, 'erp_bi_sales', 'view')
          : hasMenuPermission(req.rbacPermissions, 'erp_purchasing', 'view') ||
            hasMenuPermission(req.rbacPermissions, 'erp_bi_purchasing', 'view');
      if (!hasAccess) {
        res.status(403).json({ code: 'FORBIDDEN_ROLE_ACCESS', error: 'Anda tidak memiliki akses ke profil kontak ERP ini.' });
        return;
      }
      const name = typeof req.query.name === 'string' ? req.query.name : '';
      const id = Number(req.query.id) || 0;
      const data = await queryErpContactProfile({ type, name, id });
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memuat profil kontak ERP.';
      res.status(500).json({ error: message });
    }
  });

  // Read-only Cross-Module Global Search (Ctrl+K) — respects caller's ERP RBAC permissions
  app.get('/api/erp/global-search', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const limit = Number(req.query.limit) || 12;
      const allowStock =
        hasMenuPermission(req.rbacPermissions, 'erp_inventory', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'erp_bi_inventory', 'view');
      const allowSales =
        hasMenuPermission(req.rbacPermissions, 'erp_sales', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'erp_bi_sales', 'view');
      const allowPurchasing =
        hasMenuPermission(req.rbacPermissions, 'erp_purchasing', 'view') ||
        hasMenuPermission(req.rbacPermissions, 'erp_bi_purchasing', 'view');

      if (!allowStock && !allowSales && !allowPurchasing) {
        res.json({ query: q, hits: [], fetchedAt: new Date().toISOString() });
        return;
      }

      const data = await queryErpGlobalSearch({
        q,
        limit,
        allowStock,
        allowSales,
        allowPurchasing,
      });
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mencari data ERP.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/erp/refresh', requireAuth, (_req: AuthRequest, res: Response) => {
    invalidateErpStockCache();
    invalidateAccurateCache();
    invalidateErpSalesBiCache();
    invalidateErpPurchasingBiCache();
    invalidateErpInventoryBiCache();
    invalidateErpProductionBiCache();
    invalidateErpUserAccessCache();
    invalidatePendingTransactionsCache();
    invalidateCallerProfileCache();
    res.json({ ok: true });
  });

  // ===================== SOP-TO-ERP LIVE COMPLIANCE GUARD =====================
  const canManageComplianceRules = (req: AuthRequest): boolean =>
    Boolean(
      isSystemAdministrator(req) ||
        hasMenuPermission(req.rbacPermissions, 'sop_compliance', 'insert') ||
        hasMenuPermission(req.rbacPermissions, 'sop_compliance', 'update') ||
        hasMenuPermission(req.rbacPermissions, 'sop_manage', 'update'),
    );

  const requireComplianceManage = (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!canManageComplianceRules(req)) {
      res.status(403).json({
        code: 'FORBIDDEN_ROLE_ACCESS',
        error: 'Anda tidak memiliki hak akses untuk mengubah aturan SOP Compliance Guard.',
      });
      return;
    }
    next();
  };

  app.get(
    '/api/compliance/report',
    requireAuth,
    requireMenuAccess(['sop_compliance', 'sop_repo'], 'view'),
    async (req: AuthRequest, res: Response) => {
      try {
        const allowSales =
          hasMenuPermission(req.rbacPermissions, 'erp_sales', 'view') ||
          hasMenuPermission(req.rbacPermissions, 'erp_bi_sales', 'view');
        const allowPurchasing =
          hasMenuPermission(req.rbacPermissions, 'erp_purchasing', 'view') ||
          hasMenuPermission(req.rbacPermissions, 'erp_bi_purchasing', 'view');
        const allowInventory =
          hasMenuPermission(req.rbacPermissions, 'erp_inventory', 'view') ||
          hasMenuPermission(req.rbacPermissions, 'erp_bi_inventory', 'view');

        const report = await evaluateComplianceGuard({
          allowedDomains: {
            sales: allowSales,
            purchasing: allowPurchasing,
            inventory: allowInventory,
          },
          canManageRules: canManageComplianceRules(req),
          bypassCache: req.query.refresh === '1',
        });
        res.json(report);
      } catch (err) {
        res.status(500).json({
          error: formatErpErrorForCaller(req, err, 'Gagal mengevaluasi kepatuhan SOP terhadap ERP.'),
        });
      }
    },
  );

  app.get(
    '/api/compliance/rules',
    requireAuth,
    requireMenuAccess(['sop_compliance', 'sop_repo'], 'view'),
    (_req: AuthRequest, res: Response) => {
      res.json({ rules: listComplianceRules() });
    },
  );

  app.post(
    '/api/compliance/rules',
    requireAuth,
    requireComplianceManage,
    (req: AuthRequest, res: Response) => {
      const actor = req.rbacUser?.username || req.rbacUser?.email || 'admin';
      const result = createComplianceRule(req.body as UpsertComplianceRuleInput, actor);
      if (result.error) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.status(201).json({ rule: result.rule });
    },
  );

  app.patch(
    '/api/compliance/rules/:id',
    requireAuth,
    requireComplianceManage,
    (req: AuthRequest, res: Response) => {
      const ruleId = String(req.params.id || '').trim();
      const result = updateComplianceRule(ruleId, req.body as Partial<UpsertComplianceRuleInput>);
      if (result.error) {
        res.status(result.status || 400).json({ error: result.error });
        return;
      }
      res.json({ rule: result.rule });
    },
  );

  app.delete(
    '/api/compliance/rules/:id',
    requireAuth,
    requireComplianceManage,
    (req: AuthRequest, res: Response) => {
      const ruleId = String(req.params.id || '').trim();
      const result = deleteComplianceRule(ruleId);
      if (result.error) {
        res.status(result.status || 400).json({ error: result.error });
        return;
      }
      res.json({ ok: true });
    },
  );

  app.post(
    '/api/compliance/rules/reset',
    requireAuth,
    requireComplianceManage,
    (_req: AuthRequest, res: Response) => {
      const rules = resetDefaultComplianceRules();
      res.json({ ok: true, rules });
    },
  );

  app.post(
    '/api/compliance/extract-from-sop',
    requireAuth,
    requireComplianceManage,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          sopDocNumber?: string;
          sopTitle?: string;
          divisionName?: string;
          purpose?: string;
          scope?: string;
          sections?: { title: string; content: string }[];
        };
        if (!body.sopTitle || !Array.isArray(body.sections) || body.sections.length === 0) {
          res.status(400).json({ error: 'Pilih dokumen SOP yang memiliki isi bagian terlebih dahulu.' });
          return;
        }
        const drafts = await extractComplianceRulesFromSop({
          sopDocNumber: String(body.sopDocNumber || 'SOP').slice(0, 60),
          sopTitle: String(body.sopTitle).slice(0, 180),
          divisionName: String(body.divisionName || 'Umum').slice(0, 80),
          purpose: String(body.purpose || '').slice(0, 1200),
          scope: String(body.scope || '').slice(0, 1200),
          sections: body.sections.slice(0, 20).map((s) => ({
            title: String(s?.title || '').slice(0, 200),
            content: String(s?.content || '').slice(0, 3000),
          })),
        });
        res.json({ drafts });
      } catch (err) {
        const message = formatGeminiErrorMessage(
          err,
          'Gagal mengekstrak aturan kepatuhan dari dokumen SOP.',
        );
        res.status(500).json({ error: message });
      }
    },
  );

  // Streaming Grounded Hybrid RAG Q&A (SSE) with server-enforced RBAC data gating
  app.post(
    '/api/rag/ask-stream',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    async (req: AuthRequest, res: Response) => {
      try {
        const { question, history, divisions, visualCatalog, locale } = req.body as {
          question?: string;
          history?: { role: 'user' | 'assistant'; content: string }[];
          divisions?: Division[];
          visualCatalog?: SopVisualCatalogEntry[];
          locale?: 'id' | 'en' | 'ja';
        };
        const safeLocale: 'id' | 'en' | 'ja' =
          locale === 'en' || locale === 'ja' ? locale : 'id';

        if (!question || !question.trim()) {
          res.status(400).json({
            error:
              safeLocale === 'en'
                ? 'Question cannot be empty.'
                : safeLocale === 'ja'
                  ? '質問を入力してください。'
                  : 'Pertanyaan tidak boleh kosong.',
          });
          return;
        }

        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.socket?.setNoDelay?.(true);
        res.flushHeaders?.();

        let closed = false;
        // Gunakan res.on('close') bukan req.on('close'): di Node.js v16+, req.on('close') langsung
        // terpicu sesaat setelah express.json() selesai membaca body POST sehingga memutus SSE lebih awal.
        res.on('close', () => {
          if (!res.writableEnded) {
            closed = true;
          }
        });

        const sendEvent = (payload: Record<string, unknown>) => {
          if (closed || res.writableEnded) return;
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        };

        const safeQuestion = question.trim();
        const safeHistory = Array.isArray(history) ? history : [];
        const safeDivisions = Array.isArray(divisions) ? divisions : [];

        // STRICT SERVER-SIDE ROLE DATA SCOPES (derived from verified RBAC role, never client)
        const allowedScopes = getAllowedAiDataScopes(req.rbacPermissions);
        const deniedDomains: string[] = [];

        const hasFirebaseToken = Boolean(req.user && req.idToken);
        const cachedChunks =
          allowedScopes.sop && hasFirebaseToken
            ? getCachedAccessibleChunks(req.user!.uid, req.user!.email)
            : [];

        const wantsErpStockContext = isErpAnyQuery(safeQuestion, safeHistory);
        const explicitlyAsksMaintenance =
          /\b(servis|service|oli|ganti\s*oli|stnk|kir|uji\s*kir|jadwal|maintenance|perawatan|pemeliharaan|odometer|kilometer|\bkm\b|asuransi|plat\s*nomor|nopol|apar|genset|\bac\b)\b/i.test(
            safeQuestion
          );
        const explicitlyAsksSopPolicy =
          /\b(sop|prosedur|kebijakan|aturan|langkah|alur|instruksi|formulir|form|syarat|ketentuan|dokumen|manual|panduan|pic|penanggung\s*jawab|otorisasi|approval|persetujuan|tender|pembanding)\b/i.test(
            safeQuestion
          );
        const wantsAssetContextRaw =
          isAssetMaintenanceQuery(safeQuestion, safeHistory) &&
          (!wantsErpStockContext || explicitlyAsksMaintenance);

        const wantsAssetContext = wantsAssetContextRaw && allowedScopes.assetsMaintenance;
        if (wantsAssetContextRaw && !allowedScopes.assetsMaintenance) {
          deniedDomains.push('Inventaris Aset & Jadwal Maintenance');
        }

        const isPureErpDataQuery =
          wantsErpStockContext && !explicitlyAsksSopPolicy && allowedScopes.askAiErp;

        sendEvent({
          type: 'status',
          text:
            wantsErpStockContext && allowedScopes.askAiErp
              ? safeLocale === 'en'
                ? 'Checking access permissions & fetching live ERP data...'
                : safeLocale === 'ja'
                  ? 'アクセス権限を確認し、ERPライブデータを取得しています...'
                  : 'Memeriksa hak akses & mengambil data live ERP...'
              : wantsAssetContext
                ? safeLocale === 'en'
                  ? 'Fetching asset & maintenance schedule data...'
                  : safeLocale === 'ja'
                    ? '資産およびメンテナンス予定データを取得しています...'
                    : 'Mengambil data aset & jadwal maintenance...'
                : safeLocale === 'en'
                  ? 'Searching relevant SOP documents...'
                  : safeLocale === 'ja'
                    ? '関連するSOP文書を検索しています...'
                    : 'Menelusuri SOP yang relevan...',
        });

        const assetContextPromise: Promise<AssetMaintenanceAiContext | undefined> =
          wantsAssetContext && hasFirebaseToken
            ? fetchAccessibleAssetsAndMaintenance({
                idToken: req.idToken!,
                uid: req.user!.uid,
                email: req.user!.email,
              })
                .then(({ assets, schedules }) => buildAssetMaintenanceAiContext(assets, schedules))
                .catch((assetErr) => {
                  console.warn('Asset & maintenance context fetch warning:', assetErr);
                  return undefined;
                })
            : Promise.resolve(undefined);

        const isPureGreeting =
          !wantsErpStockContext &&
          !wantsAssetContext &&
          !explicitlyAsksSopPolicy &&
          isConversationalOrGreetingQuery(safeQuestion);

        const erpStockContextPromise: Promise<ErpStockAiContext | undefined> = wantsErpStockContext
          ? (isAccurateProviderActive() && !isEmbeddedDemoModeActive()
              ? buildAccurateAiContext(safeQuestion, safeHistory, allowedScopes)
              : buildErpCombinedAiContext(safeQuestion, safeHistory, allowedScopes)
            ).catch((erpErr) => {
              console.warn('ERP live context fetch warning:', erpErr);
              return undefined;
            })
          : Promise.resolve(undefined);

        let accessibleChunks: Awaited<ReturnType<typeof fetchAccessibleApprovedChunks>> = [];
        let precomputedEmbedding: number[] | undefined;
        let assetMaintenanceContext: AssetMaintenanceAiContext | undefined;
        let erpStockContext: ErpStockAiContext | undefined;

        if (isPureGreeting || !allowedScopes.sop || !hasFirebaseToken) {
          accessibleChunks = [];
          precomputedEmbedding = [];
          [assetMaintenanceContext, erpStockContext] = await Promise.all([
            assetContextPromise,
            erpStockContextPromise,
          ]);
        } else if (cachedChunks && cachedChunks.length === 0) {
          accessibleChunks = cachedChunks;
          precomputedEmbedding = [];
          [assetMaintenanceContext, erpStockContext] = await Promise.all([
            assetContextPromise,
            erpStockContextPromise,
          ]);
        } else {
          const retrievalQuery = buildRetrievalQuery(safeQuestion, safeHistory);
          const hasStoredEmbeddings =
            !cachedChunks || cachedChunks.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0);
          const [chunksResult, embeddingResult, assetCtxResult, erpCtxResult] = await Promise.all([
            cachedChunks
              ? Promise.resolve(cachedChunks)
              : isPureErpDataQuery
                ? Promise.resolve([])
                : fetchAccessibleApprovedChunks({
                    idToken: req.idToken!,
                    uid: req.user!.uid,
                    email: req.user!.email,
                  }),
            isPureErpDataQuery || !hasStoredEmbeddings
              ? Promise.resolve(undefined)
              : tryEmbedText(retrievalQuery, true, 450),
            assetContextPromise,
            erpStockContextPromise,
          ]);
          accessibleChunks = chunksResult;
          precomputedEmbedding = embeddingResult || [];
          assetMaintenanceContext = assetCtxResult;
          erpStockContext = erpCtxResult;
        }

        if (erpStockContext?.deniedDomains?.length) {
          deniedDomains.push(...erpStockContext.deniedDomains);
        }

        const uniqueDeniedDomains = Array.from(new Set(deniedDomains));
        const effectiveErpContext =
          erpStockContext && erpStockContext.summaryText ? erpStockContext : undefined;

        sendEvent({
          type: 'status',
          text:
            safeLocale === 'en'
              ? 'Generating AI response...'
              : safeLocale === 'ja'
                ? 'AI回答を作成しています...'
                : 'Menyusun jawaban AI...',
        });

        const result = await streamGroundedSopAnswer({
          question: safeQuestion,
          history: safeHistory,
          accessibleChunks,
          divisions: safeDivisions,
          precomputedEmbedding,
          visualCatalog: Array.isArray(visualCatalog) ? visualCatalog : undefined,
          assetMaintenanceContext,
          erpStockContext: effectiveErpContext,
          accessControlContext: {
            roleCode: req.rbacRole?.code ?? 'STAFF',
            roleName: req.rbacRole?.name ?? 'Karyawan Biasa',
            allowedScopeLabels: buildAllowedScopeLabels(allowedScopes),
            deniedDomains: uniqueDeniedDomains,
          },
          locale: safeLocale,
          onDelta: (textChunk) => {
            sendEvent({ type: 'delta', text: textChunk });
          },
        });

        sendEvent({ type: 'done', result });
        if (!closed) res.end();
      } catch (err) {
        console.error('Error in /api/rag/ask-stream:', err);
        const message = formatGeminiErrorMessage(
          err,
          'Terjadi kesalahan saat memproses pertanyaan AI.'
        );
        if (!res.headersSent) {
          res.status(500).json({ error: message });
        } else if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ type: 'error', error: message })}\n\n`);
          res.end();
        }
      }
    }
  );

  // Grounded Hybrid RAG Q&A (JSON endpoint) with server-enforced RBAC data gating
  app.post(
    '/api/rag/ask',
    requireAuth,
    requireMenuAccess('ask_ai', 'view'),
    async (req: AuthRequest, res: Response) => {
      try {
        const { question, history, divisions, visualCatalog, locale } = req.body as {
          question?: string;
          history?: { role: 'user' | 'assistant'; content: string }[];
          divisions?: Division[];
          visualCatalog?: SopVisualCatalogEntry[];
          locale?: 'id' | 'en' | 'ja';
        };
        const safeLocale: 'id' | 'en' | 'ja' =
          locale === 'en' || locale === 'ja' ? locale : 'id';

        if (!question || !question.trim()) {
          res.status(400).json({
            error:
              safeLocale === 'en'
                ? 'Question cannot be empty.'
                : safeLocale === 'ja'
                  ? '質問を入力してください。'
                  : 'Pertanyaan tidak boleh kosong.',
          });
          return;
        }

        const safeQuestion = question.trim();
        const safeHistory = Array.isArray(history) ? history : [];
        const allowedScopes = getAllowedAiDataScopes(req.rbacPermissions);
        const deniedDomains: string[] = [];

        const hasFirebaseToken = Boolean(req.user && req.idToken);
        const cachedChunks =
          allowedScopes.sop && hasFirebaseToken
            ? getCachedAccessibleChunks(req.user!.uid, req.user!.email)
            : [];

        const wantsErpStockContext = isErpAnyQuery(safeQuestion, safeHistory);
        const explicitlyAsksMaintenance =
          /\b(servis|service|oli|ganti\s*oli|stnk|kir|uji\s*kir|jadwal|maintenance|perawatan|pemeliharaan|odometer|kilometer|\bkm\b|asuransi|plat\s*nomor|nopol|apar|genset|\bac\b)\b/i.test(
            safeQuestion
          );
        const explicitlyAsksSopPolicy =
          /\b(sop|prosedur|kebijakan|aturan|langkah|alur|instruksi|formulir|form|syarat|ketentuan|dokumen|manual|panduan|pic|penanggung\s*jawab|otorisasi|approval|persetujuan|tender|pembanding)\b/i.test(
            safeQuestion
          );
        const wantsAssetContextRaw =
          isAssetMaintenanceQuery(safeQuestion, safeHistory) &&
          (!wantsErpStockContext || explicitlyAsksMaintenance);
        const wantsAssetContext = wantsAssetContextRaw && allowedScopes.assetsMaintenance;
        if (wantsAssetContextRaw && !allowedScopes.assetsMaintenance) {
          deniedDomains.push('Inventaris Aset & Jadwal Maintenance');
        }

        const isPureErpDataQuery =
          wantsErpStockContext && !explicitlyAsksSopPolicy && allowedScopes.askAiErp;

        const assetContextPromise: Promise<AssetMaintenanceAiContext | undefined> =
          wantsAssetContext && hasFirebaseToken
            ? fetchAccessibleAssetsAndMaintenance({
                idToken: req.idToken!,
                uid: req.user!.uid,
                email: req.user!.email,
              })
                .then(({ assets, schedules }) => buildAssetMaintenanceAiContext(assets, schedules))
                .catch((assetErr) => {
                  console.warn('Asset & maintenance context fetch warning:', assetErr);
                  return undefined;
                })
            : Promise.resolve(undefined);

        const isPureGreeting =
          !wantsErpStockContext &&
          !wantsAssetContext &&
          !explicitlyAsksSopPolicy &&
          isConversationalOrGreetingQuery(safeQuestion);

        const erpStockContextPromise: Promise<ErpStockAiContext | undefined> = wantsErpStockContext
          ? (isAccurateProviderActive() && !isEmbeddedDemoModeActive()
              ? buildAccurateAiContext(safeQuestion, safeHistory, allowedScopes)
              : buildErpCombinedAiContext(safeQuestion, safeHistory, allowedScopes)
            ).catch((erpErr) => {
              console.warn('ERP live context fetch warning:', erpErr);
              return undefined;
            })
          : Promise.resolve(undefined);

        let accessibleChunks: Awaited<ReturnType<typeof fetchAccessibleApprovedChunks>> = [];
        let precomputedEmbedding: number[] | undefined;
        let assetMaintenanceContext: AssetMaintenanceAiContext | undefined;
        let erpStockContext: ErpStockAiContext | undefined;

        if (isPureGreeting || !allowedScopes.sop || !hasFirebaseToken) {
          accessibleChunks = [];
          precomputedEmbedding = [];
          [assetMaintenanceContext, erpStockContext] = await Promise.all([
            assetContextPromise,
            erpStockContextPromise,
          ]);
        } else if (cachedChunks && cachedChunks.length === 0) {
          accessibleChunks = cachedChunks;
          precomputedEmbedding = [];
          [assetMaintenanceContext, erpStockContext] = await Promise.all([
            assetContextPromise,
            erpStockContextPromise,
          ]);
        } else {
          const retrievalQuery = buildRetrievalQuery(safeQuestion, safeHistory);
          const hasStoredEmbeddings =
            !cachedChunks || cachedChunks.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0);
          const [chunksResult, embeddingResult, assetCtxResult, erpCtxResult] = await Promise.all([
            cachedChunks
              ? Promise.resolve(cachedChunks)
              : isPureErpDataQuery
                ? Promise.resolve([])
                : fetchAccessibleApprovedChunks({
                    idToken: req.idToken!,
                    uid: req.user!.uid,
                    email: req.user!.email,
                  }),
            isPureErpDataQuery || !hasStoredEmbeddings
              ? Promise.resolve(undefined)
              : tryEmbedText(retrievalQuery, true, 450),
            assetContextPromise,
            erpStockContextPromise,
          ]);
          accessibleChunks = chunksResult;
          precomputedEmbedding = embeddingResult || [];
          assetMaintenanceContext = assetCtxResult;
          erpStockContext = erpCtxResult;
        }

        if (erpStockContext?.deniedDomains?.length) {
          deniedDomains.push(...erpStockContext.deniedDomains);
        }

        const uniqueDeniedDomains = Array.from(new Set(deniedDomains));
        const effectiveErpContext =
          erpStockContext && erpStockContext.summaryText ? erpStockContext : undefined;

        const result = await generateGroundedSopAnswer({
          question: safeQuestion,
          history: safeHistory,
          accessibleChunks,
          divisions: Array.isArray(divisions) ? divisions : [],
          precomputedEmbedding,
          visualCatalog: Array.isArray(visualCatalog) ? visualCatalog : undefined,
          assetMaintenanceContext,
          erpStockContext: effectiveErpContext,
          accessControlContext: {
            roleCode: req.rbacRole?.code ?? 'STAFF',
            roleName: req.rbacRole?.name ?? 'Karyawan Biasa',
            allowedScopeLabels: buildAllowedScopeLabels(allowedScopes),
            deniedDomains: uniqueDeniedDomains,
          },
          locale: safeLocale,
        });

        res.json(result);
      } catch (err) {
        console.error('Error in /api/rag/ask:', err);
        const message = formatGeminiErrorMessage(
          err,
          'Terjadi kesalahan saat memproses pertanyaan AI.'
        );
        res.status(500).json({ error: message });
      }
    }
  );

  // AI Import: Parse PDF / Word / Excel / Text and structure into standard SOP format
  app.post(
    '/api/ai/import-sop',
    requireAuth,
    requireMenuAccess(['ai_studio_import', 'sop_manage'], 'view'),
    upload.single('file'),
    async (req: AuthRequest, res: Response) => {
    try {
      const file = req.file;
      let divisions: Division[] = [];
      if (typeof req.body?.divisions === 'string') {
        try {
          divisions = JSON.parse(req.body.divisions) as Division[];
        } catch {
          divisions = [];
        }
      }

      const titleHint = typeof req.body?.titleHint === 'string' ? req.body.titleHint : '';
      const divisionHint = typeof req.body?.divisionHint === 'string' ? req.body.divisionHint : '';
      const rawTextBody = typeof req.body?.rawText === 'string' ? req.body.rawText : '';
      const extractOnly = req.body?.extractOnly === 'true';

      if (!file && !rawTextBody.trim()) {
        res.status(400).json({ error: 'Unggah file (PDF, Word, Excel) atau masukkan teks dokumen.' });
        return;
      }

      if (file) {
        const extracted = await extractTextFromUploadedFile(file);
        if (!extracted.fileBase64 && (!extracted.rawText || !extracted.rawText.trim())) {
          res.status(400).json({ error: 'Isi file dokumen kosong atau tidak terbaca.' });
          return;
        }

        const attachmentInfo = {
          name: file.originalname,
          fileType: file.originalname.split('.').pop()?.toUpperCase() || 'FILE',
          sizeLabel: `${Math.max(1, Math.round(file.size / 1024))} KB`,
          extractedText: extracted.extractedPreview,
        };

        if (extractOnly) {
          if (!extracted.rawText && extracted.fileBase64 && extracted.mimeType === 'application/pdf') {
            const pdfSummary = await summarizeVisualPdfAttachment({
              fileBase64: extracted.fileBase64,
              mimeType: extracted.mimeType,
              fileName: file.originalname,
            });
            if (pdfSummary) {
              attachmentInfo.extractedText = pdfSummary;
            }
          }
          res.json({ draft: null, attachmentInfo });
          return;
        }

        const draft = await structureSopWithAi({
          rawText: extracted.rawText,
          fileBase64: extracted.fileBase64,
          mimeType: extracted.mimeType,
          fileName: file.originalname,
          titleHint,
          divisionHint,
          divisions,
        });

        // For image-rich PDFs without raw text extraction, store AI OCR/visual summary in attachmentInfo.extractedText
        if (extracted.mimeType === 'application/pdf') {
          const combinedSummary = [
            draft.attachmentSummary,
            draft.sections.map((s) => `${s.title}: ${s.content}`).join('\n'),
          ]
            .filter(Boolean)
            .join('\n\n')
            .trim();
          if (combinedSummary) {
            attachmentInfo.extractedText = combinedSummary.slice(0, 6000);
          }
        }

        res.json({
          draft,
          attachmentInfo,
        });
        return;
      }

      const draft = await structureSopWithAi({
        rawText: rawTextBody,
        titleHint,
        divisionHint,
        divisions,
      });
      res.json({ draft, attachmentInfo: null });
    } catch (err) {
      console.error('Error in /api/ai/import-sop:', err);
      const message = formatGeminiErrorMessage(err, 'Gagal mengekstrak SOP dari file.');
      res.status(500).json({ error: message });
    }
  });

  // AI SOP Writer: Turn rough notes or transcript into structured SOP
  app.post(
    '/api/ai/write-sop',
    requireAuth,
    requireMenuAccess(['ai_studio_writer', 'sop_manage'], 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const { notes, titleHint, divisionHint, divisions } = req.body as {
        notes?: string;
        titleHint?: string;
        divisionHint?: string;
        divisions?: Division[];
      };

      if (!notes || !notes.trim()) {
        res.status(400).json({ error: 'Catatan atau transkrip tidak boleh kosong.' });
        return;
      }

      const draft = await structureSopWithAi({
        rawText: notes.trim(),
        titleHint: titleHint || '',
        divisionHint: divisionHint || '',
        divisions: Array.isArray(divisions) ? divisions : [],
      });
      res.json({ draft });
    } catch (err) {
      console.error('Error in /api/ai/write-sop:', err);
      const message = formatGeminiErrorMessage(err, 'Gagal menyusun SOP dengan AI.');
      res.status(500).json({ error: message });
    }
  });

  // Fase 2: Proactive AI Conflict Detection across Approved SOPs
  app.post(
    '/api/ai/detect-conflicts',
    requireAuth,
    requireMenuAccess(['admin_analytics', 'sop_manage'], 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const { sops } = req.body as { sops?: SopDocument[] };
      if (!Array.isArray(sops)) {
        res.status(400).json({ error: 'Daftar SOP tidak valid.' });
        return;
      }
      const report = await detectSopConflictsWithAi(sops);
      res.json(report);
    } catch (err) {
      console.error('Error in /api/ai/detect-conflicts:', err);
      const message = formatGeminiErrorMessage(err, 'Gagal memindai konflik antar SOP.');
      res.status(500).json({ error: message });
    }
  });

  // Fase 3: AI Offboarding / Handover Knowledge Interview
  app.post(
    '/api/ai/handover-interview',
    requireAuth,
    requireMenuAccess(['ai_studio_writer', 'sop_manage'], 'view'),
    async (req: AuthRequest, res: Response) => {
    try {
      const { employeeRole, divisionName, topic, transcript } = req.body as {
        employeeRole?: string;
        divisionName?: string;
        topic?: string;
        transcript?: { speaker: 'ai' | 'user'; text: string }[];
      };

      if (!employeeRole?.trim() || !topic?.trim()) {
        res.status(400).json({ error: 'Peran karyawan dan topik pekerjaan wajib diisi.' });
        return;
      }

      const result = await conductHandoverInterview({
        employeeRole: employeeRole.trim(),
        divisionName: (divisionName || 'Umum').trim(),
        topic: topic.trim(),
        transcript: Array.isArray(transcript) ? transcript : [],
      });
      res.json(result);
    } catch (err) {
      console.error('Error in /api/ai/handover-interview:', err);
      const message = formatGeminiErrorMessage(err, 'Gagal menjalankan wawancara AI.');
      res.status(500).json({ error: message });
    }
  });

  // Feature #2: Vision Auto-OCR & Auto-Caption for uploaded module screenshots
  app.post('/api/ai/analyze-module-image', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { imageBase64, mimeType, moduleTitle, sopTitle, fileName } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        moduleTitle?: string;
        sopTitle?: string;
        fileName?: string;
      };
      if (!imageBase64 || !mimeType) {
        res.status(400).json({ error: 'Data gambar tidak lengkap untuk dianalisis.' });
        return;
      }
      const result = await analyzeModuleImageWithAi({
        imageBase64,
        mimeType,
        moduleTitle: moduleTitle || '',
        sopTitle: sopTitle || '',
        fileName: fileName || '',
      });
      res.json(result);
    } catch (err) {
      console.error('Error in /api/ai/analyze-module-image:', err);
      const message = formatGeminiErrorMessage(err, 'Gagal membaca isi gambar modul dengan AI.');
      res.status(500).json({ error: message });
    }
  });

  // Feature #1: Closed-loop AI SOP revision from negative employee feedback logs
  app.post('/api/ai/revise-sop-from-feedback', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { sop, feedbackItems } = req.body as {
        sop?: SopDocument;
        feedbackItems?: {
          question: string;
          feedback: string;
          feedbackNote: string;
          userName?: string;
        }[];
      };
      if (!sop || !sop.id || !Array.isArray(feedbackItems) || feedbackItems.length === 0) {
        res.status(400).json({ error: 'Data SOP dan umpan balik karyawan wajib disediakan.' });
        return;
      }
      const revision = await reviseSopWithFeedbackAi({ sop, feedbackItems });
      res.json({ revision });
    } catch (err) {
      console.error('Error in /api/ai/revise-sop-from-feedback:', err);
      const message = formatGeminiErrorMessage(
        err,
        'Gagal menyusun draf revisi SOP dari umpan balik.'
      );
      res.status(500).json({ error: message });
    }
  });

  // Feature #3: Pre-Publish Conflict & Duplication Guardrail before review/approval
  app.post('/api/ai/check-publish-conflicts', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { candidateSop, existingApprovedSops } = req.body as {
        candidateSop?: SopDocument;
        existingApprovedSops?: SopDocument[];
      };
      if (!candidateSop || !candidateSop.title) {
        res.status(400).json({ error: 'Kandidat SOP tidak lengkap untuk pengecekan konflik.' });
        return;
      }
      const report = await checkPrePublishConflictsWithAi({
        candidateSop,
        existingApprovedSops: Array.isArray(existingApprovedSops) ? existingApprovedSops : [],
      });
      res.json(report);
    } catch (err) {
      console.error('Error in /api/ai/check-publish-conflicts:', err);
      const message = formatGeminiErrorMessage(err, 'Gagal memeriksa konflik pra-persetujuan.');
      res.status(500).json({ error: message });
    }
  });

  // Meeting Audio Recording & Multilingual Transcription (Step 1: Transcribe single audio chunk or uploaded file)
  app.post(
    '/api/meetings/transcribe-audio',
    requireAuth,
    requireMenuAccess(['meetings', 'meetings_minutes'], 'view'),
    upload.single('audio'),
    async (req: AuthRequest, res: Response) => {
      try {
        const file = req.file;
        if (!file || !file.buffer || file.buffer.length === 0) {
          res.status(400).json({ error: 'File audio rekaman tidak ditemukan.' });
          return;
        }
        const allowedMime = resolveAllowedAudioMime(file.mimetype || '', file.originalname || '');
        if (!allowedMime) {
          res.status(400).json({
            error:
              'Format audio tidak didukung. Gunakan MP3, WAV, M4A, WEBM, OGG, AAC, atau FLAC.',
          });
          return;
        }

        const chunkIndex = Math.max(0, Number(req.body?.chunkIndex) || 0);
        const totalChunks = Math.max(1, Math.min(48, Number(req.body?.totalChunks) || 1));
        const offsetSeconds = Math.max(0, Number(req.body?.offsetSeconds) || 0);
        const meetingTitle = String(req.body?.meetingTitle || '').slice(0, 240);

        let participantNames: string[] = [];
        try {
          const parsedP = JSON.parse(String(req.body?.participantNames || '[]'));
          if (Array.isArray(parsedP)) {
            participantNames = parsedP.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 40);
          }
        } catch {
          participantNames = [];
        }

        let expectedLanguages: string[] = [];
        try {
          const parsedL = JSON.parse(String(req.body?.expectedLanguages || '[]'));
          if (Array.isArray(parsedL)) {
            expectedLanguages = parsedL.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10);
          }
        } catch {
          expectedLanguages = [];
        }

        const result = await transcribeMeetingAudioChunk({
          audioBuffer: file.buffer,
          mimeType: allowedMime,
          fileName: file.originalname || `recording_chunk_${chunkIndex + 1}.webm`,
          chunkIndex,
          totalChunks,
          offsetSeconds,
          meetingTitle,
          participantNames,
          expectedLanguages,
        });

        res.json(result);
      } catch (err) {
        console.error('Error in /api/meetings/transcribe-audio:', err);
        const message = formatGeminiErrorMessage(err, 'Gagal mentranskrip audio meeting.');
        res.status(500).json({ error: message });
      }
    }
  );

  // Meeting Audio Multilingual Analysis, Summary, Action Items & Selective Multi-SOP Candidate Extraction
  app.post(
    '/api/meetings/analyze-recording',
    requireAuth,
    requireMenuAccess(['meetings', 'meetings_minutes'], 'view'),
    async (req: AuthRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          meetingTitle?: string;
          divisionName?: string;
          existingAgenda?: string;
          participantNames?: string[];
          externalParticipants?: string;
          availableDivisions?: { name: string; departments: string[] }[];
          rawTranscripts?: { chunkIndex: number; offsetSeconds: number; rawTranscript: string }[];
          targetLanguage?: string;
          durationSeconds?: number;
          sourceType?: string;
          audioFileName?: string;
        };

        if (!Array.isArray(body.rawTranscripts) || body.rawTranscripts.length === 0) {
          res.status(400).json({ error: 'Transkrip audio belum tersedia untuk dianalisis.' });
          return;
        }

        const targetLanguage: 'id' | 'en' | 'ja' =
          body.targetLanguage === 'en' || body.targetLanguage === 'ja' ? body.targetLanguage : 'id';
        const sourceType: 'recording' | 'upload' =
          body.sourceType === 'upload' ? 'upload' : 'recording';

        const analysis = await analyzeMeetingTranscriptWithAi({
          meetingTitle: String(body.meetingTitle || '').slice(0, 240),
          divisionName: String(body.divisionName || '').slice(0, 120),
          existingAgenda: String(body.existingAgenda || '').slice(0, 4000),
          participantNames: Array.isArray(body.participantNames)
            ? body.participantNames.map((n) => String(n || '').trim()).filter(Boolean).slice(0, 40)
            : [],
          externalParticipants: String(body.externalParticipants || '').slice(0, 500),
          availableDivisions: Array.isArray(body.availableDivisions)
            ? body.availableDivisions.slice(0, 30).map((d) => ({
                name: String(d?.name || '').slice(0, 120),
                departments: Array.isArray(d?.departments)
                  ? d.departments.map((dep) => String(dep || '').slice(0, 120)).filter(Boolean).slice(0, 20)
                  : [],
              }))
            : [],
          rawTranscripts: body.rawTranscripts.slice(0, 48).map((c, idx) => ({
            chunkIndex: Number.isFinite(Number(c?.chunkIndex)) ? Number(c.chunkIndex) : idx,
            offsetSeconds: Math.max(0, Number(c?.offsetSeconds) || 0),
            rawTranscript: String(c?.rawTranscript || '').slice(0, 25_000),
          })),
          targetLanguage,
          durationSeconds: Math.max(0, Number(body.durationSeconds) || 0),
          sourceType,
          audioFileName: String(body.audioFileName || '').slice(0, 160),
          analyzedByName:
            req.rbacUser?.fullName || req.user?.name || req.user?.email || 'Pengguna',
        });

        res.json({ analysis });
      } catch (err) {
        console.error('Error in /api/meetings/analyze-recording:', err);
        const message = formatGeminiErrorMessage(
          err,
          'Gagal menganalisis transkrip & mengekstrak kandidat SOP.'
        );
        res.status(500).json({ error: message });
      }
    }
  );

  // Ensure /api/* routes never fall through to Vite/SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // Ensure Multer / Express errors on API routes always return JSON
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/')) {
      const message =
        err instanceof multer.MulterError
          ? err.code === 'LIMIT_FILE_SIZE'
            ? 'Ukuran file melebihi batas maksimal 45 MB.'
            : `Gagal mengunggah file: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Terjadi kesalahan internal pada server API.';
      res.status(400).json({ error: message });
      return;
    }
    next(err);
  });

  // Never expose chat/development attachments over public HTTP
  app.use('/assets/aistudio', (_req, res) => {
    res.status(404).end();
  });

  const isProd =
    process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT);
  if (!isProd) {
    let viteMiddlewares: express.RequestHandler | null = null;
    const viteReady = import('vite')
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: { middlewareMode: true, hmr: false, ws: false },
          appType: 'spa',
        })
      )
      .then((vite) => {
        viteMiddlewares = vite.middlewares;
      });

    // When HMR/WS is disabled in middlewareMode, serve a WebSocket-free /@vite/client shim
    // preserving updateStyle, removeStyle, injectQuery, createHotContext, and ErrorOverlay.
    const NOOP_VITE_CLIENT_ESM = `
const sheetsMap = new Map();
let lastInsertedStyle;
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay {}
`.trim();

    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.status(200).send(NOOP_VITE_CLIENT_ESM);
    });

    app.use(async (req, res, next) => {
      try {
        if (!viteMiddlewares) {
          await viteReady;
        }
        viteMiddlewares!(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(SERVER_ROOT_DIR, 'dist');
    const gzipCache = new Map<string, { data: Buffer; contentType: string }>();
    const compressibleMimeByExt: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
    };

    // Serve gzip-compressed JS/CSS/SVG/JSON assets for fast loading on external/mobile networks
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      if (!acceptEncoding.includes('gzip')) {
        next();
        return;
      }
      const ext = path.extname(req.path).toLowerCase();
      const contentType = compressibleMimeByExt[ext];
      if (!contentType) {
        next();
        return;
      }
      const safeRelPath = path.normalize(req.path).replace(/^(\.\.(\/|\\|$))+/, '');
      const fullPath = path.join(distPath, safeRelPath);
      if (!fullPath.startsWith(distPath) || !fs.existsSync(fullPath)) {
        next();
        return;
      }
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) {
          next();
          return;
        }
        const cacheKey = `${fullPath}:${stat.mtimeMs}:${stat.size}`;
        let cached = gzipCache.get(cacheKey);
        if (!cached) {
          const raw = fs.readFileSync(fullPath);
          const compressed = zlib.gzipSync(raw, { level: 6 });
          if (gzipCache.size >= 40) {
            gzipCache.clear();
          }
          cached = { data: compressed, contentType };
          gzipCache.set(cacheKey, cached);
        }
        res.setHeader('Content-Type', cached.contentType);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        const isServiceWorker = req.path === '/sw.js' || req.path === '/registerSW.js';
        res.setHeader(
          'Cache-Control',
          isServiceWorker
            ? 'no-store, no-cache, must-revalidate'
            : req.path.startsWith('/assets/')
              ? 'public, max-age=31536000, immutable'
              : 'public, max-age=3600'
        );
        res.setHeader('Content-Length', String(cached.data.length));
        if (req.method === 'HEAD') {
          res.status(200).end();
        } else {
          res.status(200).send(cached.data);
        }
      } catch {
        next();
      }
    });

    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'sw.js' || base === 'registerSW.js') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else if (base === 'manifest.webmanifest') {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );

    // Never return index.html for missing hashed /assets/* files (prevents MIME-type blank screens)
    app.use('/assets', (_req, res) => {
      res.status(404).type('text/plain').send('Asset not found');
    });

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    startNotificationScheduler();
    console.log(`NARA AI server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
