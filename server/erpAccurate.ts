import crypto from 'crypto';
import type { AllowedAiDataScopes } from '../src/config/menuRegistry.ts';
import {
  buildFallbackSalesmanKpi,
  isIntransitWarehouseName,
  type ErpAssetCategorySummary,
  type ErpAssetItem,
  type ErpAssetsQueryResult,
  type ErpConnectionStatus,
  type ErpFinanceArAging,
  type ErpFinanceBsAccountRow,
  type ErpFinanceContactBalanceRow,
  type ErpFinancePnlAccountRow,
  type ErpFinanceQueryResult,
  type ErpMappedOperationalCategory,
  type ErpPurchasingInvoiceRow,
  type ErpPurchasingMonthlyRow,
  type ErpPurchasingOrderRow,
  type ErpPurchasingQueryResult,
  type ErpPurchasingTopSupplier,
  type ErpSalesInvoiceRow,
  type ErpSalesMonthlyRow,
  type ErpSalesOrderRow,
  type ErpSalesQueryResult,
  type ErpSalesTopCustomer,
  type ErpStockAiContext,
  type ErpStockCategorySummary,
  type ErpStockItem,
  type ErpStockQueryResult,
  type ErpWarehouseMasterItem,
  type ErpWarehousesMasterResult,
  type ErpWarehouseSummary,
} from './erpMysql.ts';

const ACCURATE_ACCOUNT_BASE = 'https://account.accurate.id';
const ACCURATE_REQUEST_TIMEOUT_MS = 20_000;
const ACCURATE_SESSION_TTL_MS = 25 * 60_000; // 25 minutes
const ACCURATE_DATA_CACHE_TTL_MS = 3 * 60_000; // 3 minutes (rate-limit friendly)

interface AccurateEnvConfig {
  provider: 'auto' | 'accurate' | 'mysql';
  accessToken: string;
  signatureSecret: string;
  dbId: string;
  explicitHost: string;
  explicitSessionId: string;
}

interface AccurateResolvedSession {
  host: string;
  sessionId: string;
  dbId: string;
  dbAlias: string;
  authMode: 'api_token_hmac' | 'oauth_session';
  resolvedAt: number;
}

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

let cachedSession: AccurateResolvedSession | null = null;
const dataCache = new Map<string, CacheEntry<unknown>>();

function readAccurateEnvConfig(): AccurateEnvConfig {
  const rawProvider = String(process.env.ERP_PROVIDER || 'auto')
    .trim()
    .toLowerCase();
  const provider: 'auto' | 'accurate' | 'mysql' =
    rawProvider === 'accurate' ? 'accurate' : rawProvider === 'mysql' ? 'mysql' : 'auto';
  return {
    provider,
    accessToken: String(process.env.ACCURATE_ACCESS_TOKEN || '').trim(),
    signatureSecret: String(process.env.ACCURATE_SIGNATURE_SECRET || '').trim(),
    dbId: String(process.env.ACCURATE_DB_ID || '').trim(),
    explicitHost: String(process.env.ACCURATE_HOST || '').trim(),
    explicitSessionId: String(process.env.ACCURATE_SESSION_ID || '').trim(),
  };
}

function hasMysqlEnvConfigured(): boolean {
  const bridgeUrl = String(process.env.ERP_BRIDGE_URL || '').trim();
  const bridgeToken = String(process.env.ERP_BRIDGE_TOKEN || '').trim();
  const mysqlHost = String(process.env.ERP_MYSQL_HOST || '').trim();
  const mysqlDb = String(process.env.ERP_MYSQL_DATABASE || '').trim();
  return Boolean((bridgeUrl && bridgeToken) || (mysqlHost && mysqlDb));
}

export function isAccurateProviderActive(): boolean {
  const cfg = readAccurateEnvConfig();
  if (cfg.provider === 'accurate') return true;
  if (cfg.provider === 'mysql') return false;
  if (hasMysqlEnvConfigured()) return false;
  return Boolean(cfg.accessToken);
}

export function invalidateAccurateCache(): void {
  cachedSession = null;
  dataCache.clear();
}

/**
 * Strict SSRF allowlist validator for Accurate Online cluster hosts.
 * Only permits HTTPS origins hosted on accurate.id or *.accurate.id.
 */
function validateAccurateHostUrl(rawHost: string): string {
  const trimmed = String(rawHost || '').trim();
  if (!trimmed) {
    throw new Error('Host database Accurate Online kosong.');
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Format host database Accurate Online tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Host Accurate Online wajib menggunakan protokol HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Host Accurate Online tidak boleh menyertakan kredensial pada URL.');
  }
  const hostLower = parsed.hostname.toLowerCase();
  const isAllowed = hostLower === 'accurate.id' || hostLower.endsWith('.accurate.id');
  if (!isAllowed) {
    throw new Error(`Host "${hostLower}" tidak termasuk domain resmi Accurate Online (*.accurate.id).`);
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function formatAccurateWibTimestamp(date = new Date()): string {
  // Accurate API Token HMAC expects dd/MM/yyyy HH:mm:ss (WIB / Asia/Jakarta)
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  return `${map.day}/${map.month}/${map.year} ${map.hour}:${map.minute}:${map.second}`;
}

function buildAccurateHeaders(
  cfg: AccurateEnvConfig,
  sessionId?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${cfg.accessToken}`,
    Accept: 'application/json',
  };
  if (sessionId) {
    headers['X-Session-ID'] = sessionId;
  }
  if (cfg.signatureSecret) {
    const ts = formatAccurateWibTimestamp();
    const signature = crypto
      .createHmac('sha256', cfg.signatureSecret)
      .update(ts)
      .digest('base64');
    headers['X-Api-Timestamp'] = ts;
    headers['X-Api-Signature'] = signature;
  }
  return headers;
}

async function fetchAccurateJson(
  url: string,
  options: { method?: 'GET' | 'POST'; headers: Record<string, string> }
): Promise<{ status: number; json: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ACCURATE_REQUEST_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      method: options.method || 'GET',
      headers: options.headers,
      signal: controller.signal,
    });
    const text = await resp.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      if (!resp.ok) {
        throw new Error(`Accurate Online mengembalikan HTTP ${resp.status}.`);
      }
      throw new Error('Respons Accurate Online bukan format JSON yang valid.');
    }
    return { status: resp.status, json: parsed };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Permintaan ke Accurate Online melebihi batas waktu (timeout 20 detik).');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function extractAccurateError(json: Record<string, unknown>, fallback: string): string {
  const d = json.d;
  if (Array.isArray(d) && d.length > 0) {
    const msg = d.map((item) => String(item ?? '').trim()).filter(Boolean).join('; ');
    if (msg) return msg;
  }
  if (typeof json.error_description === 'string' && json.error_description.trim()) {
    return json.error_description.trim();
  }
  if (typeof json.message === 'string' && json.message.trim()) {
    return json.message.trim();
  }
  if (typeof json.error === 'string' && json.error.trim()) {
    return json.error.trim();
  }
  return fallback;
}

async function resolveAccurateSession(forceRefresh = false): Promise<AccurateResolvedSession> {
  const cfg = readAccurateEnvConfig();
  if (!cfg.accessToken) {
    throw new Error(
      'ACCURATE_ACCESS_TOKEN belum dikonfigurasi di Secrets / Environment Variables server.'
    );
  }

  if (
    !forceRefresh &&
    cachedSession &&
    Date.now() - cachedSession.resolvedAt < ACCURATE_SESSION_TTL_MS
  ) {
    return cachedSession;
  }

  // Case 1: Explicit host + session already supplied in env
  if (cfg.explicitHost && (cfg.explicitSessionId || cfg.signatureSecret)) {
    const safeHost = validateAccurateHostUrl(cfg.explicitHost);
    cachedSession = {
      host: safeHost,
      sessionId: cfg.explicitSessionId,
      dbId: cfg.dbId || 'configured',
      dbAlias: cfg.dbId ? `Accurate DB #${cfg.dbId}` : 'Accurate Online',
      authMode: cfg.signatureSecret ? 'api_token_hmac' : 'oauth_session',
      resolvedAt: Date.now(),
    };
    return cachedSession;
  }

  // Case 2: Accurate API Token + Signature Secret (api-token.do -> database.host)
  if (cfg.signatureSecret) {
    const { status, json } = await fetchAccurateJson(`${ACCURATE_ACCOUNT_BASE}/api/api-token.do`, {
      method: 'POST',
      headers: buildAccurateHeaders(cfg),
    });
    if (status === 401 || status === 403) {
      throw new Error(
        `Autentikasi Accurate API Token ditolak (HTTP ${status}). Periksa ACCURATE_ACCESS_TOKEN & ACCURATE_SIGNATURE_SECRET.`
      );
    }
    const d = (json.d && typeof json.d === 'object' ? json.d : {}) as Record<string, unknown>;
    const dbObj = (d.database && typeof d.database === 'object' ? d.database : {}) as Record<
      string,
      unknown
    >;
    const rawHost = String(dbObj.host || cfg.explicitHost || '').trim();
    if (!rawHost) {
      throw new Error(
        extractAccurateError(
          json,
          'Gagal mendapatkan host database dari /api/api-token.do Accurate Online.'
        )
      );
    }
    const safeHost = validateAccurateHostUrl(rawHost);
    cachedSession = {
      host: safeHost,
      sessionId: cfg.explicitSessionId || String(d.session || '').trim(),
      dbId: String(dbObj.id || cfg.dbId || '').trim() || 'api-token',
      dbAlias: String(dbObj.alias || dbObj.name || 'Accurate Online').trim(),
      authMode: 'api_token_hmac',
      resolvedAt: Date.now(),
    };
    return cachedSession;
  }

  // Case 3: OAuth Access Token -> db-list.do (if dbId missing) -> open-db.do -> host + X-Session-ID
  let targetDbId = cfg.dbId;
  let dbAliasFromList = '';
  if (!targetDbId) {
    const listResp = await fetchAccurateJson(`${ACCURATE_ACCOUNT_BASE}/api/db-list.do`, {
      method: 'GET',
      headers: buildAccurateHeaders(cfg),
    });
    if (listResp.status === 401 || listResp.status === 403) {
      throw new Error(
        `Access Token Accurate Online tidak valid atau kedaluwarsa (HTTP ${listResp.status}).`
      );
    }
    const rows = Array.isArray(listResp.json.d)
      ? (listResp.json.d as Record<string, unknown>[])
      : [];
    if (rows.length === 0) {
      throw new Error(
        extractAccurateError(
          listResp.json,
          'Tidak ditemukan database Accurate Online yang dapat diakses oleh Access Token ini.'
        )
      );
    }
    const first = rows[0];
    targetDbId = String(first.id ?? '').trim();
    dbAliasFromList = String(first.alias ?? first.name ?? '').trim();
    if (!targetDbId) {
      throw new Error('ID database Accurate Online tidak ditemukan pada respons /api/db-list.do.');
    }
  }

  const openParams = new URLSearchParams({ id: targetDbId });
  const openResp = await fetchAccurateJson(
    `${ACCURATE_ACCOUNT_BASE}/api/open-db.do?${openParams.toString()}`,
    {
      method: 'GET',
      headers: buildAccurateHeaders(cfg),
    }
  );
  if (openResp.status === 401 || openResp.status === 403) {
    throw new Error(
      `Gagal membuka database Accurate Online (HTTP ${openResp.status}). Periksa izin scope token.`
    );
  }
  const openPayload = openResp.json;
  const rawHost = String(
    openPayload.host ||
      ((openPayload.d as Record<string, unknown> | undefined)?.host ?? '') ||
      cfg.explicitHost
  ).trim();
  const sessionId = String(
    openPayload.session ||
      ((openPayload.d as Record<string, unknown> | undefined)?.session ?? '') ||
      cfg.explicitSessionId
  ).trim();
  if (!rawHost || !sessionId) {
    throw new Error(
      extractAccurateError(
        openPayload,
        'Gagal memperoleh host atau X-Session-ID dari /api/open-db.do Accurate Online.'
      )
    );
  }

  const safeHost = validateAccurateHostUrl(rawHost);
  cachedSession = {
    host: safeHost,
    sessionId,
    dbId: targetDbId,
    dbAlias:
      String(openPayload.alias || dbAliasFromList || `Accurate DB #${targetDbId}`).trim(),
    authMode: 'oauth_session',
    resolvedAt: Date.now(),
  };
  return cachedSession;
}

