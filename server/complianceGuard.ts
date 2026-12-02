import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  COMPLIANCE_METRIC_META,
  type ComplianceDomain,
  type ComplianceDomainSummary,
  type ComplianceGuardReport,
  type ComplianceMetricKind,
  type ComplianceRuleConfig,
  type ComplianceRuleEvaluation,
  type ComplianceSeverity,
  type ComplianceViolationItem,
  type ExtractedComplianceRuleDraft,
} from '../src/types/compliance.ts';
import {
  isAccurateProviderActive,
  queryAccuratePurchasingData,
  queryAccurateSalesData,
  queryAccurateWarehouseStock,
} from './erpAccurate.ts';
import { isEmbeddedDemoModeActive } from './erpEmbeddedDemoDb.ts';
import {
  isIntransitWarehouseName,
  queryErpPurchasingData,
  queryErpSalesData,
  queryErpWarehouseStock,
  type ErpPurchasingQueryResult,
  type ErpSalesQueryResult,
  type ErpStockQueryResult,
} from './erpMysql.ts';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const RULES_PATH = path.join(DATA_DIR, 'compliance-rules.json');
const ACTIVE_CUTOFF_DATE = '2026-03-01';

interface ComplianceRuleStore {
  version: number;
  rules: ComplianceRuleConfig[];
}

let cachedRulesStore: ComplianceRuleStore | null = null;

