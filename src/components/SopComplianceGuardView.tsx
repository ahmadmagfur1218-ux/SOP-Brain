import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  MessageSquareText,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { fetchApiJson } from '../lib/apiClient';
import { getFreshIdToken } from '../lib/firebase';
import { useI18n } from '../lib/i18n';
import {
  COMPLIANCE_METRIC_META,
  type ComplianceDomain,
  type ComplianceGuardReport,
  type ComplianceMetricKind,
  type ComplianceRuleConfig,
  type ComplianceSeverity,
  type ComplianceViolationItem,
  type ExtractedComplianceRuleDraft,
} from '../types/compliance';
import type { SopDocument } from '../types/sop';
import type { ErpDocDetailType, ErpInspectTarget } from './ErpDocDetailModal';
import { TablePaginationBar, useTablePagination } from './TablePaginationBar';

interface SopComplianceGuardViewProps {
  idToken: string;
  sops: SopDocument[];
  onOpenSop: (sop: SopDocument) => void;
  onInspectErp: (target: ErpInspectTarget) => void;
  onAskAiQuestion: (question: string) => void;
  onViolationCountChange?: (count: number) => void;
}

const INSPECTABLE_DOC_TYPES = new Set<string>(['si', 'so', 'do', 'sr', 'po', 'grn', 'ri', 'pr']);

function formatIdr(val: number): string {
  if (!val || !Number.isFinite(val)) return '—';
  return `Rp ${Math.round(val).toLocaleString('id-ID')}`;
}

function formatCompactIdr(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `Rp ${(val / 1_000_000_000).toFixed(2)} M`;
  if (abs >= 1_000_000) return `Rp ${(val / 1_000_000).toFixed(1)} jt`;
  if (abs > 0) return `Rp ${Math.round(val).toLocaleString('id-ID')}`;
  return 'Rp 0';
}

function formatThresholdLabel(value: number, unit: ComplianceRuleConfig['thresholdUnit']): string {
  if (unit === 'Rp') return formatCompactIdr(value);
  return `${value.toLocaleString('id-ID')} ${unit}`;
}

