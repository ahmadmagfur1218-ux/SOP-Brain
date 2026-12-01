import type { PendingTransactionsSummaryResponse } from '../config/pendingTransactionRules';

export interface ExecutiveErpPulseData {
  connected: boolean;
  source?: string;
  periodLabel: string;
  dateFrom: string;
  dateTo: string;
  sales: {
    revenue: number;
    invoiceCount: number;
    paid: number;
    receivable: number;
    unpaidCount: number;
    overdueAmount: number;
    overdueCount: number;
    collectionRatePct: number;
  } | null;
  purchasing: {
    netPurchase: number;
    apTotal: number;
    apUnpaidCount: number;
    apOverdueAmount: number;
    apOverdueCount: number;
    poOutstandingCount: number;
  } | null;
  stock: {
    totalActiveSkus: number;
    totalQty: number;
    zeroStockCount: number;
    lowStockCount: number;
    warehouseCount: number;
  } | null;
  fetchedAt: string;
}

export interface ExecutivePdfInput {
  preparedBy: string;
  roleLabel: string;
  divisionName: string;
  erpPulse: ExecutiveErpPulseData | null;
  pendingSummary: PendingTransactionsSummaryResponse | null;
  workspaceStats: {
    approvedSops: number;
    totalSops: number;
    totalAssets: number;
    urgentMaintenance: number;
    scheduledMeetings: number;
    pinnedChartsCount: number;
  };
  recentSops?: Array<{
    docNumber: string;
    title: string;
    divisionName: string;
    status: string;
  }>;
}

function fmtIdr(val: number): string {
  return `Rp ${Math.round(val || 0).toLocaleString('id-ID')}`;
}

function fmtNum(val: number): string {
  return Math.round(val || 0).toLocaleString('id-ID');
}

const PENDING_RULE_LABELS: Record<string, string> = {
  purchasing_po_need_approve: 'PO Menunggu Persetujuan',
  purchasing_po_approved: 'PO Approved Menunggu GRN',
  purchasing_po_in_progress: 'PO In Progress (Parsial)',
  purchasing_grn_pending_ri: 'GRN Belum Faktur (RI)',
  purchasing_pr_pending_po: 'PR Approved Menunggu PO',
  purchasing_ri_pending_vp: 'Faktur Pembelian Belum Lunas',
  sales_so_approved: 'SO Approved Menunggu DO',
  sales_so_in_progress: 'SO In Progress (Parsial)',
  sales_do_pending_approval: 'DO Menunggu Persetujuan',
  sales_do_pending_si: 'DO Belum Faktur (SI)',
};