function createDefaultComplianceRules(nowIso: string): ComplianceRuleConfig[] {
  return [
    {
      id: 'cmp-sal-do-si',
      code: 'CMP-SAL-01',
      title: 'Batas Waktu Penerbitan Faktur (DO → SI)',
      description:
        'Setiap Delivery Order (DO) yang sudah dikirim wajib dibuatkan Faktur Penjualan (SI) maksimal 3 hari sejak tanggal pengiriman.',
      domain: 'sales',
      metricKind: 'do_to_si_sla',
      thresholdValue: 3,
      thresholdUnit: 'hari',
      severity: 'critical',
      enabled: true,
      sopDocNumber: 'SOP-SAL-002',
      sopTitle: 'Prosedur Pengiriman Barang & Penagihan Penjualan',
      sopClause: 'Pasal 4.2 — Penerbitan Faktur maksimal H+3 setelah DO terbit',
      ownerDivision: 'Sales & Finance',
      source: 'default',
      createdBy: 'system',
      updatedAt: nowIso,
    },
    {
      id: 'cmp-sal-ar-overdue',
      code: 'CMP-SAL-02',
      title: 'Batas Toleransi Piutang Jatuh Tempo (AR Overdue)',
      description:
        'Faktur penjualan yang melewati jatuh tempo lebih dari 14 hari wajib dilakukan penagihan intensif dan penahanan pengiriman baru.',
      domain: 'sales',
      metricKind: 'ar_overdue_days',
      thresholdValue: 14,
      thresholdUnit: 'hari',
      severity: 'critical',
      enabled: true,
      sopDocNumber: 'SOP-FIN-004',
      sopTitle: 'Prosedur Pengendalian Kredit & Penagihan Piutang (AR)',
      sopClause: 'Pasal 5.1 — Toleransi keterlambatan pembayaran maksimal 14 hari kalender',
      ownerDivision: 'Finance & Sales',
      source: 'default',
      createdBy: 'system',
      updatedAt: nowIso,
    },
    {
      id: 'cmp-sal-ar-exposure',
      code: 'CMP-SAL-03',
      title: 'Batas Eksposur Piutang Overdue per Customer',
      description:
        'Total piutang jatuh tempo pada satu customer tidak boleh melampaui Rp 150.000.000 tanpa persetujuan kredit Direksi.',
      domain: 'sales',
      metricKind: 'ar_customer_exposure',
      thresholdValue: 150_000_000,
      thresholdUnit: 'Rp',
      severity: 'warning',
      enabled: true,
      sopDocNumber: 'SOP-FIN-004',
      sopTitle: 'Prosedur Pengendalian Kredit & Penagihan Piutang (AR)',
      sopClause: 'Pasal 3.4 — Plafon eksposur piutang overdue per pelanggan Rp 150 juta',
      ownerDivision: 'Finance & Sales',
      source: 'default',
      createdBy: 'system',
      updatedAt: nowIso,
    },
    {
      id: 'cmp-pur-pr-po',
      code: 'CMP-PUR-01',
      title: 'SLA Pemrosesan PR Disetujui ke PO',
      description:
        'Purchase Request (PR) yang sudah disetujui wajib diproses menjadi Purchase Order (PO) maksimal 5 hari kerja.',
      domain: 'purchasing',
      metricKind: 'pr_to_po_sla',
      thresholdValue: 5,
      thresholdUnit: 'hari',
      severity: 'warning',
      enabled: true,
      sopDocNumber: 'SOP-PUR-001',
      sopTitle: 'Prosedur Permintaan & Pengadaan Barang (PR ke PO)',
      sopClause: 'Pasal 3.2 — SLA penerbitan PO maksimal 5 hari setelah PR disetujui',
      ownerDivision: 'Purchasing',
      source: 'default',
      createdBy: 'system',
      updatedAt: nowIso,
    },
    {
      id: 'cmp-pur-po-grn',
      code: 'CMP-PUR-02',
      title: 'SLA Penerimaan Barang dari PO (PO → GRN)',
      description:
        'Purchase Order (PO) yang sudah diterbitkan wajib dikonfirmasi atau diterima barangnya (GRN) dalam 14 hari agar suplai tidak terhambat.',
      domain: 'purchasing',
      metricKind: 'po_to_grn_sla',
      thresholdValue: 14,
      thresholdUnit: 'hari',
      severity: 'warning',
      enabled: true,
      sopDocNumber: 'SOP-PUR-002',
      sopTitle: 'Prosedur Penerimaan Barang Gudang & Verifikasi PO',
      sopClause: 'Pasal 4.1 — Monitoring keterlambatan pengiriman supplier > 14 hari',
      ownerDivision: 'Purchasing & Gudang',
      source: 'default',
      createdBy: 'system',
      updatedAt: nowIso,
    },
    {
      id: 'cmp-pur-grn-ri',
      code: 'CMP-PUR-03',
      title: 'SLA Verifikasi GRN ke Faktur Pembelian (RI)',
      description:
        'Barang yang sudah diterima di gudang (GRN) wajib dicocokkan (3-way matching) dan dibuatkan Faktur Pembelian maksimal 7 hari.',
      domain: 'purchasing',
      metricKind: 'grn_to_ri_sla',
      thresholdValue: 7,
      thresholdUnit: 'hari',
      severity: 'warning',
      enabled: true,
      sopDocNumber: 'SOP-FIN-002',
      sopTitle: 'Prosedur Three-Way Matching & Pencatatan Hutang (AP)',
      sopClause: 'Pasal 3.3 — Pencatatan faktur pembelian maksimal H+7 setelah GRN',
      ownerDivision: 'Finance & Purchasing',
      source: 'default',
      createdBy: 'system',
      updatedAt: nowIso,
    },
    {
      id: 'cmp-pur-ap-overdue',
      code: 'CMP-PUR-04',
      title: 'Kepatuhan Jatuh Tempo Pembayaran Supplier (AP)',
      description:
        'Faktur pembelian belum lunas yang lewat jatuh tempo lebih dari 7 hari harus segera dijadwalkan pembayaran (VP) untuk menjaga reputasi vendor.',
      domain: 'purchasing',
      metricKind: 'ap_overdue_days',
      thresholdValue: 7,
      thresholdUnit: 'hari',
      severity: 'critical',
      enabled: true,
      sopDocNumber: 'SOP-FIN-003',
      sopTitle: 'Prosedur Pembayaran Supplier & Pengelolaan Hutang Usaha',
      sopClause: 'Pasal 5.2 — Toleransi keterlambatan pelunasan hutang supplier maks. 7 hari',
      ownerDivision: 'Finance',
      source: 'default',
      createdBy: 'system',
      updatedAt: nowIso,
    },
    {
      id: 'cmp-inv-stock-min',
      code: 'CMP-INV-01',
      title: 'Kepatuhan Safety Stock Barang Fisik Aktif',
      description:
        'SKU barang aktif di gudang fisik (tidak termasuk Gudang Intransit) tidak boleh berada di bawah stok pengaman 5 unit tanpa pengajuan PR.',
      domain: 'inventory',
      metricKind: 'stock_zero_active',
      thresholdValue: 5,
      thresholdUnit: 'unit',
      severity: 'warning',
      enabled: true,
      sopDocNumber: 'SOP-INV-001',
      sopTitle: 'Prosedur Pengendalian Stok Minimum & Reorder Point Gudang',
      sopClause: 'Pasal 4.3 — Batas stok pengaman (safety stock) minimal 5 unit per SKU aktif',
      ownerDivision: 'Gudang & PPIC',
      source: 'default',
      createdBy: 'system',
      updatedAt: nowIso,
    },
  ];
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function saveRulesStore(store: ComplianceRuleStore): void {
  ensureDataDir();
  const tmpPath = `${RULES_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, RULES_PATH);
  cachedRulesStore = store;
}

function loadRulesStore(): ComplianceRuleStore {
  if (cachedRulesStore) return cachedRulesStore;
  const nowIso = new Date().toISOString();
  if (fs.existsSync(RULES_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(RULES_PATH, 'utf8')) as ComplianceRuleStore;
      if (parsed && Array.isArray(parsed.rules)) {
        cachedRulesStore = parsed;
        return parsed;
      }
    } catch (err) {
      console.warn('Failed reading compliance rules store, re-seeding:', err);
    }
  }
  const seeded: ComplianceRuleStore = {
    version: 1,
    rules: createDefaultComplianceRules(nowIso),
  };
  saveRulesStore(seeded);
  return seeded;
}

export function listComplianceRules(): ComplianceRuleConfig[] {
  return loadRulesStore().rules;
}

const VALID_METRICS = new Set<string>(Object.keys(COMPLIANCE_METRIC_META));
const VALID_SEVERITIES = new Set<ComplianceSeverity>(['critical', 'warning', 'info']);

function sanitizeString(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

export interface UpsertComplianceRuleInput {
  title: string;
  description?: string;
  metricKind: ComplianceMetricKind;
  thresholdValue: number;
  severity?: ComplianceSeverity;
  enabled?: boolean;
  sopId?: string;
  sopDocNumber: string;
  sopTitle: string;
  sopClause: string;
  ownerDivision?: string;
  source?: 'default' | 'custom' | 'ai_extracted';
}

export function createComplianceRule(
  input: UpsertComplianceRuleInput,
  actor: string,
): { rule?: ComplianceRuleConfig; error?: string } {
  if (!VALID_METRICS.has(input.metricKind)) {
    return { error: 'Jenis metrik kepatuhan ERP tidak valid.' };
  }
  const meta = COMPLIANCE_METRIC_META[input.metricKind];
  const title = sanitizeString(input.title, 160);
  if (title.length < 4) {
    return { error: 'Judul aturan SOP minimal 4 karakter.' };
  }
  const threshold = Number(input.thresholdValue);
  if (!Number.isFinite(threshold) || threshold < meta.minThreshold || threshold > meta.maxThreshold) {
    return {
      error: `Nilai batas harus antara ${meta.minThreshold} dan ${meta.maxThreshold} ${meta.defaultUnit}.`,
    };
  }
  const severity: ComplianceSeverity =
    input.severity && VALID_SEVERITIES.has(input.severity) ? input.severity : 'warning';

  const store = loadRulesStore();
  const domainPrefix =
    meta.domain === 'sales' ? 'SAL' : meta.domain === 'purchasing' ? 'PUR' : 'INV';
  const seq =
    store.rules.filter((r) => r.domain === meta.domain).length + 1;
  const code = `CMP-${domainPrefix}-${String(seq).padStart(2, '0')}`;
  const nowIso = new Date().toISOString();

  const rule: ComplianceRuleConfig = {
    id: `cmp-${crypto.randomUUID().slice(0, 8)}`,
    code,
    title,
    description: sanitizeString(input.description || meta.description, 420),
    domain: meta.domain,
    metricKind: input.metricKind,
    thresholdValue: Math.round(threshold),
    thresholdUnit: meta.defaultUnit,
    severity,
    enabled: input.enabled !== false,
    ...(input.sopId ? { sopId: sanitizeString(input.sopId, 120) } : {}),
    sopDocNumber: sanitizeString(input.sopDocNumber || 'SOP-CUSTOM', 60),
    sopTitle: sanitizeString(input.sopTitle || title, 180),
    sopClause: sanitizeString(input.sopClause || title, 260),
    ownerDivision: sanitizeString(input.ownerDivision || 'Operasional', 80),
    source: input.source === 'ai_extracted' ? 'ai_extracted' : 'custom',
    createdBy: sanitizeString(actor, 80),
    updatedAt: nowIso,
  };

  store.rules.push(rule);
  saveRulesStore(store);
  return { rule };
}

export function updateComplianceRule(
  id: string,
  patch: Partial<UpsertComplianceRuleInput>,
): { rule?: ComplianceRuleConfig; error?: string; status?: number } {
  const store = loadRulesStore();
  const idx = store.rules.findIndex((r) => r.id === id);
  if (idx === -1) {
    return { error: 'Aturan compliance tidak ditemukan.', status: 404 };
  }
  const existing = store.rules[idx];
  const nextMetric: ComplianceMetricKind =
    patch.metricKind && VALID_METRICS.has(patch.metricKind)
      ? patch.metricKind
      : existing.metricKind;
  const meta = COMPLIANCE_METRIC_META[nextMetric];

  let nextThreshold = existing.thresholdValue;
  if (patch.thresholdValue !== undefined) {
    const n = Number(patch.thresholdValue);
    if (!Number.isFinite(n) || n < meta.minThreshold || n > meta.maxThreshold) {
      return {
        error: `Nilai batas harus antara ${meta.minThreshold} dan ${meta.maxThreshold} ${meta.defaultUnit}.`,
        status: 400,
      };
    }
    nextThreshold = Math.round(n);
  }

  const nextSeverity: ComplianceSeverity =
    patch.severity && VALID_SEVERITIES.has(patch.severity) ? patch.severity : existing.severity;

  const updated: ComplianceRuleConfig = {
    ...existing,
    title: patch.title !== undefined ? sanitizeString(patch.title, 160) || existing.title : existing.title,
    description:
      patch.description !== undefined
        ? sanitizeString(patch.description, 420)
        : existing.description,
    domain: meta.domain,
    metricKind: nextMetric,
    thresholdValue: nextThreshold,
    thresholdUnit: meta.defaultUnit,
    severity: nextSeverity,
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled,
    sopId: patch.sopId !== undefined ? sanitizeString(patch.sopId, 120) || undefined : existing.sopId,
    sopDocNumber:
      patch.sopDocNumber !== undefined
        ? sanitizeString(patch.sopDocNumber, 60) || existing.sopDocNumber
        : existing.sopDocNumber,
    sopTitle:
      patch.sopTitle !== undefined
        ? sanitizeString(patch.sopTitle, 180) || existing.sopTitle
        : existing.sopTitle,
    sopClause:
      patch.sopClause !== undefined
        ? sanitizeString(patch.sopClause, 260) || existing.sopClause
        : existing.sopClause,
    ownerDivision:
      patch.ownerDivision !== undefined
        ? sanitizeString(patch.ownerDivision, 80) || existing.ownerDivision
        : existing.ownerDivision,
    updatedAt: new Date().toISOString(),
  };

  store.rules[idx] = updated;
  saveRulesStore(store);
  return { rule: updated };
}

export function deleteComplianceRule(id: string): { ok?: boolean; error?: string; status?: number } {
  const store = loadRulesStore();
  const idx = store.rules.findIndex((r) => r.id === id);
  if (idx === -1) {
    return { error: 'Aturan compliance tidak ditemukan.', status: 404 };
  }
  store.rules.splice(idx, 1);
  saveRulesStore(store);
  return { ok: true };
}

export function resetDefaultComplianceRules(): ComplianceRuleConfig[] {
  const nowIso = new Date().toISOString();
  const store: ComplianceRuleStore = {
    version: 1,
    rules: createDefaultComplianceRules(nowIso),
  };
  saveRulesStore(store);
  return store.rules;
}

// ===================== LIVE ERP COMPLIANCE EVALUATION ENGINE =====================

function daysSinceYmd(ymd: string | null | undefined, refDateMs: number): number {
  if (!ymd) return 0;
  const m = String(ymd).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  if (!m) return 0;
  const parsed = Date.parse(`${m[1]}T00:00:00Z`);
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.floor((refDateMs - parsed) / 86_400_000));
}

function formatCompactIdr(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `Rp ${(val / 1_000_000_000).toFixed(2)} M`;
  if (abs >= 1_000_000) return `Rp ${(val / 1_000_000).toFixed(1)} jt`;
  return `Rp ${Math.round(val).toLocaleString('id-ID')}`;
}

function isDocOpenStatus(statusCode: number, statusLabel: string): boolean {
  const lower = String(statusLabel || '').toLowerCase();
  if (statusCode === 4 || statusCode === 6 || statusCode === 7 || statusCode === 12) return false;
  if (
    lower.includes('completed') ||
    lower.includes('closed') ||
    lower.includes('void') ||
    lower.includes('cancel') ||
    lower.includes('batal') ||
    lower.includes('selesai')
  ) {
    return false;
  }
  return true;
}

function evaluateSingleRule(
  rule: ComplianceRuleConfig,
  datasets: {
    sales: ErpSalesQueryResult | null;
    purchasing: ErpPurchasingQueryResult | null;
    stock: ErpStockQueryResult | null;
  },
  todayUtcMs: number,
): ComplianceRuleEvaluation {
  const violations: ComplianceViolationItem[] = [];
  let checkedCount = 0;

  if (rule.metricKind === 'do_to_si_sla' && datasets.sales) {
    const dos = datasets.sales.deliveryOrders || [];
    checkedCount = dos.length;
    for (const d of dos) {
      if (!isDocOpenStatus(d.statusCode, d.statusLabel)) continue;
      const age = daysSinceYmd(d.shipDate || d.date, todayUtcMs);
      if (age > rule.thresholdValue) {
        violations.push({
          id: `${rule.id}-do-${d.id || d.docNo}`,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: rule.severity,
          docType: 'do',
          docId: d.id,
          docNo: d.docNo,
          docDate: d.date,
          entityName: d.customerName || 'Customer',
          warehouse: d.warehouse,
          amountIdr: Number(d.total || 0),
          observedValue: age,
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'hari',
          excessLabel: `${age} hari (+${age - rule.thresholdValue} hr lewat SLA)`,
          statusLabel: d.statusLabel || 'Belum SI',
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  } else if (rule.metricKind === 'ar_overdue_days' && datasets.sales) {
    const allInvoices = datasets.sales.invoices || [];
    const unpaid = datasets.sales.overdueInvoices?.length
      ? datasets.sales.overdueInvoices
      : datasets.sales.unpaidInvoices || [];
    checkedCount = Math.max(allInvoices.length, unpaid.length);
    for (const inv of unpaid) {
      const overdueDays = inv.dueDate ? daysSinceYmd(inv.dueDate, todayUtcMs) : 0;
      const balance = Number(inv.balance || 0);
      if (balance > 0 && overdueDays > rule.thresholdValue) {
        violations.push({
          id: `${rule.id}-si-${inv.id || inv.docNo}`,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: rule.severity,
          docType: 'si',
          docId: inv.id,
          docNo: inv.docNo,
          docDate: inv.date,
          dueDate: inv.dueDate,
          entityName: inv.customerName || 'Customer',
          amountIdr: balance,
          observedValue: overdueDays,
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'hari',
          excessLabel: `Telat ${overdueDays} hr (+${overdueDays - rule.thresholdValue} hr di atas batas)`,
          statusLabel: inv.statusLabel || 'Overdue',
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  } else if (rule.metricKind === 'ar_customer_exposure' && datasets.sales) {
    const unpaid = datasets.sales.overdueInvoices?.length
      ? datasets.sales.overdueInvoices
      : (datasets.sales.unpaidInvoices || []).filter((i) => i.isOverdue);
    const byCust = new Map<
      string,
      { total: number; count: number; oldestDate: string; sampleId: number; sampleDocNo: string }
    >();
    for (const inv of unpaid) {
      const bal = Number(inv.balance || 0);
      if (bal <= 0) continue;
      const key = inv.customerName || 'Customer';
      const cur = byCust.get(key) || {
        total: 0,
        count: 0,
        oldestDate: inv.date,
        sampleId: inv.id,
        sampleDocNo: inv.docNo,
      };
      cur.total += bal;
      cur.count += 1;
      if (inv.date && (!cur.oldestDate || inv.date < cur.oldestDate)) {
        cur.oldestDate = inv.date;
        cur.sampleId = inv.id;
        cur.sampleDocNo = inv.docNo;
      }
      byCust.set(key, cur);
    }
    checkedCount = Math.max(byCust.size, (datasets.sales.topCustomers || []).length);
    for (const [custName, agg] of byCust.entries()) {
      if (agg.total > rule.thresholdValue) {
        const excess = agg.total - rule.thresholdValue;
        violations.push({
          id: `${rule.id}-cust-${custName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20)}`,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: rule.severity,
          docType: 'si',
          docId: agg.sampleId,
          docNo: `${agg.count} Faktur (${agg.sampleDocNo})`,
          docDate: agg.oldestDate,
          entityName: custName,
          amountIdr: agg.total,
          observedValue: Math.round(agg.total),
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'Rp',
          excessLabel: `+${formatCompactIdr(excess)} di atas plafon`,
          statusLabel: `${agg.count} faktur overdue`,
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  } else if (rule.metricKind === 'pr_to_po_sla' && datasets.purchasing) {
    const prs = datasets.purchasing.purchaseRequests || [];
    checkedCount = prs.length;
    for (const pr of prs) {
      if (!isDocOpenStatus(pr.statusCode, pr.statusLabel)) continue;
      const age = daysSinceYmd(pr.date, todayUtcMs);
      if (age > rule.thresholdValue) {
        violations.push({
          id: `${rule.id}-pr-${pr.id || pr.docNo}`,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: rule.severity,
          docType: 'pr',
          docId: pr.id,
          docNo: pr.docNo,
          docDate: pr.date,
          dueDate: pr.neededDate,
          entityName: pr.description || pr.warehouse || 'Permintaan Pembelian',
          warehouse: pr.warehouse,
          amountIdr: Number(pr.totalIdr || 0),
          observedValue: age,
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'hari',
          excessLabel: `${age} hari (+${age - rule.thresholdValue} hr lewat SLA)`,
          statusLabel: pr.statusLabel || 'Belum PO',
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  } else if (rule.metricKind === 'po_to_grn_sla' && datasets.purchasing) {
    const pos = datasets.purchasing.purchaseOrders || [];
    checkedCount = pos.length;
    for (const po of pos) {
      if (po.isClosed || !isDocOpenStatus(po.statusCode, po.statusLabel)) continue;
      if (po.statusGrn === 2) continue;
      const age = daysSinceYmd(po.date, todayUtcMs);
      if (age > rule.thresholdValue) {
        violations.push({
          id: `${rule.id}-po-${po.id || po.docNo}`,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: rule.severity,
          docType: 'po',
          docId: po.id,
          docNo: po.docNo,
          docDate: po.date,
          dueDate: po.expectedDate,
          entityName: po.supplierName || 'Supplier',
          warehouse: po.warehouse,
          amountIdr: Number(po.totalIdr || 0),
          observedValue: age,
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'hari',
          excessLabel: `${age} hari (+${age - rule.thresholdValue} hr lewat SLA)`,
          statusLabel: po.statusLabel || 'Belum GRN',
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  } else if (rule.metricKind === 'grn_to_ri_sla' && datasets.purchasing) {
    const grns = datasets.purchasing.goodsReceipts || [];
    checkedCount = grns.length;
    for (const g of grns) {
      const alreadyRi = g.statusRi === 2 || String(g.statusLabel || '').toLowerCase().includes('completed');
      if (alreadyRi || !isDocOpenStatus(g.statusCode, g.statusLabel)) continue;
      const age = daysSinceYmd(g.date, todayUtcMs);
      if (age > rule.thresholdValue) {
        violations.push({
          id: `${rule.id}-grn-${g.id || g.docNo}`,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: rule.severity,
          docType: 'grn',
          docId: g.id,
          docNo: g.docNo,
          docDate: g.date,
          entityName: g.supplierName || 'Supplier',
          warehouse: g.warehouse,
          amountIdr: Number(g.totalIdr || 0),
          observedValue: age,
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'hari',
          excessLabel: `${age} hari (+${age - rule.thresholdValue} hr lewat SLA)`,
          statusLabel: g.statusLabel || 'Belum RI',
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  } else if (rule.metricKind === 'ap_overdue_days' && datasets.purchasing) {
    const allRi = datasets.purchasing.invoices || [];
    const unpaid = datasets.purchasing.unpaidInvoices || [];
    checkedCount = Math.max(allRi.length, unpaid.length);
    for (const inv of unpaid) {
      if (inv.isPaid || Number(inv.balanceIdr || 0) <= 0) continue;
      const overdueDays = inv.dueDate ? daysSinceYmd(inv.dueDate, todayUtcMs) : 0;
      if (inv.isOverdue && overdueDays > rule.thresholdValue) {
        violations.push({
          id: `${rule.id}-ri-${inv.id || inv.docNo}`,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: rule.severity,
          docType: 'ri',
          docId: inv.id,
          docNo: inv.docNo,
          docDate: inv.date,
          dueDate: inv.dueDate,
          entityName: inv.supplierName || 'Supplier',
          amountIdr: Number(inv.balanceIdr || 0),
          observedValue: overdueDays,
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'hari',
          excessLabel: `Telat ${overdueDays} hr (+${overdueDays - rule.thresholdValue} hr di atas batas)`,
          statusLabel: inv.statusLabel || 'AP Overdue',
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  } else if (rule.metricKind === 'high_value_po_unclosed' && datasets.purchasing) {
    const pos = datasets.purchasing.purchaseOrders || [];
    checkedCount = pos.length;
    for (const po of pos) {
      if (po.isClosed || !isDocOpenStatus(po.statusCode, po.statusLabel)) continue;
      const total = Number(po.totalIdr || 0);
      if (total >= rule.thresholdValue) {
        violations.push({
          id: `${rule.id}-hvpo-${po.id || po.docNo}`,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: rule.severity,
          docType: 'po',
          docId: po.id,
          docNo: po.docNo,
          docDate: po.date,
          dueDate: po.expectedDate,
          entityName: po.supplierName || 'Supplier',
          warehouse: po.warehouse,
          amountIdr: total,
          observedValue: Math.round(total),
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'Rp',
          excessLabel: `Nilai ${formatCompactIdr(total)} (≥ batas ${formatCompactIdr(rule.thresholdValue)})`,
          statusLabel: po.statusLabel || 'Terbuka',
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  } else if (rule.metricKind === 'stock_zero_active' && datasets.stock) {
    // Strictly evaluate active physical inventory only (excluding virtual Gudang Intransit)
    const physicalItems = (datasets.stock.items || []).filter(
      (it) => !isIntransitWarehouseName(it.warehouse),
    );
    checkedCount = Math.max(physicalItems.length, Number(datasets.stock.totalActiveRows || 0));
    for (const item of physicalItems) {
      const qty = Number(item.qty || 0);
      if (qty <= rule.thresholdValue) {
        violations.push({
          id: `${rule.id}-stk-${item.code}-${item.warehouse}`.replace(/[^a-zA-Z0-9_-]/g, ''),
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleTitle: rule.title,
          domain: rule.domain,
          severity: qty <= 0 ? 'critical' : rule.severity,
          docType: 'stock',
          docId: 0,
          docNo: item.code || '-',
          docDate: (datasets.stock.fetchedAt || new Date().toISOString()).slice(0, 10),
          entityName: item.name || item.code,
          warehouse: item.warehouse,
          amountIdr: 0,
          observedValue: qty,
          thresholdValue: rule.thresholdValue,
          thresholdUnit: 'unit',
          excessLabel:
            qty <= 0
              ? `Stok habis (0 ${item.unit || 'unit'})`
              : `Sisa ${qty} ${item.unit || 'unit'} (min. ${rule.thresholdValue})`,
          statusLabel: qty <= 0 ? 'Stok Habis' : 'Di Bawah Minimum',
          sopId: rule.sopId,
          sopDocNumber: rule.sopDocNumber,
          sopTitle: rule.sopTitle,
          sopClause: rule.sopClause,
          ownerDivision: rule.ownerDivision,
        });
      }
    }
  }

  // Sort violations: highest severity & exposure/observedValue first
  violations.sort((a, b) => {
    const sevRank = (s: ComplianceSeverity) => (s === 'critical' ? 0 : s === 'warning' ? 1 : 2);
    const sd = sevRank(a.severity) - sevRank(b.severity);
    if (sd !== 0) return sd;
    if (b.amountIdr !== a.amountIdr) return b.amountIdr - a.amountIdr;
    return b.observedValue - a.observedValue;
  });

  const violationCount = violations.length;
  const effectiveChecked = Math.max(checkedCount, violationCount);
  const compliantCount = Math.max(0, effectiveChecked - violationCount);
  const complianceRatePct =
    effectiveChecked === 0
      ? 100
      : Math.max(0, Math.min(100, Math.round((compliantCount / effectiveChecked) * 1000) / 10));
  const totalExposureIdr = violations.reduce((sum, v) => sum + Number(v.amountIdr || 0), 0);

  let status: ComplianceRuleEvaluation['status'] = 'compliant';
  if (effectiveChecked === 0) {
    status = 'no_data';
  } else if (violationCount > 0) {
    status =
      rule.severity === 'critical' || violations.some((v) => v.severity === 'critical')
        ? 'critical'
        : 'warning';
  }

  return {
    rule,
    checkedCount: effectiveChecked,
    compliantCount,
    violationCount,
    complianceRatePct,
    totalExposureIdr,
    status,
    violations: violations.slice(0, 60),
  };
}

export async function evaluateComplianceGuard(opts: {
  allowedDomains: { sales: boolean; purchasing: boolean; inventory: boolean };
  canManageRules: boolean;
  bypassCache?: boolean;
}): Promise<ComplianceGuardReport> {
  const rules = listComplianceRules();
  const useAccurate = isAccurateProviderActive() && !isEmbeddedDemoModeActive();
  const erpMode = isEmbeddedDemoModeActive()
    ? 'demo'
    : useAccurate
      ? 'accurate'
      : 'live';

  const now = new Date();
  const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const [salesRes, purchRes, stockRes] = await Promise.allSettled([
    opts.allowedDomains.sales
      ? useAccurate
        ? queryAccurateSalesData({
            dateFrom: ACTIVE_CUTOFF_DATE,
            dateTo: todayStr,
            limit: 120,
            bypassCache: opts.bypassCache,
          })
        : queryErpSalesData({
            dateFrom: ACTIVE_CUTOFF_DATE,
            dateTo: todayStr,
            limit: 120,
            bypassCache: opts.bypassCache,
          })
      : Promise.resolve(null),
    opts.allowedDomains.purchasing
      ? useAccurate
        ? queryAccuratePurchasingData({
            dateFrom: ACTIVE_CUTOFF_DATE,
            dateTo: todayStr,
            limit: 120,
            bypassCache: opts.bypassCache,
          })
        : queryErpPurchasingData({
            dateFrom: ACTIVE_CUTOFF_DATE,
            dateTo: todayStr,
            limit: 120,
            bypassCache: opts.bypassCache,
          })
      : Promise.resolve(null),
    opts.allowedDomains.inventory
      ? useAccurate
        ? queryAccurateWarehouseStock({
            limit: 200,
            bypassCache: opts.bypassCache,
          })
        : queryErpWarehouseStock({
            limit: 200,
            qtySort: 'asc',
            bypassCache: opts.bypassCache,
          })
      : Promise.resolve(null),
  ]);

  const sales = salesRes.status === 'fulfilled' ? salesRes.value : null;
  const purchasing = purchRes.status === 'fulfilled' ? purchRes.value : null;
  const stock = stockRes.status === 'fulfilled' ? stockRes.value : null;
  const erpConnected = Boolean(sales || purchasing || stock);

  const permittedRules = rules.filter((r) => opts.allowedDomains[r.domain]);
  const ruleEvaluations: ComplianceRuleEvaluation[] = permittedRules.map((rule) => {
    if (!rule.enabled) {
      return {
        rule,
        checkedCount: 0,
        compliantCount: 0,
        violationCount: 0,
        complianceRatePct: 100,
        totalExposureIdr: 0,
        status: 'no_data',
        violations: [],
      };
    }
    return evaluateSingleRule(rule, { sales, purchasing, stock }, todayUtcMs);
  });

  const activeEvals = ruleEvaluations.filter((e) => e.rule.enabled);
  const allViolations = activeEvals.flatMap((e) => e.violations);
  allViolations.sort((a, b) => {
    const sevRank = (s: ComplianceSeverity) => (s === 'critical' ? 0 : s === 'warning' ? 1 : 2);
    const sd = sevRank(a.severity) - sevRank(b.severity);
    if (sd !== 0) return sd;
    if (b.amountIdr !== a.amountIdr) return b.amountIdr - a.amountIdr;
    return b.observedValue - a.observedValue;
  });

  const totalChecked = activeEvals.reduce((s, e) => s + e.checkedCount, 0);
  const totalCompliant = activeEvals.reduce((s, e) => s + e.compliantCount, 0);
  const totalViolations = activeEvals.reduce((s, e) => s + e.violationCount, 0);
  const criticalViolations = allViolations.filter((v) => v.severity === 'critical').length;
  const warningViolations = allViolations.filter((v) => v.severity === 'warning').length;
  const totalExposureIdr = activeEvals.reduce((s, e) => s + e.totalExposureIdr, 0);

  // Average rule compliance rate across active rules that have checked items so no single giant table drowns out others
  const scoredEvals = activeEvals.filter((e) => e.checkedCount > 0);
  const overallScorePct =
    scoredEvals.length === 0
      ? 100
      : Math.round(
          (scoredEvals.reduce((s, e) => s + e.complianceRatePct, 0) / scoredEvals.length) * 10,
        ) / 10;

  const domainMeta: { domain: ComplianceDomain; label: string }[] = [
    { domain: 'sales', label: 'Penjualan & Piutang' },
    { domain: 'purchasing', label: 'Pembelian & Hutang' },
    { domain: 'inventory', label: 'Persediaan Gudang' },
  ];

  const byDomain: ComplianceDomainSummary[] = domainMeta.map(({ domain, label }) => {
    const permitted = opts.allowedDomains[domain];
    const dEvals = activeEvals.filter((e) => e.rule.domain === domain);
    const dChecked = dEvals.reduce((s, e) => s + e.checkedCount, 0);
    const dCompliant = dEvals.reduce((s, e) => s + e.compliantCount, 0);
    const dViolations = dEvals.reduce((s, e) => s + e.violationCount, 0);
    const dCritical = dEvals
      .flatMap((e) => e.violations)
      .filter((v) => v.severity === 'critical').length;
    const dExposure = dEvals.reduce((s, e) => s + e.totalExposureIdr, 0);
    const dScored = dEvals.filter((e) => e.checkedCount > 0);
    const dScorePct =
      dScored.length === 0
        ? 100
        : Math.round(
            (dScored.reduce((s, e) => s + e.complianceRatePct, 0) / dScored.length) * 10,
          ) / 10;
    return {
      domain,
      label,
      permitted,
      activeRules: dEvals.length,
      checkedCount: dChecked,
      compliantCount: dCompliant,
      violationCount: dViolations,
      criticalCount: dCritical,
      complianceRatePct: dScorePct,
      exposureIdr: dExposure,
    };
  });

  return {
    overallScorePct,
    totalChecked,
    totalCompliant,
    totalViolations,
    criticalViolations,
    warningViolations,
    totalExposureIdr,
    activeRuleCount: activeEvals.length,
    byDomain,
    ruleEvaluations,
    topViolations: allViolations.slice(0, 150),
    erpConnected,
    erpMode,
    cutoffDate: ACTIVE_CUTOFF_DATE,
    evaluatedAt: new Date().toISOString(),
    canManageRules: opts.canManageRules,
  };
}

// ===================== AI SOP-TO-COMPLIANCE RULE EXTRACTOR =====================

function getComplianceAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']+|["']+$/g, '');
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi pada server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function extractComplianceRulesFromSop(params: {
  sopDocNumber: string;
  sopTitle: string;
  divisionName: string;
  purpose: string;
  scope: string;
  sections: { title: string; content: string }[];
}): Promise<ExtractedComplianceRuleDraft[]> {
  const ai = getComplianceAiClient();

  const metricsGuide = Object.values(COMPLIANCE_METRIC_META)
    .map(
      (m) =>
        `- "${m.kind}" (domain: ${m.domain}, satuan: ${m.defaultUnit}, default: ${m.defaultThreshold}): ${m.label} — ${m.description}`,
    )
    .join('\n');

  const sopBody = [
    `Nomor SOP: ${params.sopDocNumber}`,
    `Judul SOP: ${params.sopTitle}`,
    `Divisi: ${params.divisionName || 'Umum'}`,
    params.purpose ? `Tujuan: ${params.purpose}` : '',
    params.scope ? `Ruang Lingkup: ${params.scope}` : '',
    ...params.sections.map((s, i) => `Bagian ${i + 1} (${s.title}):\n${s.content}`),
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 14000);

  const prompt = `Analisa dokumen SOP berikut dan ekstrak 1 sampai 4 aturan kepatuhan (Compliance Guard Rules) yang BISA diaudit otomatis terhadap data live ERP.

DAFTAR METRIK ERP YANG TERSEDIA (pilih metricKind PERSIS dari daftar ini):
${metricsGuide}

DOKUMEN SOP:
${sopBody}

INSTRUKSI:
- Hanya pilih metrik yang benar-benar relevan dengan isi dokumen SOP di atas.
- Jika SOP menyebut angka hari/nominal/unit spesifik, gunakan angka tersebut sebagai thresholdValue. Jika SOP menyebut kewajiban kontrol tanpa angka spesifik, berikan batas praktik terbaik yang wajar sesuai konteks SOP.
- Tulis "sopClause" dengan mengutip bagian/pasal spesifik dari SOP di atas.
- Gunakan Bahasa Indonesia profesional dan ringkas.`;

  const modelsToTry: { model: string; level: ThinkingLevel }[] = [
    { model: 'gemini-3.1-flash-lite', level: ThinkingLevel.MINIMAL },
    { model: 'gemini-4-hydrogen', level: ThinkingLevel.LOW },
  ];

  let lastErr: unknown = null;
  for (const attempt of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: attempt.level },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              rules: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    metricKind: { type: Type.STRING },
                    thresholdValue: { type: Type.NUMBER },
                    severity: { type: Type.STRING },
                    sopClause: { type: Type.STRING },
                    ownerDivision: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                  },
                  required: [
                    'title',
                    'description',
                    'metricKind',
                    'thresholdValue',
                    'severity',
                    'sopClause',
                    'ownerDivision',
                    'rationale',
                  ],
                },
              },
            },
            required: ['rules'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{"rules":[]}') as {
        rules?: Partial<ExtractedComplianceRuleDraft>[];
      };
      const results: ExtractedComplianceRuleDraft[] = [];
      for (const item of parsed.rules || []) {
        const mk = String(item.metricKind || '') as ComplianceMetricKind;
        if (!VALID_METRICS.has(mk)) continue;
        const meta = COMPLIANCE_METRIC_META[mk];
        const rawThresh = Number(item.thresholdValue);
        const clampedThresh = Number.isFinite(rawThresh)
          ? Math.max(meta.minThreshold, Math.min(meta.maxThreshold, Math.round(rawThresh)))
          : meta.defaultThreshold;
        const sev: ComplianceSeverity =
          item.severity === 'critical' || item.severity === 'warning' || item.severity === 'info'
            ? item.severity
            : 'warning';
        results.push({
          title: sanitizeString(item.title || meta.label, 140),
          description: sanitizeString(item.description || meta.description, 320),
          domain: meta.domain,
          metricKind: mk,
          thresholdValue: clampedThresh,
          thresholdUnit: meta.defaultUnit,
          severity: sev,
          sopClause: sanitizeString(item.sopClause || params.sopTitle, 220),
          ownerDivision: sanitizeString(item.ownerDivision || params.divisionName || 'Operasional', 80),
          rationale: sanitizeString(item.rationale || '', 260),
        });
      }
      return results;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Gagal mengekstrak aturan kepatuhan dari SOP.');
}
