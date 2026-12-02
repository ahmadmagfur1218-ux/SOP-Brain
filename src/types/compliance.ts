export type ComplianceDomain = 'sales' | 'purchasing' | 'inventory';

export type ComplianceSeverity = 'critical' | 'warning' | 'info';

export type ComplianceThresholdUnit = 'hari' | 'Rp' | 'unit';

export type ComplianceMetricKind =
  | 'do_to_si_sla'
  | 'ar_overdue_days'
  | 'ar_customer_exposure'
  | 'pr_to_po_sla'
  | 'po_to_grn_sla'
  | 'grn_to_ri_sla'
  | 'ap_overdue_days'
  | 'high_value_po_unclosed'
  | 'stock_zero_active';

export type ComplianceDocType =
  | 'si'
  | 'so'
  | 'do'
  | 'sr'
  | 'po'
  | 'grn'
  | 'ri'
  | 'pr'
  | 'stock'
  | 'customer';

export interface ComplianceMetricMeta {
  kind: ComplianceMetricKind;
  domain: ComplianceDomain;
  label: string;
  description: string;
  defaultUnit: ComplianceThresholdUnit;
  defaultThreshold: number;
  minThreshold: number;
  maxThreshold: number;
}

export const COMPLIANCE_METRIC_META: Record<ComplianceMetricKind, ComplianceMetricMeta> = {
  do_to_si_sla: {
    kind: 'do_to_si_sla',
    domain: 'sales',
    label: 'SLA DO ke Faktur Penjualan (SI)',
    description: 'Mendeteksi Delivery Order (DO) yang belum dibuatkan Faktur Penjualan melebihi batas hari SOP.',
    defaultUnit: 'hari',
    defaultThreshold: 3,
    minThreshold: 0,
    maxThreshold: 365,
  },
  ar_overdue_days: {
    kind: 'ar_overdue_days',
    domain: 'sales',
    label: 'Batas Keterlambatan Piutang (AR Overdue)',
    description: 'Mendeteksi Faktur Penjualan yang lewat jatuh tempo melebihi batas toleransi hari SOP.',
    defaultUnit: 'hari',
    defaultThreshold: 14,
    minThreshold: 1,
    maxThreshold: 365,
  },
  ar_customer_exposure: {
    kind: 'ar_customer_exposure',
    domain: 'sales',
    label: 'Batas Eksposur Piutang Overdue per Customer',
    description: 'Mendeteksi customer dengan akumulasi piutang jatuh tempo melampaui batas nominal kredit SOP.',
    defaultUnit: 'Rp',
    defaultThreshold: 100_000_000,
    minThreshold: 1_000_000,
    maxThreshold: 100_000_000_000,
  },
  pr_to_po_sla: {
    kind: 'pr_to_po_sla',
    domain: 'purchasing',
    label: 'SLA PR Disetujui ke Purchase Order (PO)',
    description: 'Mendeteksi Purchase Request (PR) aktif yang belum diproses menjadi PO melebihi batas hari SOP.',
    defaultUnit: 'hari',
    defaultThreshold: 5,
    minThreshold: 0,
    maxThreshold: 365,
  },
  po_to_grn_sla: {
    kind: 'po_to_grn_sla',
    domain: 'purchasing',
    label: 'SLA PO ke Penerimaan Barang (GRN)',
    description: 'Mendeteksi PO disetujui yang belum diterima barangnya (GRN) melebihi batas hari SOP.',
    defaultUnit: 'hari',
    defaultThreshold: 14,
    minThreshold: 1,
    maxThreshold: 365,
  },
  grn_to_ri_sla: {
    kind: 'grn_to_ri_sla',
    domain: 'purchasing',
    label: 'SLA GRN ke Faktur Pembelian (RI)',
    description: 'Mendeteksi penerimaan barang (GRN) yang belum dibuatkan Faktur Pembelian melebihi batas hari SOP.',
    defaultUnit: 'hari',
    defaultThreshold: 7,
    minThreshold: 0,
    maxThreshold: 365,
  },
  ap_overdue_days: {
    kind: 'ap_overdue_days',
    domain: 'purchasing',
    label: 'Batas Keterlambatan Pembayaran Supplier (AP)',
    description: 'Mendeteksi Faktur Pembelian (RI/PI) belum lunas yang melewati jatuh tempo melebihi batas hari SOP.',
    defaultUnit: 'hari',
    defaultThreshold: 7,
    minThreshold: 1,
    maxThreshold: 365,
  },
  high_value_po_unclosed: {
    kind: 'high_value_po_unclosed',
    domain: 'purchasing',
    label: 'Pengawasan PO Bernilai Tinggi Belum Selesai',
    description: 'Mendeteksi PO bernilai besar (≥ batas nominal SOP) yang masih berstatus terbuka/tertahan.',
    defaultUnit: 'Rp',
    defaultThreshold: 150_000_000,
    minThreshold: 1_000_000,
    maxThreshold: 100_000_000_000,
  },
  stock_zero_active: {
    kind: 'stock_zero_active',
    domain: 'inventory',
    label: 'Stok Fisik Barang Aktif di Bawah Batas Minimum',
    description: 'Mendeteksi SKU barang berstatus aktif (di luar Gudang Intransit) dengan stok fisik ≤ batas minimum SOP.',
    defaultUnit: 'unit',
    defaultThreshold: 5,
    minThreshold: 0,
    maxThreshold: 100_000,
  },
};