export async function exportExecutiveManagementPdf(input: ExecutivePdfInput): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const now = new Date();
  const dateIso = now.toISOString().slice(0, 10);
  const generatedLabel = now.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 15;
  let y = 16;

  // Corporate Top Band (clean dark slate header bar)
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 30, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('RINGKASAN EKSEKUTIF MANAJEMEN', marginX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Laporan Operasional & ERP Live · Dicetak ${generatedLabel}`,
    marginX,
    20
  );
  doc.text(
    `Disiapkan oleh: ${input.preparedBy} (${input.roleLabel} · ${input.divisionName || 'Umum'})`,
    marginX,
    25.5
  );

  y = 38;

  // Section 1: Ringkasan ERP Live
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Ringkasan Kinerja ERP Live', marginX, y);
  y += 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  const erpPeriod = input.erpPulse?.periodLabel
    ? `Periode aktif: ${input.erpPulse.periodLabel} · Filter stok aktif (baktif = 1, tanpa Gudang Intransit)`
    : 'Data ERP belum terhubung atau dibatasi oleh hak akses akun.';
  doc.text(erpPeriod, marginX, y + 3.5);
  y += 6.5;

  const erpRows: string[][] = [];
  if (input.erpPulse?.sales) {
    const s = input.erpPulse.sales;
    erpRows.push([
      'Omzet Penjualan Periode Aktif',
      fmtIdr(s.revenue),
      `${fmtNum(s.invoiceCount)} faktur · Collection ${s.collectionRatePct.toFixed(1)}%`,
    ]);
    erpRows.push([
      'Piutang Usaha (AR) Terbuka',
      fmtIdr(s.receivable),
      `${fmtNum(s.unpaidCount)} faktur belum lunas`,
    ]);
    erpRows.push([
      'Piutang Jatuh Tempo (Overdue)',
      fmtIdr(s.overdueAmount),
      `${fmtNum(s.overdueCount)} faktur perlu penagihan prioritas`,
    ]);
  }
  if (input.erpPulse?.purchasing) {
    const p = input.erpPulse.purchasing;
    erpRows.push([
      'Pembelian Netto Periode Aktif',
      fmtIdr(p.netPurchase),
      `${fmtNum(p.poOutstandingCount)} PO masih terbuka`,
    ]);
    erpRows.push([
      'Hutang Usaha (AP) & Jatuh Tempo',
      fmtIdr(p.apTotal),
      `Overdue: ${fmtIdr(p.apOverdueAmount)} (${fmtNum(p.apOverdueCount)} faktur)`,
    ]);
  }
  if (input.erpPulse?.stock) {
    const st = input.erpPulse.stock;
    erpRows.push([
      'Stok Gudang Fisik (Hanya Barang Aktif)',
      `${fmtNum(st.totalActiveSkus)} SKU`,
      `Total Qty: ${fmtNum(st.totalQty)} · Stok 0: ${fmtNum(st.zeroStockCount)} SKU · Gudang: ${fmtNum(st.warehouseCount)}`,
    ]);
  }

  if (erpRows.length === 0) {
    erpRows.push(['Status Koneksi ERP', 'Tidak tersedia', 'Pastikan koneksi ERP aktif untuk metrik real-time.']);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Indikator Utama ERP', 'Nilai', 'Keterangan']],
    body: erpRows,
    theme: 'grid',
    headStyles: {
      fillColor: [15, 118, 110],
      textColor: 255,
      fontSize: 8.5,
      fontStyle: 'bold',
    },
    styles: {
      fontSize: 8.5,
      cellPadding: 2.8,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold' },
      1: { cellWidth: 44, halign: 'right', fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 8;

  // Section 2: Transaksi Pending Perlu Tindakan
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('2. Notifikasi Transaksi Menunggu Tindak Lanjut', marginX, y);
  y += 4;

  const activePendingRules = (input.pendingSummary?.rules || []).filter((r) => r.count > 0);
  const pendingRows =
    activePendingRules.length > 0
      ? activePendingRules.map((r) => [
          r.module === 'purchasing' ? 'Pembelian' : 'Penjualan',
          PENDING_RULE_LABELS[r.ruleId] || r.ruleId,
          fmtNum(r.count),
          fmtNum(r.urgencyBreakdown?.overdue || 0),
          r.oldestAgeDays > 0 ? `${r.oldestAgeDays} hari` : '-',
        ])
      : [['-', 'Tidak ada transaksi pending yang memerlukan tindak lanjut saat ini', '0', '0', '-']];

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Modul', 'Antrean Transaksi', 'Total', 'Overdue', 'Terlama']],
    body: pendingRows,
    theme: 'grid',
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: 255,
      fontSize: 8.5,
      fontStyle: 'bold',
    },
    styles: {
      fontSize: 8.5,
      cellPadding: 2.5,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 26 },
      2: { cellWidth: 18, halign: 'right' },
      3: { cellWidth: 20, halign: 'right' },
      4: { cellWidth: 22, halign: 'right' },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 25) + 8;

  // Section 3: Tata Kelola Internal (SOP, Aset, Rapat)
  if (y > 240) {
    doc.addPage();
    y = 18;
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('3. Ringkasan Tata Kelola & Operasional Internal', marginX, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Area Operasional', 'Status Saat Ini', 'Catatan']],
    body: [
      [
        'Dokumen SOP Disetujui',
        `${fmtNum(input.workspaceStats.approvedSops)} / ${fmtNum(input.workspaceStats.totalSops)} SOP`,
        'SOP aktif yang berlaku lintas divisi',
      ],
      [
        'Aset & Pemeliharaan',
        `${fmtNum(input.workspaceStats.totalAssets)} Aset`,
        input.workspaceStats.urgentMaintenance > 0
          ? `${fmtNum(input.workspaceStats.urgentMaintenance)} jadwal pemeliharaan urgent / terlambat`
          : 'Seluruh jadwal pemeliharaan dalam kondisi normal',
      ],
      [
        'Agenda Rapat Terjadwal',
        `${fmtNum(input.workspaceStats.scheduledMeetings)} Rapat`,
        `${fmtNum(input.workspaceStats.pinnedChartsCount)} grafik eksekutif tersemat di dashboard`,
      ],
    ],
    theme: 'grid',
    headStyles: {
      fillColor: [51, 65, 85],
      textColor: 255,
      fontSize: 8.5,
      fontStyle: 'bold',
    },
    styles: {
      fontSize: 8.5,
      cellPadding: 2.6,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 54, fontStyle: 'bold' },
      1: { cellWidth: 42 },
    },
  });

  // Footer on every page
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Dokumen Internal Perusahaan · Dihasilkan otomatis pada ${generatedLabel}`,
      marginX,
      doc.internal.pageSize.getHeight() - 8
    );
    doc.text(
      `Halaman ${i} / ${pageCount}`,
      pageWidth - marginX,
      doc.internal.pageSize.getHeight() - 8,
      { align: 'right' }
    );
  }

  doc.save(`laporan-eksekutif-${dateIso}.pdf`);
}