function exportViolationsCsv(rows: ComplianceViolationItem[]): void {
  const headers = [
    'Kode Aturan',
    'Aturan SOP',
    'Domain',
    'Tingkat',
    'No Dokumen ERP',
    'Tanggal',
    'Jatuh Tempo',
    'Entitas / Item',
    'Gudang',
    'Nominal (IDR)',
    'Deviasi',
    'Status ERP',
    'No SOP',
    'Pasal SOP',
    'Divisi PIC',
  ];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.map(esc).join(','),
    ...rows.map((r) =>
      [
        r.ruleCode,
        r.ruleTitle,
        r.domain,
        r.severity,
        r.docNo,
        r.docDate,
        r.dueDate || '',
        r.entityName,
        r.warehouse || '',
        Math.round(r.amountIdr || 0),
        r.excessLabel,
        r.statusLabel,
        r.sopDocNumber,
        r.sopClause,
        r.ownerDivision,
      ]
        .map(esc)
        .join(','),
    ),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sop-compliance-audit-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface RuleFormState {
  id?: string;
  title: string;
  description: string;
  metricKind: ComplianceMetricKind;
  thresholdValue: string;
  severity: ComplianceSeverity;
  enabled: boolean;
  sopId: string;
  sopDocNumber: string;
  sopTitle: string;
  sopClause: string;
  ownerDivision: string;
}

function createInitialRuleForm(metricKind: ComplianceMetricKind = 'do_to_si_sla'): RuleFormState {
  const meta = COMPLIANCE_METRIC_META[metricKind];
  return {
    title: '',
    description: meta.description,
    metricKind,
    thresholdValue: String(meta.defaultThreshold),
    severity: 'warning',
    enabled: true,
    sopId: '',
    sopDocNumber: '',
    sopTitle: '',
    sopClause: '',
    ownerDivision: '',
  };
}

export const SopComplianceGuardView: React.FC<SopComplianceGuardViewProps> = ({
  idToken,
  sops,
  onOpenSop,
  onInspectErp,
  onAskAiQuestion,
  onViolationCountChange,
}) => {
  const { tr } = useI18n();
  const [report, setReport] = useState<ComplianceGuardReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Main workspace tabs & filters
  const [activeTab, setActiveTab] = useState<'violations' | 'rules'>('violations');
  const [domainFilter, setDomainFilter] = useState<'all' | ComplianceDomain>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | ComplianceSeverity>('all');
  const [ruleFilterId, setRuleFilterId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Rule management modals
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleForm, setRuleForm] = useState<RuleFormState>(() => createInitialRuleForm());
  const [savingRule, setSavingRule] = useState(false);
  const [ruleFormError, setRuleFormError] = useState<string | null>(null);
  const [togglingRuleId, setTogglingRuleId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  // AI SOP Rule Extraction modal
  const [extractModalOpen, setExtractModalOpen] = useState(false);
  const [selectedSopIdForAi, setSelectedSopIdForAi] = useState<string>('');
  const [extractingAi, setExtractingAi] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractedDrafts, setExtractedDrafts] = useState<
    (ExtractedComplianceRuleDraft & { selected: boolean })[]
  >([]);
  const [importingDrafts, setImportingDrafts] = useState(false);

  const approvedSops = useMemo(
    () => sops.filter((s) => s.status === 'Disetujui' || s.status === 'Review'),
    [sops],
  );

  const findLinkedSop = useCallback(
    (sopId?: string, sopDocNumber?: string): SopDocument | undefined => {
      if (sopId) {
        const exact = sops.find((s) => s.id === sopId);
        if (exact) return exact;
      }
      if (sopDocNumber) {
        const norm = sopDocNumber.trim().toLowerCase();
        const byNo = sops.find((s) => s.docNumber.trim().toLowerCase() === norm);
        if (byNo) return byNo;
      }
      return undefined;
    },
    [sops],
  );

  const fetchReport = useCallback(
    async (bypassCache = false) => {
      if (bypassCache) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMsg(null);
      try {
        const freshToken = (await getFreshIdToken()) || idToken;
        const data = await fetchApiJson<ComplianceGuardReport>(
          `/api/compliance/report${bypassCache ? '?refresh=1' : ''}`,
          {
            headers: {
              Authorization: `Bearer ${freshToken}`,
            },
          },
          tr(
            'Gagal memuat laporan SOP Compliance Guard.',
            'Failed to load SOP Compliance Guard report.',
            'SOPコンプライアンスレポートの読み込みに失敗しました。',
          ),
        );
        setReport(data);
        onViolationCountChange?.(data.totalViolations);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : tr('Gagal mengevaluasi kepatuhan SOP.', 'Failed to evaluate SOP compliance.', '評価に失敗しました。'),
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [idToken, onViolationCountChange, tr],
  );

  useEffect(() => {
    void fetchReport(false);
  }, [fetchReport]);

  useEffect(() => {
    if (!noticeMsg) return;
    const t = window.setTimeout(() => setNoticeMsg(null), 4500);
    return () => window.clearTimeout(t);
  }, [noticeMsg]);

  const filteredViolations = useMemo(() => {
    const all = report?.topViolations || [];
    const q = searchQuery.trim().toLowerCase();
    return all.filter((v) => {
      if (domainFilter !== 'all' && v.domain !== domainFilter) return false;
      if (severityFilter !== 'all' && v.severity !== severityFilter) return false;
      if (ruleFilterId !== 'all' && v.ruleId !== ruleFilterId) return false;
      if (q) {
        const hay = `${v.docNo} ${v.entityName} ${v.warehouse || ''} ${v.ruleCode} ${v.ruleTitle} ${v.sopDocNumber} ${v.sopClause}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report, domainFilter, severityFilter, ruleFilterId, searchQuery]);

  const filteredEvaluations = useMemo(() => {
    const evals = report?.ruleEvaluations || [];
    const q = searchQuery.trim().toLowerCase();
    return evals.filter((ev) => {
      if (domainFilter !== 'all' && ev.rule.domain !== domainFilter) return false;
      if (severityFilter !== 'all' && ev.rule.severity !== severityFilter) return false;
      if (q) {
        const hay = `${ev.rule.code} ${ev.rule.title} ${ev.rule.sopDocNumber} ${ev.rule.sopTitle} ${ev.rule.sopClause} ${ev.rule.ownerDivision}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report, domainFilter, severityFilter, searchQuery]);

  const violationsPagination = useTablePagination(filteredViolations, {
    defaultPageSize: 15,
    storageKey: 'sop_compliance_violations',
  });

  const openCreateRuleModal = () => {
    setRuleForm(createInitialRuleForm('do_to_si_sla'));
    setRuleFormError(null);
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (rule: ComplianceRuleConfig) => {
    setRuleForm({
      id: rule.id,
      title: rule.title,
      description: rule.description,
      metricKind: rule.metricKind,
      thresholdValue: String(rule.thresholdValue),
      severity: rule.severity,
      enabled: rule.enabled,
      sopId: rule.sopId || '',
      sopDocNumber: rule.sopDocNumber,
      sopTitle: rule.sopTitle,
      sopClause: rule.sopClause,
      ownerDivision: rule.ownerDivision,
    });
    setRuleFormError(null);
    setRuleModalOpen(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuleFormError(null);
    const numThreshold = Number(ruleForm.thresholdValue);
    if (!Number.isFinite(numThreshold)) {
      setRuleFormError('Nilai batas angka wajib valid.');
      return;
    }
    setSavingRule(true);
    try {
      const freshToken = (await getFreshIdToken()) || idToken;
      const isEdit = Boolean(ruleForm.id);
      const url = isEdit ? `/api/compliance/rules/${encodeURIComponent(ruleForm.id!)}` : '/api/compliance/rules';
      await fetchApiJson(
        url,
        {
          method: isEdit ? 'PATCH' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${freshToken}`,
          },
          body: JSON.stringify({
            title: ruleForm.title.trim(),
            description: ruleForm.description.trim(),
            metricKind: ruleForm.metricKind,
            thresholdValue: numThreshold,
            severity: ruleForm.severity,
            enabled: ruleForm.enabled,
            sopId: ruleForm.sopId || undefined,
            sopDocNumber: ruleForm.sopDocNumber.trim() || 'SOP-CUSTOM',
            sopTitle: ruleForm.sopTitle.trim() || ruleForm.title.trim(),
            sopClause: ruleForm.sopClause.trim() || ruleForm.title.trim(),
            ownerDivision: ruleForm.ownerDivision.trim() || 'Operasional',
          }),
        },
        'Gagal menyimpan aturan compliance.',
      );
      setRuleModalOpen(false);
      setNoticeMsg(
        isEdit
          ? 'Aturan SOP Compliance berhasil diperbarui & sedang diaudit ulang.'
          : 'Aturan SOP Compliance baru ditambahkan & sedang diaudit terhadap data ERP.',
      );
      await fetchReport(true);
    } catch (err) {
      setRuleFormError(err instanceof Error ? err.message : 'Gagal menyimpan aturan.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRuleEnabled = async (rule: ComplianceRuleConfig) => {
    setTogglingRuleId(rule.id);
    try {
      const freshToken = (await getFreshIdToken()) || idToken;
      await fetchApiJson(
        `/api/compliance/rules/${encodeURIComponent(rule.id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${freshToken}`,
          },
          body: JSON.stringify({ enabled: !rule.enabled }),
        },
        'Gagal mengubah status aturan.',
      );
      await fetchReport(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui aturan.');
    } finally {
      setTogglingRuleId(null);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    try {
      const freshToken = (await getFreshIdToken()) || idToken;
      await fetchApiJson(
        `/api/compliance/rules/${encodeURIComponent(ruleId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${freshToken}` },
        },
        'Gagal menghapus aturan.',
      );
      setConfirmDeleteId(null);
      setNoticeMsg('Aturan compliance berhasil dihapus.');
      await fetchReport(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus aturan.');
    }
  };

  const handleResetDefaults = async () => {
    try {
      const freshToken = (await getFreshIdToken()) || idToken;
      await fetchApiJson(
        '/api/compliance/rules/reset',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${freshToken}` },
        },
        'Gagal mereset aturan default.',
      );
      setConfirmResetOpen(false);
      setNoticeMsg('Aturan SOP Compliance dikembalikan ke standar awal.');
      await fetchReport(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset aturan.');
    }
  };

  const handleExtractFromSop = async () => {
    const sop = sops.find((s) => s.id === selectedSopIdForAi);
    if (!sop) {
      setExtractError('Pilih dokumen SOP terlebih dahulu.');
      return;
    }
    setExtractingAi(true);
    setExtractError(null);
    setExtractedDrafts([]);
    try {
      const freshToken = (await getFreshIdToken()) || idToken;
      const res = await fetchApiJson<{ drafts: ExtractedComplianceRuleDraft[] }>(
        '/api/compliance/extract-from-sop',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${freshToken}`,
          },
          body: JSON.stringify({
            sopDocNumber: sop.docNumber,
            sopTitle: sop.title,
            divisionName: sop.divisionName,
            purpose: sop.purpose,
            scope: sop.scope,
            sections: sop.sections.map((sec) => ({ title: sec.title, content: sec.content })),
          }),
        },
        'Gagal menganalisa dokumen SOP.',
      );
      if (!res.drafts || res.drafts.length === 0) {
        setExtractError(
          'Tidak ditemukan aturan kuantitatif ERP (Penjualan/Pembelian/Stok) yang dapat diaudit otomatis pada SOP ini.',
        );
      } else {
        setExtractedDrafts(res.drafts.map((d) => ({ ...d, selected: true })));
      }
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Gagal mengekstrak aturan SOP.');
    } finally {
      setExtractingAi(false);
    }
  };

  const handleImportExtractedDrafts = async () => {
    const sop = sops.find((s) => s.id === selectedSopIdForAi);
    const chosen = extractedDrafts.filter((d) => d.selected);
    if (chosen.length === 0) return;
    setImportingDrafts(true);
    setExtractError(null);
    try {
      const freshToken = (await getFreshIdToken()) || idToken;
      for (const draft of chosen) {
        await fetchApiJson(
          '/api/compliance/rules',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${freshToken}`,
            },
            body: JSON.stringify({
              title: draft.title,
              description: draft.description,
              metricKind: draft.metricKind,
              thresholdValue: draft.thresholdValue,
              severity: draft.severity,
              enabled: true,
              sopId: sop?.id,
              sopDocNumber: sop?.docNumber || 'SOP-AI',
              sopTitle: sop?.title || draft.title,
              sopClause: draft.sopClause,
              ownerDivision: draft.ownerDivision || sop?.divisionName || 'Operasional',
              source: 'ai_extracted',
            }),
          },
          'Gagal menyimpan aturan hasil ekstraksi AI.',
        );
      }
      setExtractModalOpen(false);
      setExtractedDrafts([]);
      setNoticeMsg(`${chosen.length} aturan kepatuhan dari SOP berhasil diaktifkan & diaudit terhadap data live ERP.`);
      await fetchReport(true);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Gagal mengimpor aturan.');
    } finally {
      setImportingDrafts(false);
    }
  };

  const handleAskAiRemediation = (v: ComplianceViolationItem) => {
    const prompt = `Analisis pelanggaran SOP ${v.sopDocNumber} (${v.sopClause}) pada transaksi ERP ${v.docNo} (${v.entityName}, nominal ${formatIdr(v.amountIdr)}, deviasi: ${v.excessLabel}). Berikan langkah korektif konkret sesuai SOP dan draf pesan tindak lanjut singkat untuk PIC divisi ${v.ownerDivision}.`;
    onAskAiQuestion(prompt);
  };

  const scoreToneClass = (pct: number) => {
    if (pct >= 85) return 'text-emerald-700 dark:text-emerald-400';
    if (pct >= 65) return 'text-amber-700 dark:text-amber-400';
    return 'text-rose-700 dark:text-rose-400';
  };

  const barToneClass = (pct: number) => {
    if (pct >= 85) return 'bg-emerald-600 dark:bg-emerald-400';
    if (pct >= 65) return 'bg-amber-500 dark:bg-amber-400';
    return 'bg-rose-600 dark:bg-rose-400';
  };

  const domainLabel = (d: ComplianceDomain) =>
    d === 'sales' ? 'Penjualan' : d === 'purchasing' ? 'Pembelian' : 'Persediaan';

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[var(--border)]">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            <span className="font-medium text-[var(--accent-text)]">Tata Kelola SOP</span>
            <span aria-hidden="true">·</span>
            <span>Audit Kepatuhan Real-Time terhadap ERP</span>
            {report && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Cut-off {report.cutoffDate}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Sumber: {report.erpMode === 'demo' ? 'ERP Demo Lokal' : report.erpMode === 'accurate' ? 'Accurate Online' : 'ERP Live'}
                </span>
              </>
            )}
          </div>
          <h1 className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--text)] [text-wrap:balance]">
            SOP-to-ERP Live Compliance Guard
          </h1>
          <p className="text-sm text-[var(--text-muted)] max-w-2xl">
            Membandingkan pasal aturan SOP perusahaan secara otomatis terhadap transaksi aktual di ERP untuk mendeteksi pelanggaran SLA, eksposur kredit, dan penyimpangan stok sebelum audit.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {report?.canManageRules && (
            <>
              <button
                type="button"
                onClick={() => {
                  setSelectedSopIdForAi(approvedSops[0]?.id || sops[0]?.id || '');
                  setExtractedDrafts([]);
                  setExtractError(null);
                  setExtractModalOpen(true);
                }}
                className="inline-flex items-center gap-2 h-10 px-4 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ekstrak Aturan dari SOP</span>
              </button>
              <button
                type="button"
                onClick={openCreateRuleModal}
                className="inline-flex items-center gap-1.5 h-10 px-3.5 text-xs font-semibold rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] hover:border-[var(--accent)] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Aturan</span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={filteredViolations.length === 0}
            onClick={() => exportViolationsCsv(filteredViolations)}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 text-xs font-medium rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] hover:border-[var(--text-muted)] disabled:opacity-45 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Ekspor CSV</span>
          </button>
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void fetchReport(true)}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 text-xs font-medium rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] hover:border-[var(--text-muted)] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Audit Ulang</span>
          </button>
        </div>
      </div>

      {/* Inline Feedback Banners */}
      {noticeMsg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{noticeMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Tutup notifikasi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-300 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => void fetchReport(true)}
            className="font-semibold underline cursor-pointer shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {loading && !report ? (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-text)]" />
          <p className="text-sm font-medium text-[var(--text)]">
            Mengaudit transaksi live ERP terhadap aturan SOP...
          </p>
        </div>
      ) : report ? (
        <>
          {/* Executive KPI Strip (Single Clean 4-Column Hairline Grid) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-[var(--surface)] border border-[var(--border)] rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] overflow-hidden">
            {/* Focal Anchor: Overall Compliance Score */}
            <div className="p-5 space-y-2.5">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Skor Kepatuhan SOP Global
              </p>
              <div className="flex items-baseline justify-between gap-2">
                <p className={`font-mono tabular-nums text-3xl font-bold tracking-tight ${scoreToneClass(report.overallScorePct)}`}>
                  {report.overallScorePct.toFixed(1)}%
                </p>
                <span className="font-mono tabular-nums text-xs text-[var(--text-muted)]">
                  {report.totalCompliant.toLocaleString('id-ID')}/{report.totalChecked.toLocaleString('id-ID')} patuh
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--surface-2)] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${barToneClass(report.overallScorePct)}`}
                  style={{ width: `${Math.max(4, Math.min(100, report.overallScorePct))}%` }}
                />
              </div>
            </div>

            {/* Total Active Violations */}
            <div className="p-5 space-y-2">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Temuan Pelanggaran Aktif
              </p>
              <p className="font-mono tabular-nums text-3xl font-bold tracking-tight text-[var(--text)]">
                {report.totalViolations.toLocaleString('id-ID')}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                <span className="font-semibold text-rose-600 dark:text-rose-400 font-mono tabular-nums">
                  {report.criticalViolations} kritis
                </span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-semibold text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                  {report.warningViolations} peringatan
                </span>
              </p>
            </div>

            {/* Financial Exposure */}
            <div className="p-5 space-y-2">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Nilai Eksposur Terdampak
              </p>
              <p className="font-mono tabular-nums text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--text)]">
                {formatCompactIdr(report.totalExposureIdr)}
              </p>
              <p className="text-xs text-[var(--text-muted)] font-mono tabular-nums truncate" title={formatIdr(report.totalExposureIdr)}>
                {formatIdr(report.totalExposureIdr)}
              </p>
            </div>

            {/* Active Mapped SOP Rules */}
            <div className="p-5 space-y-2">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Aturan SOP Terhubung ERP
              </p>
              <p className="font-mono tabular-nums text-3xl font-bold tracking-tight text-[var(--text)]">
                {report.activeRuleCount}
                <span className="text-sm font-normal text-[var(--text-muted)] ml-1.5">
                  / {report.ruleEvaluations.length} aturan
                </span>
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                Audit terakhir{' '}
                <span className="font-mono tabular-nums">
                  {new Date(report.evaluatedAt).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </p>
            </div>
          </div>

          {/* Domain Compliance Selector Row (Clean Interactive Cards — No Nested Card Clutter) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {report.byDomain.map((d) => {
              const isSelected = domainFilter === d.domain;
              return (
                <button
                  key={d.domain}
                  type="button"
                  disabled={!d.permitted}
                  onClick={() =>
                    setDomainFilter((prev) => (prev === d.domain ? 'all' : d.domain))
                  }
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                      : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--text-muted)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--text)]">{d.label}</span>
                    <span
                      className={`font-mono tabular-nums text-base font-bold ${
                        d.permitted ? scoreToneClass(d.complianceRatePct) : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {d.permitted ? `${d.complianceRatePct.toFixed(1)}%` : 'Terkunci'}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--surface-2)] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        d.permitted ? barToneClass(d.complianceRatePct) : 'bg-[var(--border)]'
                      }`}
                      style={{
                        width: d.permitted ? `${Math.max(4, Math.min(100, d.complianceRatePct))}%` : '0%',
                      }}
                    />
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    {d.permitted ? (
                      <>
                        <span className="font-mono tabular-nums">
                          {d.violationCount} temuan · {d.activeRules} aturan
                        </span>
                        <span className="font-mono tabular-nums font-medium text-[var(--text)]">
                          {d.exposureIdr > 0 ? formatCompactIdr(d.exposureIdr) : 'Aman'}
                        </span>
                      </>
                    ) : (
                      <span>Tidak termasuk ruang akses ERP role Anda</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Workspace Control Bar (Segmented Tabs + Filters) */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden">
            <div className="p-4 border-b border-[var(--border)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              {/* Segmented Tab Switcher */}
              <div className="inline-flex items-center p-1 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] self-start">
                <button
                  type="button"
                  onClick={() => setActiveTab('violations')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center gap-2 ${
                    activeTab === 'violations'
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Pelanggaran Live</span>
                  <span className="font-mono tabular-nums text-[11px] opacity-80">
                    ({filteredViolations.length})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('rules')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center gap-2 ${
                    activeTab === 'rules'
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Matriks Aturan SOP</span>
                  <span className="font-mono tabular-nums text-[11px] opacity-80">
                    ({filteredEvaluations.length})
                  </span>
                </button>
              </div>

              {/* Filter Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:flex-none sm:w-60">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari no dokumen, pihak, SOP..."
                    className="w-full h-9 pl-8 pr-3 text-xs rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <select
                  value={severityFilter}
                  onChange={(e) =>
                    setSeverityFilter(e.target.value as 'all' | ComplianceSeverity)
                  }
                  aria-label="Filter tingkat pelanggaran"
                  className="h-9 px-3 text-xs rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
                >
                  <option value="all">Semua Tingkat</option>
                  <option value="critical">Kritis</option>
                  <option value="warning">Peringatan</option>
                  <option value="info">Info</option>
                </select>

                {activeTab === 'violations' && (
                  <select
                    value={ruleFilterId}
                    onChange={(e) => setRuleFilterId(e.target.value)}
                    aria-label="Filter aturan SOP"
                    className="h-9 px-3 text-xs rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] max-w-[240px] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
                  >
                    <option value="all">Semua Aturan SOP</option>
                    {report.ruleEvaluations
                      .filter((ev) => ev.rule.enabled)
                      .map((ev) => (
                        <option key={ev.rule.id} value={ev.rule.id}>
                          {ev.rule.code} — {ev.rule.title} ({ev.violationCount})
                        </option>
                      ))}
                  </select>
                )}

                {(domainFilter !== 'all' ||
                  severityFilter !== 'all' ||
                  ruleFilterId !== 'all' ||
                  searchQuery.trim() !== '') && (
                  <button
                    type="button"
                    onClick={() => {
                      setDomainFilter('all');
                      setSeverityFilter('all');
                      setRuleFilterId('all');
                      setSearchQuery('');
                    }}
                    className="h-9 px-2.5 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                  >
                    Reset Filter
                  </button>
                )}
              </div>
            </div>

            {/* TAB 1: LIVE VIOLATIONS TABLE */}
            {activeTab === 'violations' ? (
              filteredViolations.length === 0 ? (
                <div className="p-12 text-center space-y-2">
                  <ShieldCheck className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
                  <p className="text-sm font-semibold text-[var(--text)]">
                    {report.erpConnected
                      ? 'Tidak ada pelanggaran SOP pada filter saat ini'
                      : 'ERP belum terhubung atau tidak ada data domain yang diizinkan'}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                    Seluruh transaksi ERP yang diaudit telah memenuhi batas kepatuhan SOP yang aktif.
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]/60 text-[11px] font-semibold text-[var(--text-muted)]">
                          <th className="py-3 px-4">Dokumen ERP</th>
                          <th className="py-3 px-4">Pihak / Item</th>
                          <th className="py-3 px-4">Pasal SOP Dilanggar</th>
                          <th className="py-3 px-4 text-right">Eksposur</th>
                          <th className="py-3 px-4">Deviasi SLA / Batas</th>
                          <th className="py-3 px-4 text-right">Tindakan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)] text-xs">
                        {violationsPagination.paginatedItems.map((v) => {
                          const canInspectDoc =
                            INSPECTABLE_DOC_TYPES.has(v.docType) && (v.docId > 0 || Boolean(v.docNo));
                          const linkedSop = findLinkedSop(v.sopId, v.sopDocNumber);
                          return (
                            <tr
                              key={v.id}
                              className="hover:bg-[var(--surface-2)]/45 transition-colors align-top"
                            >
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <div className="space-y-1">
                                  {canInspectDoc ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onInspectErp({
                                          mode: 'doc',
                                          docType: v.docType as ErpDocDetailType,
                                          id: v.docId > 0 ? v.docId : undefined,
                                          docNo: v.docNo.includes('(')
                                            ? v.docNo.slice(v.docNo.indexOf('(') + 1, v.docNo.lastIndexOf(')'))
                                            : v.docNo,
                                        })
                                      }
                                      className="font-mono font-semibold text-[var(--accent-text)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <span>{v.docNo}</span>
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                    </button>
                                  ) : (
                                    <span className="font-mono font-semibold text-[var(--text)]">
                                      {v.docNo}
                                    </span>
                                  )}
                                  <div className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                                    {v.docDate}
                                    {v.dueDate ? ` · JT ${v.dueDate}` : ''}
                                  </div>
                                  <div className="text-[11px] text-[var(--text-muted)]">
                                    {domainLabel(v.domain)} · {v.statusLabel}
                                  </div>
                                </div>
                              </td>

                              <td className="py-3.5 px-4 max-w-[230px]">
                                <p className="font-semibold text-[var(--text)] leading-snug">
                                  {v.entityName}
                                </p>
                                {v.warehouse && (
                                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                    Gudang: {v.warehouse}
                                  </p>
                                )}
                              </td>

                              <td className="py-3.5 px-4 max-w-[300px]">
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                    <span className="font-mono font-semibold text-[var(--text)]">
                                      {v.ruleCode}
                                    </span>
                                    <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                                    {linkedSop ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenSop(linkedSop)}
                                        className="font-mono font-semibold text-[var(--accent-text)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <BookOpen className="w-3 h-3 shrink-0" />
                                        <span>{v.sopDocNumber}</span>
                                      </button>
                                    ) : (
                                      <span className="font-mono text-[var(--text-muted)]">
                                        {v.sopDocNumber}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[var(--text)] leading-snug">
                                    {v.sopClause}
                                  </p>
                                  <p className="text-[11px] text-[var(--text-muted)]">
                                    PIC: {v.ownerDivision}
                                  </p>
                                </div>
                              </td>

                              <td className="py-3.5 px-4 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-[var(--text)]">
                                {v.amountIdr > 0 ? formatIdr(v.amountIdr) : '—'}
                              </td>

                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <p
                                  className={`font-mono tabular-nums font-semibold ${
                                    v.severity === 'critical'
                                      ? 'text-rose-700 dark:text-rose-400'
                                      : v.severity === 'warning'
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-[var(--text)]'
                                  }`}
                                >
                                  {v.excessLabel}
                                </p>
                                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                  {v.severity === 'critical'
                                    ? 'Prioritas Kritis'
                                    : v.severity === 'warning'
                                      ? 'Perlu Tindak Lanjut'
                                      : 'Informasi'}
                                </p>
                              </td>

                              <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleAskAiRemediation(v)}
                                  className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                                >
                                  <MessageSquareText className="w-3.5 h-3.5" />
                                  <span>Tanya AI</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <TablePaginationBar {...violationsPagination.paginationProps} />
                </>
              )
            ) : (
              /* TAB 2: SOP RULES MATRIX */
              <div className="divide-y divide-[var(--border)]">
                {report.canManageRules && (
                  <div className="px-4 py-2.5 bg-[var(--surface-2)]/50 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span>
                      Aktifkan, ubah batas SLA/nominal, atau kaitkan langsung aturan dengan dokumen SOP resmi Anda.
                    </span>
                    {!confirmResetOpen ? (
                      <button
                        type="button"
                        onClick={() => setConfirmResetOpen(true)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset Aturan Bawaan</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-rose-600 dark:text-rose-400 font-medium">
                          Kembalikan ke 8 aturan standar?
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleResetDefaults()}
                          className="px-2.5 py-1 rounded-md bg-rose-600 text-white font-semibold cursor-pointer"
                        >
                          Ya, Reset
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmResetOpen(false)}
                          className="px-2 py-1 rounded-md border border-[var(--border)] text-[var(--text)] cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {filteredEvaluations.map((ev) => {
                  const r = ev.rule;
                  const linkedSop = findLinkedSop(r.sopId, r.sopDocNumber);
                  const isBusy = togglingRuleId === r.id;
                  return (
                    <div
                      key={r.id}
                      className={`p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                        r.enabled ? 'bg-[var(--surface)]' : 'bg-[var(--surface-2)]/40 opacity-75'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                          <span className="font-mono font-semibold text-[var(--text)]">
                            {r.code}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{domainLabel(r.domain)}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              r.severity === 'critical'
                                ? 'font-semibold text-rose-700 dark:text-rose-400'
                                : r.severity === 'warning'
                                  ? 'font-semibold text-amber-700 dark:text-amber-400'
                                  : ''
                            }
                          >
                            {r.severity === 'critical'
                              ? 'Kritis'
                              : r.severity === 'warning'
                                ? 'Peringatan'
                                : 'Info'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums font-medium text-[var(--text)]">
                            Batas: {formatThresholdLabel(r.thresholdValue, r.thresholdUnit)}
                          </span>
                          {r.source === 'ai_extracted' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--accent-text)] font-medium">
                                Ekstraksi AI
                              </span>
                            </>
                          )}
                        </div>

                        <h3 className="text-sm font-semibold text-[var(--text)]">
                          {r.title}
                        </h3>

                        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                          {r.sopClause}{' '}
                          <span aria-hidden="true">·</span>{' '}
                          {linkedSop ? (
                            <button
                              type="button"
                              onClick={() => onOpenSop(linkedSop)}
                              className="font-mono font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                            >
                              {r.sopDocNumber} — {linkedSop.title}
                            </button>
                          ) : (
                            <span className="font-mono">
                              {r.sopDocNumber} — {r.sopTitle}
                            </span>
                          )}
                        </p>
                      </div>

                      {/* Right Metrics + Controls */}
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 shrink-0">
                        <div className="w-36 space-y-1">
                          <div className="flex items-baseline justify-between text-xs">
                            <span className="text-[var(--text-muted)]">Kepatuhan</span>
                            <span
                              className={`font-mono tabular-nums font-bold ${
                                r.enabled ? scoreToneClass(ev.complianceRatePct) : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {r.enabled ? `${ev.complianceRatePct.toFixed(1)}%` : 'Nonaktif'}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[var(--surface-2)] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                r.enabled ? barToneClass(ev.complianceRatePct) : 'bg-[var(--border)]'
                              }`}
                              style={{ width: r.enabled ? `${Math.max(4, ev.complianceRatePct)}%` : '0%' }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                            {ev.violationCount > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setRuleFilterId(r.id);
                                  setActiveTab('violations');
                                }}
                                className="font-semibold text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
                              >
                                {ev.violationCount} melanggar
                              </button>
                            ) : (
                              <span>0 melanggar</span>
                            )}
                            <span>{ev.checkedCount} dicek</span>
                          </div>
                        </div>

                        {report.canManageRules && (
                          <div className="flex items-center gap-1.5 border-l border-[var(--border)] pl-3">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleRuleEnabled(r)}
                              role="switch"
                              aria-checked={r.enabled}
                              aria-label={r.enabled ? 'Nonaktifkan aturan' : 'Aktifkan aturan'}
                              className={`relative inline-flex h-6 w-10 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                                r.enabled ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                  r.enabled ? 'translate-x-5' : 'translate-x-1'
                                }`}
                              />
                            </button>

                            <button
                              type="button"
                              onClick={() => openEditRuleModal(r)}
                              title="Edit aturan"
                              aria-label={`Edit aturan ${r.code}`}
                              className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            {confirmDeleteId === r.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteRule(r.id)}
                                  className="px-2 py-1 text-[11px] font-semibold rounded bg-rose-600 text-white cursor-pointer"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 text-[11px] rounded border border-[var(--border)] text-[var(--text)] cursor-pointer"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(r.id)}
                                title="Hapus aturan"
                                aria-label={`Hapus aturan ${r.code}`}
                                className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-rose-600 hover:bg-rose-500/10 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : null}

      {/* MODAL 1: CREATE / EDIT COMPLIANCE RULE */}
      {ruleModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={ruleForm.id ? 'Edit Aturan SOP Compliance' : 'Tambah Aturan SOP Compliance'}
        >
          <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-[var(--modal-shadow)] overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
              <h2 className="font-display text-base font-semibold text-[var(--text)]">
                {ruleForm.id ? 'Edit Aturan SOP Compliance' : 'Tambah Aturan SOP Compliance'}
              </h2>
              <button
                type="button"
                onClick={() => setRuleModalOpen(false)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] cursor-pointer"
                aria-label="Tutup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="p-5 space-y-4 overflow-y-auto text-xs">
              {ruleFormError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-medium">
                  {ruleFormError}
                </div>
              )}

              {/* Link to existing SOP in Repository */}
              <div className="space-y-1.5">
                <label className="block font-semibold text-[var(--text)]">
                  Tautkan ke Dokumen SOP (Opsional — Auto-isi)
                </label>
                <select
                  value={ruleForm.sopId}
                  onChange={(e) => {
                    const picked = sops.find((s) => s.id === e.target.value);
                    if (picked) {
                      setRuleForm((prev) => ({
                        ...prev,
                        sopId: picked.id,
                        sopDocNumber: picked.docNumber,
                        sopTitle: picked.title,
                        ownerDivision: picked.divisionName || prev.ownerDivision,
                      }));
                    } else {
                      setRuleForm((prev) => ({ ...prev, sopId: '' }));
                    }
                  }}
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                >
                  <option value="">— Pilih dari SOP Repository atau isi manual —</option>
                  {sops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.docNumber} — {s.title} ({s.divisionName})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[var(--text)]">
                    Metrik Audit Live ERP
                  </label>
                  <select
                    value={ruleForm.metricKind}
                    onChange={(e) => {
                      const mk = e.target.value as ComplianceMetricKind;
                      const meta = COMPLIANCE_METRIC_META[mk];
                      setRuleForm((prev) => ({
                        ...prev,
                        metricKind: mk,
                        thresholdValue: String(meta.defaultThreshold),
                        description: meta.description,
                        title: prev.title || meta.label,
                      }));
                    }}
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                  >
                    {Object.values(COMPLIANCE_METRIC_META).map((m) => (
                      <option key={m.kind} value={m.kind}>
                        [{domainLabel(m.domain)}] {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-semibold text-[var(--text)]">
                    Batas Maksimal / Minimum ({COMPLIANCE_METRIC_META[ruleForm.metricKind].defaultUnit})
                  </label>
                  <input
                    type="number"
                    required
                    min={COMPLIANCE_METRIC_META[ruleForm.metricKind].minThreshold}
                    max={COMPLIANCE_METRIC_META[ruleForm.metricKind].maxThreshold}
                    value={ruleForm.thresholdValue}
                    onChange={(e) =>
                      setRuleForm((prev) => ({ ...prev, thresholdValue: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] font-mono tabular-nums focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[var(--text)]">
                  Judul Aturan Kepatuhan
                </label>
                <input
                  type="text"
                  required
                  value={ruleForm.title}
                  onChange={(e) => setRuleForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="Contoh: Batas Waktu Penerbitan Faktur (DO ke SI)"
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[var(--text)]">Nomor Dokumen SOP</label>
                  <input
                    type="text"
                    required
                    value={ruleForm.sopDocNumber}
                    onChange={(e) =>
                      setRuleForm((prev) => ({ ...prev, sopDocNumber: e.target.value }))
                    }
                    placeholder="SOP-SAL-002"
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] font-mono focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[var(--text)]">Divisi Penanggung Jawab</label>
                  <input
                    type="text"
                    value={ruleForm.ownerDivision}
                    onChange={(e) =>
                      setRuleForm((prev) => ({ ...prev, ownerDivision: e.target.value }))
                    }
                    placeholder="Sales & Finance"
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[var(--text)]">
                  Kutipan Pasal / Ketentuan SOP
                </label>
                <input
                  type="text"
                  required
                  value={ruleForm.sopClause}
                  onChange={(e) =>
                    setRuleForm((prev) => ({ ...prev, sopClause: e.target.value }))
                  }
                  placeholder="Pasal 4.2 — Penerbitan Faktur maksimal H+3 setelah DO terbit"
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[var(--text)]">Tingkat Keparahan</label>
                  <select
                    value={ruleForm.severity}
                    onChange={(e) =>
                      setRuleForm((prev) => ({
                        ...prev,
                        severity: e.target.value as ComplianceSeverity,
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                  >
                    <option value="critical">Kritis (Wajib segera ditangani)</option>
                    <option value="warning">Peringatan (Perlu tindak lanjut)</option>
                    <option value="info">Informasi (Pemantauan)</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleForm.enabled}
                      onChange={(e) =>
                        setRuleForm((prev) => ({ ...prev, enabled: e.target.checked }))
                      }
                      className="rounded border-[var(--border)]"
                    />
                    <span className="font-medium text-[var(--text)]">Aktifkan audit aturan ini</span>
                  </label>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setRuleModalOpen(false)}
                  className="h-10 px-4 rounded-lg border border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface-2)] font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingRule}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 font-semibold cursor-pointer"
                >
                  {savingRule && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Simpan & Audit ERP</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: AI EXTRACT RULES FROM SOP */}
      {extractModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Ekstrak Aturan Compliance dari SOP dengan AI"
        >
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-[var(--modal-shadow)] overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--text)]">
                  Ekstrak Aturan Kepatuhan dari Dokumen SOP
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  AI membaca isi pasal SOP dan mengubahnya menjadi aturan audit otomatis terhadap transaksi live ERP.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExtractModalOpen(false)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] cursor-pointer"
                aria-label="Tutup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-xs">
              {sops.length === 0 ? (
                <p className="text-[var(--text-muted)]">
                  Belum ada dokumen SOP terdaftar di SOP Repository.
                </p>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={selectedSopIdForAi}
                    onChange={(e) => setSelectedSopIdForAi(e.target.value)}
                    className="flex-1 h-10 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                  >
                    {sops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.docNumber} — {s.title} ({s.divisionName})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={extractingAi || !selectedSopIdForAi}
                    onClick={() => void handleExtractFromSop()}
                    className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 font-semibold whitespace-nowrap cursor-pointer"
                  >
                    {extractingAi ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{extractingAi ? 'Menganalisa SOP...' : 'Analisa SOP'}</span>
                  </button>
                </div>
              )}

              {extractError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-medium">
                  {extractError}
                </div>
              )}

              {extractedDrafts.length > 0 && (
                <div className="space-y-3">
                  <p className="font-semibold text-[var(--text)]">
                    Usulan Aturan Terdeteksi ({extractedDrafts.filter((d) => d.selected).length} dipilih):
                  </p>
                  <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-lg overflow-hidden">
                    {extractedDrafts.map((draft, idx) => (
                      <label
                        key={`${draft.metricKind}-${idx}`}
                        className="flex items-start gap-3 p-3.5 bg-[var(--bg)]/60 hover:bg-[var(--surface-2)]/50 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setExtractedDrafts((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, selected: checked } : item)),
                            );
                          }}
                          className="mt-1 rounded border-[var(--border)]"
                        />
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text)]">{draft.title}</span>
                            <span className="font-mono tabular-nums font-semibold text-[var(--accent-text)]">
                              Batas: {formatThresholdLabel(draft.thresholdValue, draft.thresholdUnit)}
                            </span>
                          </div>
                          <p className="text-[var(--text-muted)]">
                            {COMPLIANCE_METRIC_META[draft.metricKind].label} · {draft.sopClause}
                          </p>
                          {draft.rationale && (
                            <p className="text-[11px] text-[var(--text-muted)]">
                              Alasan: {draft.rationale}
                            </p>
                          )}
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-[var(--border)] flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setExtractModalOpen(false)}
                className="h-10 px-4 rounded-lg border border-[var(--border)] text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer"
              >
                Tutup
              </button>
              {extractedDrafts.length > 0 && (
                <button
                  type="button"
                  disabled={importingDrafts || extractedDrafts.every((d) => !d.selected)}
                  onClick={() => void handleImportExtractedDrafts()}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-xs font-semibold cursor-pointer"
                >
                  {importingDrafts ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Aktifkan & Audit Terpilih</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