async function accurateApiGet<T = Record<string, unknown>>(
  apiPath: string,
  queryParams: Record<string, string | number | undefined> = {},
  retryOnAuth = true
): Promise<{ s: boolean; d: T; sp?: Record<string, unknown> }> {
  const cfg = readAccurateEnvConfig();
  const session = await resolveAccurateSession(false);
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(queryParams)) {
    if (v !== undefined && v !== '') {
      search.set(k, String(v));
    }
  }
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const url = `${session.host}${cleanPath}${search.toString() ? `?${search.toString()}` : ''}`;

  const { status, json } = await fetchAccurateJson(url, {
    method: 'GET',
    headers: buildAccurateHeaders(cfg, session.sessionId || undefined),
  });

  if ((status === 401 || status === 403) && retryOnAuth) {
    cachedSession = null;
    await resolveAccurateSession(true);
    return accurateApiGet<T>(apiPath, queryParams, false);
  }

  if (status >= 400) {
    throw new Error(
      extractAccurateError(json, `Accurate Online (${cleanPath}) mengembalikan HTTP ${status}.`)
    );
  }

  const okFlag = json.s !== false;
  if (!okFlag) {
    const errMsg = extractAccurateError(json, `Accurate Online (${cleanPath}) menolak permintaan.`);
    if (retryOnAuth && /session|expired|token/i.test(errMsg)) {
      cachedSession = null;
      await resolveAccurateSession(true);
      return accurateApiGet<T>(apiPath, queryParams, false);
    }
    throw new Error(errMsg);
  }

  return {
    s: true,
    d: (json.d as T) ?? ([] as unknown as T),
    sp: (json.sp as Record<string, unknown> | undefined) || undefined,
  };
}

async function fetchAccuratePagedList(
  apiPath: string,
  fields: string,
  extraParams: Record<string, string | number | undefined> = {},
  maxPages = 5,
  pageSize = 100
): Promise<{ rows: Record<string, unknown>[]; totalRowCount: number }> {
  const allRows: Record<string, unknown>[] = [];
  let totalRowCount = 0;

  for (let page = 1; page <= maxPages; page++) {
    const resp = await accurateApiGet<Record<string, unknown>[]>(apiPath, {
      fields,
      'sp.page': page,
      'sp.pageSize': pageSize,
      ...extraParams,
    });
    const batch = Array.isArray(resp.d) ? resp.d : [];
    const spRowCount = Number(resp.sp?.rowCount ?? 0);
    if (spRowCount > totalRowCount) totalRowCount = spRowCount;
    allRows.push(...batch);

    const pageCount = Number(resp.sp?.pageCount ?? 1);
    if (batch.length < pageSize || page >= pageCount) {
      break;
    }
  }

  return {
    rows: allRows,
    totalRowCount: Math.max(totalRowCount, allRows.length),
  };
}