export interface ComplianceRuleConfig {
  id: string;
  code: string;
  title: string;
  description: string;
  domain: ComplianceDomain;
  metricKind: ComplianceMetricKind;
  thresholdValue: number;
  thresholdUnit: ComplianceThresholdUnit;
  severity: ComplianceSeverity;
  enabled: boolean;
  sopId?: string;
  sopDocNumber: string;
  sopTitle: string;
  sopClause: string;
  ownerDivision: string;
  source: 'default' | 'custom' | 'ai_extracted';
  createdBy?: string;
  updatedAt: string;
}

export interface ComplianceViolationItem {
  id: string;
  ruleId: string;
  ruleCode: string;
  ruleTitle: string;
  domain: ComplianceDomain;
  severity: ComplianceSeverity;
  docType: ComplianceDocType;
  docId: number;
  docNo: string;
  docDate: string;
  dueDate?: string;
  entityName: string;
  warehouse?: string;
  amountIdr: number;
  observedValue: number;
  thresholdValue: number;
  thresholdUnit: ComplianceThresholdUnit;
  excessLabel: string;
  statusLabel: string;
  sopId?: string;
  sopDocNumber: string;
  sopTitle: string;
  sopClause: string;
  ownerDivision: string;
}

export interface ComplianceRuleEvaluation {
  rule: ComplianceRuleConfig;
  checkedCount: number;
  compliantCount: number;
  violationCount: number;
  complianceRatePct: number;
  totalExposureIdr: number;
  status: 'compliant' | 'warning' | 'critical' | 'no_data';
  violations: ComplianceViolationItem[];
}

export interface ComplianceDomainSummary {
  domain: ComplianceDomain;
  label: string;
  permitted: boolean;
  activeRules: number;
  checkedCount: number;
  compliantCount: number;
  violationCount: number;
  criticalCount: number;
  complianceRatePct: number;
  exposureIdr: number;
}

export interface ComplianceGuardReport {
  overallScorePct: number;
  totalChecked: number;
  totalCompliant: number;
  totalViolations: number;
  criticalViolations: number;
  warningViolations: number;
  totalExposureIdr: number;
  activeRuleCount: number;
  byDomain: ComplianceDomainSummary[];
  ruleEvaluations: ComplianceRuleEvaluation[];
  topViolations: ComplianceViolationItem[];
  erpConnected: boolean;
  erpMode: string;
  cutoffDate: string;
  evaluatedAt: string;
  canManageRules: boolean;
}

export interface ExtractedComplianceRuleDraft {
  title: string;
  description: string;
  domain: ComplianceDomain;
  metricKind: ComplianceMetricKind;
  thresholdValue: number;
  thresholdUnit: ComplianceThresholdUnit;
  severity: ComplianceSeverity;
  sopClause: string;
  ownerDivision: string;
  rationale: string;
}