function getCached<T>(key: string, bypassCache?: boolean): T | null {
  if (bypassCache) return null;
  const hit = dataCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.fetchedAt > ACCURATE_DATA_CACHE_TTL_MS) {
    dataCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCached<T>(key: string, data: T): void {
  dataCache.set(key, { data, fetchedAt: Date.now() });
}

function toNumber(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function parseAccurateDateToIso(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // Accurate commonly formats dates as dd/MM/yyyy
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return '';
}

function toAccurateDateFilter(isoDate: string): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function maskHostPreview(hostUrl: string): string {
  try {
    const u = new URL(hostUrl);
    return u.host;
  } catch {
    return 'accurate.id';
  }
}

function mapAccurateAssetOperationalCategory(categoryName: string): ErpMappedOperationalCategory {
  const lower = categoryName.toLowerCase();
  if (/kendaraan|mobil|motor|truk|forklift|vehicle/.test(lower)) return 'Kendaraan';
  if (/bangunan|gedung|tanah|building/.test(lower)) return 'Bangunan';
  if (/komputer|laptop|server|elektronik|it|printer/.test(lower)) return 'Elektronik & IT';
  if (/mesin|alat|peralatan|machin|equipment/.test(lower)) return 'Mesin & Peralatan';
  if (/meja|desk|table/.test(lower)) return 'Meja';
  if (/kursi|chair/.test(lower)) return 'Kursi';
  return 'Lainnya';
}

function buildAgingFromUnpaid(
  rows: Array<{ dueDate: string; balance: number }>
): ErpFinanceArAging {
  const todayMs = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const aging: ErpFinanceArAging = {
    current: { count: 0, amount: 0 },
    days1to30: { count: 0, amount: 0 },
    days31to60: { count: 0, amount: 0 },
    days61to90: { count: 0, amount: 0 },
    over90: { count: 0, amount: 0 },
    totalCount: 0,
    totalAmount: 0,
    carryOverCount: 0,
    carryOverAmount: 0,
  };

  for (const r of rows) {
    const amt = Math.max(0, r.balance);
    if (amt <= 0) continue;
    aging.totalCount++;
    aging.totalAmount += amt;
    const dueMs = r.dueDate ? new Date(r.dueDate).getTime() : todayMs;
    const daysOverdue = Number.isNaN(dueMs)
      ? 0
      : Math.floor((todayMs - dueMs) / (24 * 60 * 60 * 1000));
    if (daysOverdue <= 0) {
      aging.current.count++;
      aging.current.amount += amt;
    } else if (daysOverdue <= 30) {
      aging.days1to30.count++;
      aging.days1to30.amount += amt;
    } else if (daysOverdue <= 60) {
      aging.days31to60.count++;
      aging.days31to60.amount += amt;
    } else if (daysOverdue <= 90) {
      aging.days61to90.count++;
      aging.days61to90.amount += amt;
    } else {
      aging.over90.count++;
      aging.over90.amount += amt;
    }
  }
  return aging;
}

export async function testAccurateConnection(): Promise<ErpConnectionStatus> {
  const cfg = readAccurateEnvConfig();
  if (!cfg.accessToken) {
    return {
      configured: false,
      connected: false,
      mode: 'accurate',
      viewName: 'accurate/api/item/list.do',
      hostPreview: 'account.accurate.id',
      port: 443,
      database: '-',
      sslEnabled: true,
      error:
        'ACCURATE_ACCESS_TOKEN belum diisi di Secrets / Environment Variables. Tambahkan ACCURATE_ACCESS_TOKEN (dan ERP_PROVIDER=accurate) untuk terhubung ke Accurate Online.',
    };
  }

  const startedAt = Date.now();
  try {
    const session = await resolveAccurateSession(false);
    const [itemProbe, whProbe] = await Promise.all([
      accurateApiGet<Record<string, unknown>[]>('/accurate/api/item/list.do', {
        fields: 'id,no,name',
        'sp.page': 1,
        'sp.pageSize': 5,
      }),
      accurateApiGet<Record<string, unknown>[]>('/accurate/api/warehouse/list.do', {
        fields: 'id,name',
        'sp.page': 1,
        'sp.pageSize': 50,
      }).catch(() => ({ s: true, d: [] as Record<string, unknown>[], sp: undefined })),
    ]);

    const totalRows = Number(itemProbe.sp?.rowCount ?? (Array.isArray(itemProbe.d) ? itemProbe.d.length : 0));
    const warehouses = Array.isArray(whProbe.d)
      ? whProbe.d.map((w) => String(w.name || '').trim()).filter(Boolean)
      : [];

    return {
      configured: true,
      connected: true,
      mode: 'accurate',
      stockMode: 'custom',
      salesSupported: true,
      financeSupported: true,
      assetsSupported: true,
      purchasingSupported: true,
      employeesSupported: false,
      viewName: 'accurate/api/item/list.do',
      hostPreview: maskHostPreview(session.host),
      port: 443,
      database: session.dbAlias || `Accurate DB #${session.dbId}`,
      sslEnabled: true,
      latencyMs: Date.now() - startedAt,
      totalRows,
      warehouses,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal terhubung ke Accurate Online API.';
    return {
      configured: true,
      connected: false,
      mode: 'accurate',
      viewName: 'accurate/api/item/list.do',
      hostPreview: cfg.explicitHost ? maskHostPreview(cfg.explicitHost) : 'account.accurate.id',
      port: 443,
      database: cfg.dbId ? `Accurate DB #${cfg.dbId}` : 'Accurate Online',
      sslEnabled: true,
      latencyMs: Date.now() - startedAt,
      error: message,
    };
  }
}

async function fetchRawAccurateItems(bypassCache?: boolean): Promise<{
  items: ErpStockItem[];
  totalRows: number;
  fetchedAt: string;
}> {
  const cacheKey = 'accurate:items:all';
  const cached = getCached<{ items: ErpStockItem[]; totalRows: number; fetchedAt: string }>(
    cacheKey,
    bypassCache
  );
  if (cached) return cached;

  const { rows, totalRowCount } = await fetchAccuratePagedList(
    '/accurate/api/item/list.do',
    'id,no,name,itemType,unit1,unit1Name,itemCategory,itemCategoryName,quantity,availableToSell,suspended,detailWarehouseData',
    {},
    5,
    100
  );

  const normalized: ErpStockItem[] = [];
  for (const row of rows) {
    if (row.suspended === true) continue;
    const itemType = String(row.itemType || '').toUpperCase();
    if (itemType === 'SERVICE' || itemType === 'NON_INVENTORY_PART') continue;

    const code = String(row.no || row.id || '').trim();
    const name = String(row.name || '').trim();
    if (!code && !name) continue;

    const unitObj = row.unit1 as Record<string, unknown> | undefined;
    const unit = String(row.unit1Name || unitObj?.name || 'PCS').trim() || 'PCS';
    const catObj = row.itemCategory as Record<string, unknown> | undefined;
    const category =
      String(row.itemCategoryName || catObj?.name || 'Umum').trim() || 'Umum';

    const whDetails = Array.isArray(row.detailWarehouseData)
      ? (row.detailWarehouseData as Record<string, unknown>[])
      : [];

    if (whDetails.length > 0) {
      for (const wd of whDetails) {
        const whName = String(wd.warehouseName || wd.name || 'Gudang Utama').trim() || 'Gudang Utama';
        const qty = toNumber(wd.balance ?? wd.quantity ?? 0);
        normalized.push({ code, name, warehouse: whName, qty, unit, category });
      }
    } else {
      const qty = toNumber(row.quantity ?? row.availableToSell ?? 0);
      normalized.push({
        code,
        name,
        warehouse: 'Gudang Utama',
        qty,
        unit,
        category,
      });
    }
  }

  const result = {
    items: normalized,
    totalRows: Math.max(totalRowCount, normalized.length),
    fetchedAt: new Date().toISOString(),
  };
  setCached(cacheKey, result);
  return result;
}

export async function queryAccurateWarehouseStock(params: {
  search?: string;
  warehouse?: string;
  category?: string;
  onlyLowStock?: boolean;
  summaryOnly?: boolean;
  intransitOnly?: boolean;
  qtySort?: 'asc' | 'desc' | '';
  limit?: number;
  bypassCache?: boolean;
}): Promise<ErpStockQueryResult> {
  const raw = await fetchRawAccurateItems(params.bypassCache);
  const searchLower = String(params.search || '').trim().toLowerCase();
  const whFilter = String(params.warehouse || '').trim().toLowerCase();
  const catFilter = String(params.category || '').trim().toLowerCase();

  const intransitRows = raw.items.filter((i) => isIntransitWarehouseName(i.warehouse));
  const physicalRows = raw.items.filter((i) => !isIntransitWarehouseName(i.warehouse));

  const baseRows = params.intransitOnly ? intransitRows : physicalRows;

  const whMap = new Map<string, ErpWarehouseSummary>();
  const catMap = new Map<string, ErpStockCategorySummary>();
  for (const row of physicalRows) {
    const whEntry = whMap.get(row.warehouse) || {
      warehouse: row.warehouse,
      skuCount: 0,
      totalQty: 0,
      zeroStockCount: 0,
    };
    whEntry.skuCount++;
    whEntry.totalQty += row.qty;
    if (row.qty <= 0) whEntry.zeroStockCount++;
    whMap.set(row.warehouse, whEntry);

    const catEntry = catMap.get(row.category) || {
      category: row.category,
      skuCount: 0,
      totalQty: 0,
      zeroStockCount: 0,
    };
    catEntry.skuCount++;
    catEntry.totalQty += row.qty;
    if (row.qty <= 0) catEntry.zeroStockCount++;
    catMap.set(row.category, catEntry);
  }

  let filtered = baseRows;
  if (whFilter) {
    filtered = filtered.filter((r) => r.warehouse.toLowerCase() === whFilter);
  }
  if (catFilter) {
    filtered = filtered.filter((r) => r.category.toLowerCase() === catFilter);
  }
  if (searchLower) {
    filtered = filtered.filter(
      (r) =>
        r.code.toLowerCase().includes(searchLower) ||
        r.name.toLowerCase().includes(searchLower) ||
        r.category.toLowerCase().includes(searchLower) ||
        r.warehouse.toLowerCase().includes(searchLower)
    );
  }
  if (params.onlyLowStock) {
    filtered = filtered.filter((r) => r.qty <= 5);
  }
  if (params.qtySort === 'asc') {
    filtered = [...filtered].sort((a, b) => a.qty - b.qty);
  } else if (params.qtySort === 'desc') {
    filtered = [...filtered].sort((a, b) => b.qty - a.qty);
  }

  const limit = Math.max(1, Math.min(Number(params.limit) || 100, 1000));
  const itemsOut = params.summaryOnly ? [] : filtered.slice(0, limit);

  return {
    items: itemsOut,
    warehouses: Array.from(whMap.values()).sort((a, b) => b.totalQty - a.totalQty),
    categories: Array.from(catMap.values()).sort((a, b) => b.skuCount - a.skuCount),
    selectedCategory: params.category || '',
    activeOnly: true,
    inventoryOnly: true,
    intransitExcluded: !params.intransitOnly,
    intransitOnly: Boolean(params.intransitOnly),
    intransitSummary: {
      skuCount: intransitRows.length,
      totalQty: intransitRows.reduce((s, r) => s + r.qty, 0),
      zeroStockCount: intransitRows.filter((r) => r.qty <= 0).length,
      warehouses: Array.from(new Set(intransitRows.map((r) => r.warehouse))),
    },
    qtySort: params.qtySort || '',
    totalRows: filtered.length,
    totalActiveRows: physicalRows.length,
    viewName: 'accurate/api/item/list.do',
    detectedColumns: {
      viewName: 'accurate/api/item/list.do',
      codeCol: 'no',
      nameCol: 'name',
      warehouseCol: 'detailWarehouseData.warehouseName',
      qtyCol: 'quantity',
      unitCol: 'unit1Name',
      categoryCol: 'itemCategoryName',
      allColumns: ['id', 'no', 'name', 'itemCategoryName', 'unit1Name', 'quantity'],
    },
    fetchedAt: raw.fetchedAt,
  };
}

export async function queryAccurateWarehousesMaster(params?: {
  bypassCache?: boolean;
}): Promise<ErpWarehousesMasterResult> {
  const [whResp, stock] = await Promise.all([
    fetchAccuratePagedList('/accurate/api/warehouse/list.do', 'id,name,description,suspended', {}, 2, 100),
    queryAccurateWarehouseStock({ summaryOnly: true, bypassCache: params?.bypassCache }),
  ]);

  const summaryByName = new Map(
    stock.warehouses.map((w) => [w.warehouse.toLowerCase(), w])
  );

  const warehouses: ErpWarehouseMasterItem[] = whResp.rows.map((row) => {
    const name = String(row.name || '').trim() || `Gudang #${row.id}`;
    const agg = summaryByName.get(name.toLowerCase());
    return {
      code: String(row.id ?? name),
      name,
      isActive: row.suspended !== true,
      isIntransit: isIntransitWarehouseName(name),
      skuCount: agg?.skuCount || 0,
      totalQty: agg?.totalQty || 0,
      zeroStockCount: agg?.zeroStockCount || 0,
      source: 'stock_summary',
    };
  });

  if (warehouses.length === 0) {
    for (const w of stock.warehouses) {
      warehouses.push({
        code: w.warehouse,
        name: w.warehouse,
        isActive: true,
        isIntransit: isIntransitWarehouseName(w.warehouse),
        skuCount: w.skuCount,
        totalQty: w.totalQty,
        zeroStockCount: w.zeroStockCount,
        source: 'stock_summary',
      });
    }
  }

  const intransitCount = warehouses.filter((w) => w.isIntransit).length;
  return {
    warehouses,
    sourceMode: 'bridge_fallback_stock',
    totalMasterCount: warehouses.length,
    physicalCount: warehouses.length - intransitCount,
    intransitCount,
    fetchedAt: new Date().toISOString(),
  };
}

export async function queryAccurateSalesData(params: {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  bypassCache?: boolean;
}): Promise<ErpSalesQueryResult> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const yearStartIso = `${todayIso.slice(0, 4)}-01-01`;
  const dateFrom = params.dateFrom || yearStartIso;
  const dateTo = params.dateTo || todayIso;
  const cacheKey = `accurate:sales:${dateFrom}:${dateTo}`;
  const cached = getCached<ErpSalesQueryResult>(cacheKey, params.bypassCache);

  let baseResult = cached;
  if (!baseResult) {
    const filterParams: Record<string, string> = {};
    const fromAol = toAccurateDateFilter(dateFrom);
    const toAol = toAccurateDateFilter(dateTo);
    if (fromAol && toAol) {
      filterParams['filter.transDate.op'] = 'BETWEEN';
      filterParams['filter.transDate.val[0]'] = fromAol;
      filterParams['filter.transDate.val[1]'] = toAol;
    }

    const [siList, soList] = await Promise.all([
      fetchAccuratePagedList(
        '/accurate/api/sales-invoice/list.do',
        'id,number,transDate,dueDate,customer,totalAmount,primeOwing,statusName,currency,salesmanName',
        filterParams,
        4,
        100
      ),
      fetchAccuratePagedList(
        '/accurate/api/sales-order/list.do',
        'id,number,transDate,shipDate,customer,totalAmount,statusName',
        filterParams,
        2,
        100
      ).catch(() => ({ rows: [] as Record<string, unknown>[], totalRowCount: 0 })),
    ]);

    const todayMs = new Date(todayIso).getTime();
    const invoices: ErpSalesInvoiceRow[] = siList.rows.map((row) => {
      const total = toNumber(row.totalAmount);
      const balance = Math.max(0, toNumber(row.primeOwing));
      const paid = Math.max(0, total - balance);
      const dateIso = parseAccurateDateToIso(row.transDate);
      const dueIso = parseAccurateDateToIso(row.dueDate) || dateIso;
      const isPaid = balance <= 0.01;
      const dueMs = dueIso ? new Date(dueIso).getTime() : todayMs;
      const isOverdue = !isPaid && !Number.isNaN(dueMs) && dueMs < todayMs;
      const customerObj = row.customer as Record<string, unknown> | undefined;
      const currencyObj = row.currency as Record<string, unknown> | undefined;
      return {
        id: toNumber(row.id),
        docNo: String(row.number || `SI-${row.id}`),
        date: dateIso,
        dueDate: dueIso,
        customerName: String(customerObj?.name || 'Pelanggan').trim(),
        salesmanName: String(row.salesmanName || '-').trim(),
        warehouse: '-',
        currency: String(currencyObj?.code || 'IDR'),
        total,
        paid,
        balance,
        isPaid,
        isOverdue,
        statusCode: isPaid ? 2 : 1,
        statusLabel: String(row.statusName || (isPaid ? 'Lunas' : 'Belum Lunas')),
      };
    });

    const salesOrders: ErpSalesOrderRow[] = soList.rows.map((row) => {
      const customerObj = row.customer as Record<string, unknown> | undefined;
      const statusLabel = String(row.statusName || 'Open');
      const isClosed = /closed|terproses|lunas|selesai/i.test(statusLabel);
      return {
        id: toNumber(row.id),
        docNo: String(row.number || `SO-${row.id}`),
        date: parseAccurateDateToIso(row.transDate),
        shipDate: parseAccurateDateToIso(row.shipDate),
        customerName: String(customerObj?.name || 'Pelanggan').trim(),
        warehouse: '-',
        total: toNumber(row.totalAmount),
        statusCode: isClosed ? 2 : 1,
        statusLabel,
        statusDo: isClosed ? 1 : 0,
        statusSi: isClosed ? 1 : 0,
        isClosed,
      };
    });

    const monthlyMap = new Map<string, ErpSalesMonthlyRow>();
    const custMap = new Map<string, ErpSalesTopCustomer>();
    let totalRevenue = 0;
    let totalPaid = 0;
    let totalReceivable = 0;
    let overdueInvoiceCount = 0;
    let overdueAmount = 0;

    for (const inv of invoices) {
      totalRevenue += inv.total;
      totalPaid += inv.paid;
      totalReceivable += inv.balance;
      if (inv.isOverdue) {
        overdueInvoiceCount++;
        overdueAmount += inv.balance;
      }

      const month = inv.date ? inv.date.slice(0, 7) : todayIso.slice(0, 7);
      const mRow = monthlyMap.get(month) || {
        month,
        invoiceCount: 0,
        revenue: 0,
        paid: 0,
        receivable: 0,
      };
      mRow.invoiceCount++;
      mRow.revenue += inv.total;
      mRow.paid += inv.paid;
      mRow.receivable += inv.balance;
      monthlyMap.set(month, mRow);

      const cKey = inv.customerName.toLowerCase();
      const cRow = custMap.get(cKey) || {
        customerId: inv.id,
        customerCode: '-',
        customerName: inv.customerName,
        invoiceCount: 0,
        totalRevenue: 0,
        totalReceivable: 0,
      };
      cRow.invoiceCount++;
      cRow.totalRevenue += inv.total;
      cRow.totalReceivable += inv.balance;
      custMap.set(cKey, cRow);
    }

    const unpaidInvoices = invoices.filter((i) => !i.isPaid);
    const accurateKpi = {
      invoiceCount: invoices.length,
      totalRevenue,
      totalPaid,
      totalReceivable,
      unpaidInvoiceCount: unpaidInvoices.length,
      overdueInvoiceCount,
      overdueAmount,
      soCount: salesOrders.length,
      soTotalValue: salesOrders.reduce((s, o) => s + o.total, 0),
      soOutstandingCount: salesOrders.filter((o) => !o.isClosed).length,
      doCount: 0,
      returnCount: 0,
      returnTotalValue: 0,
    };
    const salesmanAgg = buildFallbackSalesmanKpi({
      kpi: accurateKpi,
      invoices,
      unpaidInvoices,
    });
    baseResult = {
      period: { dateFrom, dateTo },
      kpi: accurateKpi,
      monthlyRevenue: Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      topCustomers: Array.from(custMap.values())
        .sort((a, b) => b.totalRevenue - a.totalRevenue)
        .slice(0, 15),
      topItems: [],
      salesmanKpi: salesmanAgg.salesmanKpi,
      salesmanMonthly: salesmanAgg.salesmanMonthly,
      salesmanKpiSource: 'database',
      invoices,
      unpaidInvoices,
      overdueInvoices: unpaidInvoices.filter((i) => i.isOverdue),
      salesOrders,
      deliveryOrders: [],
      salesReturns: [],
      fetchedAt: new Date().toISOString(),
    };
    setCached(cacheKey, baseResult);
  }

  const searchLower = String(params.search || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(Number(params.limit) || 35, 300));
  const filterInv = (list: ErpSalesInvoiceRow[]) =>
    searchLower
      ? list.filter(
          (i) =>
            i.docNo.toLowerCase().includes(searchLower) ||
            i.customerName.toLowerCase().includes(searchLower) ||
            (i.salesmanName || '').toLowerCase().includes(searchLower)
        )
      : list;

  return {
    ...baseResult,
    invoices: filterInv(baseResult.invoices).slice(0, limit),
    unpaidInvoices: filterInv(baseResult.unpaidInvoices).slice(0, limit),
    overdueInvoices: filterInv(baseResult.overdueInvoices || []),
    salesOrders: (searchLower
      ? baseResult.salesOrders.filter(
          (o) =>
            o.docNo.toLowerCase().includes(searchLower) ||
            o.customerName.toLowerCase().includes(searchLower)
        )
      : baseResult.salesOrders
    ).slice(0, limit),
  };
}

export async function queryAccuratePurchasingData(params: {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  bypassCache?: boolean;
}): Promise<ErpPurchasingQueryResult> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const yearStartIso = `${todayIso.slice(0, 4)}-01-01`;
  const dateFrom = params.dateFrom || yearStartIso;
  const dateTo = params.dateTo || todayIso;
  const cacheKey = `accurate:purchasing:${dateFrom}:${dateTo}`;
  const cached = getCached<ErpPurchasingQueryResult>(cacheKey, params.bypassCache);

  let baseResult = cached;
  if (!baseResult) {
    const filterParams: Record<string, string> = {};
    const fromAol = toAccurateDateFilter(dateFrom);
    const toAol = toAccurateDateFilter(dateTo);
    if (fromAol && toAol) {
      filterParams['filter.transDate.op'] = 'BETWEEN';
      filterParams['filter.transDate.val[0]'] = fromAol;
      filterParams['filter.transDate.val[1]'] = toAol;
    }

    const [piList, poList] = await Promise.all([
      fetchAccuratePagedList(
        '/accurate/api/purchase-invoice/list.do',
        'id,number,billNumber,transDate,dueDate,vendor,totalAmount,primeOwing,statusName,currency,rate',
        filterParams,
        4,
        100
      ),
      fetchAccuratePagedList(
        '/accurate/api/purchase-order/list.do',
        'id,number,transDate,shipDate,vendor,totalAmount,statusName,currency,rate',
        filterParams,
        2,
        100
      ).catch(() => ({ rows: [] as Record<string, unknown>[], totalRowCount: 0 })),
    ]);

    const todayMs = new Date(todayIso).getTime();
    const invoices: ErpPurchasingInvoiceRow[] = piList.rows.map((row) => {
      const currencyObj = row.currency as Record<string, unknown> | undefined;
      const currency = String(currencyObj?.code || 'IDR');
      const kurs = Math.max(1, toNumber(row.rate) || 1);
      const totalOrig = toNumber(row.totalAmount);
      const totalIdr = currency === 'IDR' ? totalOrig : totalOrig * kurs;
      const balanceOrig = Math.max(0, toNumber(row.primeOwing));
      const balanceIdr = currency === 'IDR' ? balanceOrig : balanceOrig * kurs;
      const paidIdr = Math.max(0, totalIdr - balanceIdr);
      const dateIso = parseAccurateDateToIso(row.transDate);
      const dueIso = parseAccurateDateToIso(row.dueDate) || dateIso;
      const isPaid = balanceIdr <= 0.01;
      const dueMs = dueIso ? new Date(dueIso).getTime() : todayMs;
      const isOverdue = !isPaid && !Number.isNaN(dueMs) && dueMs < todayMs;
      const vendorObj = row.vendor as Record<string, unknown> | undefined;
      const originType: 'Domestic' | 'Import' = currency === 'IDR' ? 'Domestic' : 'Import';
      return {
        id: toNumber(row.id),
        docNo: String(row.number || `PI-${row.id}`),
        refNo: String(row.billNumber || ''),
        date: dateIso,
        dueDate: dueIso,
        supplierName: String(vendorObj?.name || 'Pemasok').trim(),
        originType,
        warehouse: '-',
        currency,
        kurs,
        dppIdr: totalIdr,
        taxIdr: 0,
        totalOrig,
        totalIdr,
        paidIdr,
        balanceIdr,
        isPaid,
        isOverdue,
        isCarryOver: false,
        statusCode: isPaid ? 2 : 1,
        statusLabel: String(row.statusName || (isPaid ? 'Lunas' : 'Belum Lunas')),
      };
    });

    const purchaseOrders: ErpPurchasingOrderRow[] = poList.rows.map((row) => {
      const vendorObj = row.vendor as Record<string, unknown> | undefined;
      const currencyObj = row.currency as Record<string, unknown> | undefined;
      const currency = String(currencyObj?.code || 'IDR');
      const kurs = Math.max(1, toNumber(row.rate) || 1);
      const totalIdr = toNumber(row.totalAmount) * (currency === 'IDR' ? 1 : kurs);
      const statusLabel = String(row.statusName || 'Open');
      const isClosed = /closed|terproses|lunas|selesai/i.test(statusLabel);
      return {
        id: toNumber(row.id),
        docNo: String(row.number || `PO-${row.id}`),
        date: parseAccurateDateToIso(row.transDate),
        expectedDate: parseAccurateDateToIso(row.shipDate),
        supplierName: String(vendorObj?.name || 'Pemasok').trim(),
        originType: currency === 'IDR' ? 'Domestic' : 'Import',
        warehouse: '-',
        currency,
        kurs,
        totalIdr,
        statusGrn: isClosed ? 1 : 0,
        statusRi: isClosed ? 1 : 0,
        isClosed,
        statusCode: isClosed ? 2 : 1,
        statusLabel,
      };
    });

    const monthlyMap = new Map<string, ErpPurchasingMonthlyRow>();
    const supMap = new Map<string, ErpPurchasingTopSupplier>();
    let totalDomestic = 0;
    let totalImport = 0;
    let totalIdrSum = 0;
    let totalPaidSum = 0;
    let totalApSum = 0;
    let overdueCount = 0;
    let overdueAmount = 0;

    for (const inv of invoices) {
      totalIdrSum += inv.totalIdr;
      totalPaidSum += inv.paidIdr;
      totalApSum += inv.balanceIdr;
      if (inv.originType === 'Import') totalImport += inv.totalIdr;
      else totalDomestic += inv.totalIdr;
      if (inv.isOverdue) {
        overdueCount++;
        overdueAmount += inv.balanceIdr;
      }

      const month = inv.date ? inv.date.slice(0, 7) : todayIso.slice(0, 7);
      const mRow = monthlyMap.get(month) || {
        month,
        glDomestic: 0,
        glImport: 0,
        glReturn: 0,
        glDiscount: 0,
        glNetPurchase: 0,
        glOtherCogsCost: 0,
        riInvoiceCount: 0,
        riDomesticDpp: 0,
        riImportDpp: 0,
        riDppIdr: 0,
        riTaxIdr: 0,
        riTotalIdr: 0,
        varianceVsRiDpp: 0,
      };
      mRow.riInvoiceCount++;
      mRow.riDppIdr += inv.dppIdr;
      mRow.riTotalIdr += inv.totalIdr;
      if (inv.originType === 'Import') {
        mRow.glImport += inv.totalIdr;
        mRow.riImportDpp += inv.dppIdr;
      } else {
        mRow.glDomestic += inv.totalIdr;
        mRow.riDomesticDpp += inv.dppIdr;
      }
      mRow.glNetPurchase = mRow.glDomestic + mRow.glImport;
      monthlyMap.set(month, mRow);

      const sKey = inv.supplierName.toLowerCase();
      const sRow = supMap.get(sKey) || {
        supplierId: inv.id,
        supplierCode: '-',
        supplierName: inv.supplierName,
        invoiceCount: 0,
        originType: inv.originType,
        totalDppIdr: 0,
        totalIdr: 0,
        totalPayableIdr: 0,
      };
      sRow.invoiceCount++;
      sRow.totalDppIdr += inv.dppIdr;
      sRow.totalIdr += inv.totalIdr;
      sRow.totalPayableIdr += inv.balanceIdr;
      if (sRow.originType !== inv.originType) sRow.originType = 'Domestic & Import';
      supMap.set(sKey, sRow);
    }

    const unpaidInvoices = invoices.filter((i) => !i.isPaid);
    const apAging = buildAgingFromUnpaid(
      unpaidInvoices.map((i) => ({ dueDate: i.dueDate, balance: i.balanceIdr }))
    );

    const topSuppliers = Array.from(supMap.values())
      .sort((a, b) => b.totalIdr - a.totalIdr)
      .slice(0, 15);

    baseResult = {
      cutoffDate: dateFrom,
      period: { dateFrom, dateTo },
      kpi: {
        glPurchaseDomestic: totalDomestic,
        glPurchaseImport: totalImport,
        glPurchaseReturn: 0,
        glPurchaseDiscount: 0,
        glNetPurchase: totalIdrSum,
        glOtherCogsCost: 0,
        glTotalPurchasingCogs: totalIdrSum,
        apJournalTotal: totalApSum,
        apJournalCarryOver: 0,
        apJournalPeriod: totalApSum,
        riInvoiceCount: invoices.length,
        riDomesticCount: invoices.filter((i) => i.originType === 'Domestic').length,
        riImportCount: invoices.filter((i) => i.originType === 'Import').length,
        riDppIdr: totalIdrSum,
        riTaxIdr: 0,
        riTotalIdr: totalIdrSum,
        riPaidIdr: totalPaidSum,
        varianceGlVsRiDpp: 0,
        apSubLedgerTotalIdr: totalApSum,
        apUnpaidInvoiceCount: unpaidInvoices.length,
        apCarryOverPayableIdr: 0,
        apCarryOverUnpaidCount: 0,
        apOverdueInvoiceCount: overdueCount,
        apOverdueAmountIdr: overdueAmount,
        poCount: purchaseOrders.length,
        poTotalIdr: purchaseOrders.reduce((s, o) => s + o.totalIdr, 0),
        poOutstandingCount: purchaseOrders.filter((o) => !o.isClosed).length,
        grnCount: 0,
        prCount: 0,
        prOutstandingCount: 0,
        returnCountSub: 0,
        returnTotalSubIdr: 0,
        vpCount: 0,
        vpTotalIdr: totalPaidSum,
      },
      monthlyReconciliation: Array.from(monthlyMap.values()).sort((a, b) =>
        a.month.localeCompare(b.month)
      ),
      glPurchasingAccounts: [],
      apAging,
      topApContactsGl: topSuppliers
        .filter((s) => s.totalPayableIdr > 0)
        .map((s) => ({
          contactId: s.supplierId,
          contactCode: s.supplierCode,
          contactName: s.supplierName,
          carryOverBalance: 0,
          periodBalance: s.totalPayableIdr,
          totalBalance: s.totalPayableIdr,
        })),
      topSuppliers,
      topItems: [],
      invoices,
      unpaidInvoices,
      purchaseOrders,
      goodsReceipts: [],
      purchaseRequests: [],
      relationsSupported: false,
      fetchedAt: new Date().toISOString(),
    };
    setCached(cacheKey, baseResult);
  }

  const searchLower = String(params.search || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(Number(params.limit) || 35, 300));
  const filterInv = (list: ErpPurchasingInvoiceRow[]) =>
    searchLower
      ? list.filter(
          (i) =>
            i.docNo.toLowerCase().includes(searchLower) ||
            i.supplierName.toLowerCase().includes(searchLower)
        )
      : list;

  return {
    ...baseResult,
    invoices: filterInv(baseResult.invoices).slice(0, limit),
    unpaidInvoices: filterInv(baseResult.unpaidInvoices).slice(0, limit),
    purchaseOrders: (searchLower
      ? baseResult.purchaseOrders.filter(
          (o) =>
            o.docNo.toLowerCase().includes(searchLower) ||
            o.supplierName.toLowerCase().includes(searchLower)
        )
      : baseResult.purchaseOrders
    ).slice(0, limit),
  };
}

export async function queryAccurateFinanceData(params: {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  bypassCache?: boolean;
}): Promise<ErpFinanceQueryResult> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const yearStartIso = `${todayIso.slice(0, 4)}-01-01`;
  const dateFrom = params.dateFrom || yearStartIso;
  const dateTo = params.dateTo || todayIso;
  const cacheKey = `accurate:finance:${dateFrom}:${dateTo}`;
  const cached = getCached<ErpFinanceQueryResult>(cacheKey, params.bypassCache);
  if (cached) return cached;

  const [glList, salesData, purchasingData] = await Promise.all([
    fetchAccuratePagedList(
      '/accurate/api/glaccount/list.do',
      'id,no,name,accountType,accountTypeName,balance,suspended',
      {},
      5,
      100
    ),
    queryAccurateSalesData({ dateFrom, dateTo, limit: 200, bypassCache: params.bypassCache }),
    queryAccuratePurchasingData({ dateFrom, dateTo, limit: 200, bypassCache: params.bypassCache }),
  ]);

  const pnlAccounts: ErpFinancePnlAccountRow[] = [];
  const balanceSheetAccounts: ErpFinanceBsAccountRow[] = [];
  const arAccounts: ErpFinanceBsAccountRow[] = [];
  const apAccounts: ErpFinanceBsAccountRow[] = [];

  let revenue = 0;
  let cogs = 0;
  let opex = 0;
  let otherIncome = 0;
  let otherExpense = 0;
  let cashAndBank = 0;
  let inventoryBalance = 0;
  let totalArGl = 0;
  let totalApGl = 0;

  for (const acc of glList.rows) {
    if (acc.suspended === true) continue;
    const accountNo = String(acc.no || acc.id || '').trim();
    const accountName = String(acc.name || '').trim();
    const accType = String(acc.accountType || '').toUpperCase();
    const balance = toNumber(acc.balance);

    const isPnl = [
      'REVENUE',
      'COGS',
      'EXPENSE',
      'OTHER_INCOME',
      'OTHER_EXPENSE',
    ].includes(accType);

    if (isPnl) {
      let section = 'Beban Operasional';
      let ctipe = 6;
      if (accType === 'REVENUE') {
        section = 'Pendapatan';
        ctipe = 4;
        revenue += balance;
      } else if (accType === 'COGS') {
        section = 'HPP / Beban Pokok';
        ctipe = 5;
        cogs += balance;
      } else if (accType === 'OTHER_INCOME') {
        section = 'Pendapatan Lainnya';
        ctipe = 7;
        otherIncome += balance;
      } else if (accType === 'OTHER_EXPENSE') {
        section = 'Beban Lainnya';
        ctipe = 8;
        otherExpense += balance;
      } else {
        opex += balance;
      }
      pnlAccounts.push({
        accountNo,
        accountName,
        ctipe,
        cdc: accType === 'REVENUE' || accType === 'OTHER_INCOME' ? 'C' : 'D',
        section,
        debit: accType === 'REVENUE' || accType === 'OTHER_INCOME' ? 0 : balance,
        credit: accType === 'REVENUE' || accType === 'OTHER_INCOME' ? balance : 0,
        amount: balance,
        hasAnomaly: false,
      });
    } else {
      const isAr = accType === 'ACCOUNT_RECEIVABLE';
      const isAp = accType === 'ACCOUNT_PAYABLE';
      if (accType === 'CASH_BANK') cashAndBank += balance;
      if (accType === 'INVENTORY') inventoryBalance += balance;
      if (isAr) totalArGl += balance;
      if (isAp) totalApGl += balance;

      const row: ErpFinanceBsAccountRow = {
        accountNo,
        accountName,
        ctipe: isAp || /LIABILITY|PAYABLE/.test(accType) ? 2 : /EQUITY/.test(accType) ? 3 : 1,
        cdc: isAp || /LIABILITY|PAYABLE|EQUITY/.test(accType) ? 'C' : 'D',
        section: String(acc.accountTypeName || accType || 'Neraca'),
        isAr,
        isAp,
        isArAp: isAr || isAp,
        carryOverBalance: 0,
        periodBalance: balance,
        balance,
        hasAnomaly: false,
      };
      balanceSheetAccounts.push(row);
      if (isAr) arAccounts.push(row);
      if (isAp) apAccounts.push(row);
    }
  }

  // Fallback to sales/purchasing revenue if GL balances aren't returned on list endpoint
  if (revenue === 0 && salesData.kpi.totalRevenue > 0) {
    revenue = salesData.kpi.totalRevenue;
  }
  const grossProfit = revenue - cogs;
  const operatingProfit = grossProfit - opex;
  const netIncome = operatingProfit + otherIncome - otherExpense;

  const arAging = buildAgingFromUnpaid(
    salesData.unpaidInvoices.map((i) => ({ dueDate: i.dueDate, balance: i.balance }))
  );

  const topArContacts: ErpFinanceContactBalanceRow[] = salesData.topCustomers
    .filter((c) => c.totalReceivable > 0)
    .map((c) => ({
      contactId: c.customerId,
      contactCode: c.customerCode,
      contactName: c.customerName,
      carryOverBalance: 0,
      periodBalance: c.totalReceivable,
      totalBalance: c.totalReceivable,
    }));

  const result: ErpFinanceQueryResult = {
    cutoffDate: dateFrom,
    period: { dateFrom, dateTo },
    coverage: {
      minDateAll: dateFrom,
      maxDateAll: dateTo,
      totalRowsAll: glList.rows.length,
      minDateActive: dateFrom,
      maxDateActive: dateTo,
      totalRowsActive: glList.rows.length,
      anomalyCount: 0,
    },
    kpi: {
      revenue,
      cogs,
      grossProfit,
      grossMarginPct: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
      opex,
      operatingProfit,
      otherIncome,
      otherExpense,
      profitBeforeTax: netIncome,
      otherAdj: otherIncome - otherExpense,
      taxExpense: 0,
      netIncome,
      netMarginPct: revenue > 0 ? (netIncome / revenue) * 100 : 0,
      totalArJournal: totalArGl || salesData.kpi.totalReceivable,
      totalArCarryOver: 0,
      totalArPeriod: totalArGl || salesData.kpi.totalReceivable,
      totalApJournal: totalApGl || purchasingData.kpi.apSubLedgerTotalIdr,
      totalApCarryOver: 0,
      totalApPeriod: totalApGl || purchasingData.kpi.apSubLedgerTotalIdr,
      arUnpaidInvoiceTotal: salesData.kpi.totalReceivable,
      arUnpaidInvoiceCount: salesData.kpi.unpaidInvoiceCount,
      arOverdueTotal: salesData.kpi.overdueAmount,
      arOverdueCount: salesData.kpi.overdueInvoiceCount,
      cashAndBankMovement: cashAndBank,
      inventoryMovement: inventoryBalance,
    },
    monthlyPnl: salesData.monthlyRevenue.map((m) => ({
      month: m.month,
      revenue: m.revenue,
      cogs: 0,
      grossProfit: m.revenue,
      opex: 0,
      netIncome: m.revenue,
    })),
    pnlAccounts,
    balanceSheetAccounts,
    arAccounts,
    apAccounts,
    topArContacts,
    topApContacts: purchasingData.topApContactsGl,
    arAging,
    fetchedAt: new Date().toISOString(),
  };

  setCached(cacheKey, result);
  return result;
}

export async function queryAccurateAssetsData(params: {
  search?: string;
  category?: string;
  includeDisposed?: boolean;
  limit?: number;
  bypassCache?: boolean;
}): Promise<ErpAssetsQueryResult> {
  const cacheKey = 'accurate:assets:all';
  let allItems = getCached<ErpAssetItem[]>(cacheKey, params.bypassCache);

  if (!allItems) {
    const { rows } = await fetchAccuratePagedList(
      '/accurate/api/fixed-asset/list.do',
      'id,number,description,faType,assetCost,accumulatedDepreciation,bookValue,estimatedLifeYear,estimatedLifeMonth,transDate,usageDate,quantity,disposed,depreciationMethodName',
      {},
      4,
      100
    );

    allItems = rows.map((row) => {
      const faTypeObj = row.faType as Record<string, unknown> | undefined;
      const categoryName = String(faTypeObj?.name || 'Aset Tetap').trim();
      const mappedCategory = mapAccurateAssetOperationalCategory(categoryName);
      const acquisitionCost = toNumber(row.assetCost);
      const accumulatedDepreciation = toNumber(row.accumulatedDepreciation);
      const netBookValue =
        row.bookValue !== undefined
          ? toNumber(row.bookValue)
          : Math.max(0, acquisitionCost - accumulatedDepreciation);
      const lifeYears = toNumber(row.estimatedLifeYear);
      const lifeMonths = lifeYears * 12 + toNumber(row.estimatedLifeMonth);
      const monthlyDep = lifeMonths > 0 ? acquisitionCost / lifeMonths : 0;
      const isDisposed = row.disposed === true;
      const isFullyDepreciated = !isDisposed && acquisitionCost > 0 && netBookValue <= 0.01;
      return {
        id: toNumber(row.id),
        assetCode: String(row.number || `FA-${row.id}`),
        name: String(row.description || `Aset #${row.id}`).trim(),
        categoryCode: String(faTypeObj?.id || '-'),
        categoryName,
        mappedCategory,
        branch: '-',
        location: '-',
        division: '-',
        subDivision: '-',
        costCenter: '-',
        serialOrPlate: '',
        notes: '',
        purchaseDate: parseAccurateDateToIso(row.transDate),
        useDate: parseAccurateDateToIso(row.usageDate),
        retireDate: '',
        quantity: Math.max(1, toNumber(row.quantity) || 1),
        unit: 'Unit',
        currency: 'IDR',
        acquisitionCost,
        residualValue: 0,
        monthlyDepreciation: monthlyDep,
        accumulatedDepreciation,
        netBookValue,
        usefulLifeRaw: lifeYears || lifeMonths,
        usefulLifeMonths: lifeMonths,
        usefulLifeYears: lifeYears || (lifeMonths > 0 ? lifeMonths / 12 : 0),
        usefulLifeUnit: lifeYears > 0 ? 'years' : 'months',
        depreciatedMonths: monthlyDep > 0 ? Math.round(accumulatedDepreciation / monthlyDep) : 0,
        remainingLifeMonths: monthlyDep > 0 ? Math.round(netBookValue / monthlyDep) : 0,
        depreciationMethod: String(row.depreciationMethodName || 'Garis Lurus'),
        coaAsset: '',
        coaAssetName: '',
        coaAccumDep: '',
        coaDepExpense: '',
        isDisposed,
        isClosed: isDisposed,
        isFullyDepreciated,
        isIntangible: false,
        statusCode: isDisposed ? 0 : 1,
        statusLabel: isDisposed ? 'Disposed' : isFullyDepreciated ? 'Susut Penuh' : 'Aktif',
      };
    });
    setCached(cacheKey, allItems);
  }

  let filtered = params.includeDisposed ? allItems : allItems.filter((a) => !a.isDisposed);
  const searchLower = String(params.search || '').trim().toLowerCase();
  const catLower = String(params.category || '').trim().toLowerCase();
  if (catLower) {
    filtered = filtered.filter(
      (a) =>
        a.categoryName.toLowerCase() === catLower || a.mappedCategory.toLowerCase() === catLower
    );
  }
  if (searchLower) {
    filtered = filtered.filter(
      (a) =>
        a.assetCode.toLowerCase().includes(searchLower) ||
        a.name.toLowerCase().includes(searchLower) ||
        a.categoryName.toLowerCase().includes(searchLower)
    );
  }

  const byCatMap = new Map<string, ErpAssetCategorySummary>();
  for (const a of filtered) {
    const key = a.categoryName.toLowerCase();
    const entry = byCatMap.get(key) || {
      categoryCode: a.categoryCode,
      categoryName: a.categoryName,
      mappedCategory: a.mappedCategory,
      assetCount: 0,
      totalQty: 0,
      acquisitionCost: 0,
      accumulatedDepreciation: 0,
      netBookValue: 0,
      monthlyDepreciation: 0,
    };
    entry.assetCount++;
    entry.totalQty += a.quantity;
    entry.acquisitionCost += a.acquisitionCost;
    entry.accumulatedDepreciation += a.accumulatedDepreciation;
    entry.netBookValue += a.netBookValue;
    entry.monthlyDepreciation += a.monthlyDepreciation;
    byCatMap.set(key, entry);
  }

  const limit = Math.max(1, Math.min(Number(params.limit) || 500, 1000));
  return {
    sourceTable: 'accurate/api/fixed-asset/list.do',
    kpi: {
      totalAssets: filtered.length,
      totalQty: filtered.reduce((s, a) => s + a.quantity, 0),
      disposedCount: filtered.filter((a) => a.isDisposed).length,
      fullyDepreciatedCount: filtered.filter((a) => a.isFullyDepreciated).length,
      expiringWithin12MonthsCount: filtered.filter(
        (a) => !a.isDisposed && !a.isFullyDepreciated && a.remainingLifeMonths > 0 && a.remainingLifeMonths <= 12
      ).length,
      vehicleCount: filtered.filter((a) => a.mappedCategory === 'Kendaraan').length,
      totalAcquisitionCost: filtered.reduce((s, a) => s + a.acquisitionCost, 0),
      totalAccumulatedDepreciation: filtered.reduce((s, a) => s + a.accumulatedDepreciation, 0),
      totalNetBookValue: filtered.reduce((s, a) => s + a.netBookValue, 0),
      totalMonthlyDepreciation: filtered.reduce((s, a) => s + a.monthlyDepreciation, 0),
    },
    byCategory: Array.from(byCatMap.values()).sort((a, b) => b.netBookValue - a.netBookValue),
    items: filtered.slice(0, limit),
    totalMatched: filtered.length,
    fetchedAt: new Date().toISOString(),
  };
}

export async function buildAccurateAiContext(
  question: string,
  _history: { role: 'user' | 'assistant'; content: string }[] = [],
  allowedScopes?: AllowedAiDataScopes
): Promise<ErpStockAiContext> {
  const cfg = readAccurateEnvConfig();
  if (!cfg.accessToken) {
    return {
      configured: false,
      connected: false,
      totalRows: 0,
      matchedCount: 0,
      summaryText: '',
    };
  }

  const qLower = question.toLowerCase();
  const parts: string[] = [];
  const deniedDomains: string[] = [];
  let totalRows = 0;
  let matchedCount = 0;

  const canInv = !allowedScopes || allowedScopes.stock;
  const canSales = !allowedScopes || allowedScopes.sales;
  const canPurch = !allowedScopes || allowedScopes.purchasing;
  const canFin = !allowedScopes || allowedScopes.finance;
  const canAssets = !allowedScopes || allowedScopes.erpAssets;

  const wantsSales = /jual|sales|omzet|omset|faktur|invoice|piutang|customer|pelanggan|so\b/i.test(qLower);
  const wantsPurch = /beli|purchas|supplier|vendor|hutang|utang|po\b/i.test(qLower);
  const wantsFin = /laba|rugi|neraca|kas|bank|keuangan|finance|coa|gl|beban|biaya/i.test(qLower);
  const wantsAssets = /aset|asset|kendaraan|penyusutan|depresiasi/i.test(qLower);
  const wantsInv =
    /stok|stock|gudang|barang|item|sku|persediaan|inventory/i.test(qLower) ||
    (!wantsSales && !wantsPurch && !wantsFin && !wantsAssets);

  try {
    if (wantsInv) {
      if (!canInv) {
        deniedDomains.push('Stok & Inventory ERP');
      } else {
        const stock = await queryAccurateWarehouseStock({ limit: 40 });
        totalRows += stock.totalRows;
        matchedCount += stock.items.length;
        const topLines = stock.items
          .slice(0, 25)
          .map((i) => `- [${i.code}] ${i.name} | Gudang: ${i.warehouse} | Qty: ${i.qty} ${i.unit} (${i.category})`)
          .join('\n');
        parts.push(
          `[DATA ACCURATE ONLINE — STOK BARANG (${stock.totalRows} baris aktif)]\n${topLines || '(Tidak ada data stok)'}`
        );
      }
    }

    if (wantsSales) {
      if (!canSales) {
        deniedDomains.push('Penjualan ERP');
      } else {
        const sales = await queryAccurateSalesData({ limit: 25 });
        totalRows += sales.kpi.invoiceCount;
        matchedCount += sales.invoices.length;
        parts.push(
          `[DATA ACCURATE ONLINE — PENJUALAN (${sales.period.dateFrom} s/d ${sales.period.dateTo})]\n` +
            `- Jumlah Faktur: ${sales.kpi.invoiceCount} | Total Penjualan: Rp ${Math.round(sales.kpi.totalRevenue).toLocaleString('id-ID')}\n` +
            `- Total Piutang Belum Lunas: Rp ${Math.round(sales.kpi.totalReceivable).toLocaleString('id-ID')} (${sales.kpi.unpaidInvoiceCount} faktur, jatuh tempo: ${sales.kpi.overdueInvoiceCount})\n` +
            `- Top Customer: ${sales.topCustomers
              .slice(0, 5)
              .map((c) => `${c.customerName} (Rp ${Math.round(c.totalRevenue).toLocaleString('id-ID')})`)
              .join('; ')}`
        );
      }
    }

    if (wantsPurch) {
      if (!canPurch) {
        deniedDomains.push('Pembelian ERP');
      } else {
        const purch = await queryAccuratePurchasingData({ limit: 25 });
        totalRows += purch.kpi.riInvoiceCount;
        matchedCount += purch.invoices.length;
        parts.push(
          `[DATA ACCURATE ONLINE — PEMBELIAN (${purch.period.dateFrom} s/d ${purch.period.dateTo})]\n` +
            `- Jumlah Faktur Pembelian: ${purch.kpi.riInvoiceCount} | Total Pembelian: Rp ${Math.round(purch.kpi.riTotalIdr).toLocaleString('id-ID')}\n` +
            `- Total Hutang Usaha: Rp ${Math.round(purch.kpi.apSubLedgerTotalIdr).toLocaleString('id-ID')} (${purch.kpi.apUnpaidInvoiceCount} faktur)\n` +
            `- Top Supplier: ${purch.topSuppliers
              .slice(0, 5)
              .map((s) => `${s.supplierName} (Rp ${Math.round(s.totalIdr).toLocaleString('id-ID')})`)
              .join('; ')}`
        );
      }
    }

    if (wantsFin) {
      if (!canFin) {
        deniedDomains.push('Keuangan ERP');
      } else {
        const fin = await queryAccurateFinanceData({});
        totalRows += fin.coverage.totalRowsActive;
        parts.push(
          `[DATA ACCURATE ONLINE — RINGKASAN KEUANGAN (${fin.period.dateFrom} s/d ${fin.period.dateTo})]\n` +
            `- Pendapatan: Rp ${Math.round(fin.kpi.revenue).toLocaleString('id-ID')} | HPP: Rp ${Math.round(fin.kpi.cogs).toLocaleString('id-ID')} | Laba Kotor: Rp ${Math.round(fin.kpi.grossProfit).toLocaleString('id-ID')}\n` +
            `- Beban Operasional: Rp ${Math.round(fin.kpi.opex).toLocaleString('id-ID')} | Laba Bersih: Rp ${Math.round(fin.kpi.netIncome).toLocaleString('id-ID')}\n` +
            `- Saldo Kas & Bank: Rp ${Math.round(fin.kpi.cashAndBankMovement).toLocaleString('id-ID')} | Piutang: Rp ${Math.round(fin.kpi.totalArJournal).toLocaleString('id-ID')} | Hutang: Rp ${Math.round(fin.kpi.totalApJournal).toLocaleString('id-ID')}`
        );
      }
    }

    if (wantsAssets) {
      if (!canAssets) {
        deniedDomains.push('Aset Tetap ERP');
      } else {
        const assets = await queryAccurateAssetsData({ limit: 30 });
        totalRows += assets.kpi.totalAssets;
        matchedCount += assets.items.length;
        parts.push(
          `[DATA ACCURATE ONLINE — ASET TETAP]\n` +
            `- Total Aset Aktif: ${assets.kpi.totalAssets} | Nilai Perolehan: Rp ${Math.round(assets.kpi.totalAcquisitionCost).toLocaleString('id-ID')} | Nilai Buku: Rp ${Math.round(assets.kpi.totalNetBookValue).toLocaleString('id-ID')}`
        );
      }
    }

    return {
      configured: true,
      connected: true,
      totalRows,
      matchedCount,
      summaryText: parts.join('\n\n'),
      ...(deniedDomains.length > 0 ? { deniedDomains } : {}),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membaca data Accurate Online.';
    return {
      configured: true,
      connected: false,
      totalRows: 0,
      matchedCount: 0,
      summaryText: `[ACCURATE ONLINE TIDAK TERHUBUNG: ${msg}]`,
      ...(deniedDomains.length > 0 ? { deniedDomains } : {}),
    };
  }
}
