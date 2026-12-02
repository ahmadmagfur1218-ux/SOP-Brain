/**
 * Comprehensive PDF Manual Generator for NARA AI
 * Generates two publication-grade A4 PDF books:
 *   1. Buku Panduan Operasional Pengguna (User Manual + Save/Action Impact Matrix)
 *   2. Panduan Setup Awal Customer Baru & Deployment Server (VPS Linux Ubuntu & VPS Windows Server)
 *
 * Works identically in browser (direct download via jsPDF.save) and Node.js (static PDF build).
 */

import type { jsPDF } from 'jspdf';

type AutoTableFn = (doc: jsPDF, options: Record<string, unknown>) => void;

const PALETTE = {
  ink: [15, 23, 42] as [number, number, number], // Slate 900
  inkSoft: [51, 65, 85] as [number, number, number], // Slate 700
  muted: [100, 116, 139] as [number, number, number], // Slate 500
  accent: [15, 118, 110] as [number, number, number], // Teal 700
  accentDark: [17, 94, 89] as [number, number, number], // Teal 800
  accentSoft: [240, 253, 250] as [number, number, number], // Teal 50
  border: [226, 232, 240] as [number, number, number], // Slate 200
  surface: [248, 250, 252] as [number, number, number], // Slate 50
  amberBg: [255, 251, 235] as [number, number, number], // Amber 50
  amberBorder: [217, 119, 6] as [number, number, number], // Amber 600
  amberText: [120, 53, 15] as [number, number, number], // Amber 900
  codeBg: [15, 23, 42] as [number, number, number], // Dark Slate
  codeText: [226, 232, 240] as [number, number, number],
  white: [255, 255, 255] as [number, number, number],
};

/**
 * Ensures every string is 100% safe for jsPDF built-in Helvetica/Courier WinAnsi encoding
 * (prevents broken glyphs for arrows, math symbols, smart quotes, or em-dashes).
 */
function cleanText(input: string): string {
  return String(input || '')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u2014/g, ' - ')
    .replace(/\u2013/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '-')
    .replace(/\u00B7/g, ' | ')
    .replace(/\u2026/g, '...');
}

class PdfBookBuilder {
  doc: jsPDF;
  autoTable: AutoTableFn;
  pageWidth: number;
  pageHeight: number;
  marginX = 16;
  marginTop = 20;
  marginBottom = 18;
  y = 20;
  docShortTitle: string;

  constructor(doc: jsPDF, autoTable: AutoTableFn, docShortTitle: string) {
    this.doc = doc;
    this.autoTable = autoTable;
    this.pageWidth = doc.internal.pageSize.getWidth();
    this.pageHeight = doc.internal.pageSize.getHeight();
    this.docShortTitle = cleanText(docShortTitle);
  }

  get contentWidth(): number {
    return this.pageWidth - this.marginX * 2;
  }

  ensureSpace(neededMm: number): void {
    if (this.y + neededMm > this.pageHeight - this.marginBottom) {
      this.doc.addPage();
      this.y = this.marginTop;
    }
  }

  addCoverPage(opts: {
    badge: string;
    title: string;
    subtitle: string;
    version: string;
    audience: string;
    preparedDate: string;
    highlights: string[];
    tocItems: Array<{ chapter: string; title: string; scope: string }>;
  }): void {
    const d = this.doc;
    // Deep Executive Header Band
    d.setFillColor(...PALETTE.ink);
    d.rect(0, 0, this.pageWidth, 78, 'F');

    // Subtle Teal Accent Strip at bottom of cover band
    d.setFillColor(...PALETTE.accent);
    d.rect(0, 78, this.pageWidth, 2.5, 'F');

    // Badge text
    d.setFont('helvetica', 'bold');
    d.setFontSize(8.8);
    d.setTextColor(94, 234, 212); // Teal 300
    d.text(cleanText(opts.badge).toUpperCase(), this.marginX, 18);

    // Main Title
    d.setFont('helvetica', 'bold');
    d.setFontSize(20);
    d.setTextColor(...PALETTE.white);
    const titleLines = d.splitTextToSize(cleanText(opts.title), this.contentWidth);
    d.text(titleLines, this.marginX, 29);

    // Subtitle
    const subY = 29 + titleLines.length * 8 + 3;
    d.setFont('helvetica', 'normal');
    d.setFontSize(9.8);
    d.setTextColor(203, 213, 225);
    const subLines = d.splitTextToSize(cleanText(opts.subtitle), this.contentWidth);
    d.text(subLines, this.marginX, subY);

    // Metadata grid on white body
    this.y = 87;
    d.setFillColor(...PALETTE.surface);
    d.setDrawColor(...PALETTE.border);
    d.roundedRect(this.marginX, this.y, this.contentWidth, 22, 2, 2, 'FD');

    const colW = this.contentWidth / 3;
    const metaPairs = [
      { label: 'VERSI DOKUMEN', value: opts.version },
      { label: 'TANGGAL TERBIT', value: opts.preparedDate },
      { label: 'TARGET PEMBACA', value: opts.audience },
    ];
    metaPairs.forEach((m, idx) => {
      const mx = this.marginX + idx * colW + 4;
      d.setFont('helvetica', 'bold');
      d.setFontSize(7.2);
      d.setTextColor(...PALETTE.muted);
      d.text(cleanText(m.label), mx, this.y + 7);
      d.setFont('helvetica', 'bold');
      d.setFontSize(8.6);
      d.setTextColor(...PALETTE.ink);
      const valLines = d.splitTextToSize(cleanText(m.value), colW - 8);
      d.text(valLines, mx, this.y + 13);
    });

    this.y += 28;

    // Highlights box
    d.setFont('helvetica', 'bold');
    d.setFontSize(9.5);
    d.setTextColor(...PALETTE.accentDark);
    d.text('CAKUPAN UTAMA PANDUAN INI', this.marginX, this.y);
    this.y += 4.5;

    d.setFont('helvetica', 'normal');
    d.setFontSize(8.6);
    d.setTextColor(...PALETTE.inkSoft);
    for (const h of opts.highlights) {
      const lines = d.splitTextToSize(`- ${cleanText(h)}`, this.contentWidth - 4);
      d.text(lines, this.marginX + 2, this.y);
      this.y += lines.length * 4 + 1;
    }

    this.y += 4;

    // Daftar Isi Table on Cover
    d.setFont('helvetica', 'bold');
    d.setFontSize(10);
    d.setTextColor(...PALETTE.ink);
    d.text('DAFTAR ISI MODUL & BAB', this.marginX, this.y);
    this.y += 3;

    this.autoTable(d, {
      startY: this.y,
      head: [['Bab', 'Judul Pembahasan', 'Cakupan Utama']],
      body: opts.tocItems.map((it) => [
        cleanText(it.chapter),
        cleanText(it.title),
        cleanText(it.scope),
      ]),
      margin: { left: this.marginX, right: this.marginX, top: this.marginTop, bottom: this.marginBottom },
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8,
        cellPadding: 1.8,
        textColor: PALETTE.inkSoft,
        lineColor: PALETTE.border,
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: PALETTE.ink,
        textColor: PALETTE.white,
        fontStyle: 'bold',
        fontSize: 8.2,
      },
      alternateRowStyles: {
        fillColor: PALETTE.surface,
      },
      columnStyles: {
        0: { cellWidth: 16, fontStyle: 'bold', textColor: PALETTE.accentDark },
        1: { cellWidth: 66, fontStyle: 'bold', textColor: PALETTE.ink },
        2: { cellWidth: 'auto' },
      },
    });

    // Always start Bab 1 on a fresh page
    d.addPage();
    this.y = this.marginTop;
  }

  addChapter(num: string, title: string, intro?: string, forceNewPage = false): void {
    if (forceNewPage && this.y > this.marginTop + 5) {
      this.doc.addPage();
      this.y = this.marginTop;
    } else {
      this.ensureSpace(28);
      if (this.y > this.marginTop + 4) {
        this.y += 4;
      }
    }

    const d = this.doc;
    d.setFillColor(...PALETTE.ink);
    d.roundedRect(this.marginX, this.y, this.contentWidth, 11.5, 1.8, 1.8, 'F');

    d.setFont('helvetica', 'bold');
    d.setFontSize(8.5);
    d.setTextColor(94, 234, 212);
    d.text(cleanText(`BAB ${num}`), this.marginX + 4, this.y + 4.4);

    d.setFont('helvetica', 'bold');
    d.setFontSize(11);
    d.setTextColor(...PALETTE.white);
    d.text(cleanText(title), this.marginX + 4, this.y + 9.4);

    this.y += 15;

    if (intro) {
      this.addParagraph(intro);
    }
  }

  addSubHeading(title: string): void {
    this.ensureSpace(34);
    this.y += 2;
    const d = this.doc;
    d.setFont('helvetica', 'bold');
    d.setFontSize(10);
    d.setTextColor(...PALETTE.accentDark);
    d.text(cleanText(title), this.marginX, this.y);
    d.setDrawColor(...PALETTE.border);
    d.setLineWidth(0.3);
    d.line(this.marginX, this.y + 1.6, this.pageWidth - this.marginX, this.y + 1.6);
    this.y += 5.5;
  }

  addParagraph(text: string): void {
    const d = this.doc;
    d.setFont('helvetica', 'normal');
    d.setFontSize(9);
    d.setTextColor(...PALETTE.inkSoft);
    const lines = d.splitTextToSize(cleanText(text), this.contentWidth);
    const needed = lines.length * 4.3 + 2;
    this.ensureSpace(needed);
    d.text(lines, this.marginX, this.y);
    this.y += needed + 0.8;
  }

  addBullets(items: string[]): void {
    const d = this.doc;
    d.setFont('helvetica', 'normal');
    d.setFontSize(8.8);
    d.setTextColor(...PALETTE.inkSoft);
    for (const item of items) {
      const cleaned = cleanText(item);
      const lines = d.splitTextToSize(`- ${cleaned}`, this.contentWidth - 3);
      const needed = lines.length * 4.2 + 1.4;
      this.ensureSpace(needed);
      d.text(lines, this.marginX + 2, this.y);
      this.y += needed;
    }
    this.y += 1;
  }

  addNumberedSteps(steps: string[], startNumber = 1): void {
    const d = this.doc;
    d.setFont('helvetica', 'normal');
    d.setFontSize(8.8);
    d.setTextColor(...PALETTE.inkSoft);
    steps.forEach((step, idx) => {
      const lines = d.splitTextToSize(`${startNumber + idx}. ${cleanText(step)}`, this.contentWidth - 3);
      const needed = lines.length * 4.2 + 1.4;
      this.ensureSpace(needed);
      d.text(lines, this.marginX + 2, this.y);
      this.y += needed;
    });
    this.y += 1.2;
  }

  addCallout(title: string, bodyLines: string[], tone: 'info' | 'warning' = 'warning'): void {
    const d = this.doc;
    d.setFont('helvetica', 'normal');
    d.setFontSize(8.6);
    const wrapped: string[] = [];
    for (const line of bodyLines) {
      const parts = d.splitTextToSize(`- ${cleanText(line)}`, this.contentWidth - 10);
      wrapped.push(...parts);
    }
    const boxHeight = 9 + wrapped.length * 4.1 + 3;
    this.ensureSpace(boxHeight + 2);

    const bg = tone === 'warning' ? PALETTE.amberBg : PALETTE.accentSoft;
    const border = tone === 'warning' ? PALETTE.amberBorder : PALETTE.accent;
    const titleColor = tone === 'warning' ? PALETTE.amberText : PALETTE.accentDark;

    d.setFillColor(...bg);
    d.setDrawColor(...border);
    d.setLineWidth(0.35);
    d.roundedRect(this.marginX, this.y, this.contentWidth, boxHeight, 1.6, 1.6, 'FD');

    d.setFont('helvetica', 'bold');
    d.setFontSize(8.8);
    d.setTextColor(...titleColor);
    d.text(cleanText(title), this.marginX + 4, this.y + 5.6);

    d.setFont('helvetica', 'normal');
    d.setFontSize(8.5);
    d.setTextColor(...PALETTE.inkSoft);
    d.text(wrapped, this.marginX + 4, this.y + 10.2);

    this.y += boxHeight + 3;
  }

  addCodeBlock(caption: string, lines: string[]): void {
    const d = this.doc;
    d.setFont('courier', 'normal');
    d.setFontSize(7.6);
    const wrapped: string[] = [];
    for (const raw of lines) {
      const safe = cleanText(raw);
      if (!safe) {
        wrapped.push('');
        continue;
      }
      const split = d.splitTextToSize(safe, this.contentWidth - 8);
      wrapped.push(...split);
    }
    const blockHeight = 7.5 + wrapped.length * 3.6 + 3;
    this.ensureSpace(Math.min(blockHeight + 3, this.pageHeight - this.marginTop - this.marginBottom));

    // If very long code block, split cleanly across pages
    if (this.y + blockHeight > this.pageHeight - this.marginBottom) {
      this.doc.addPage();
      this.y = this.marginTop;
    }

    d.setFont('helvetica', 'bold');
    d.setFontSize(8);
    d.setTextColor(...PALETTE.muted);
    d.text(cleanText(caption), this.marginX, this.y + 3.2);
    this.y += 4.5;

    const codeAreaHeight = wrapped.length * 3.6 + 4.5;
    d.setFillColor(...PALETTE.codeBg);
    d.roundedRect(this.marginX, this.y, this.contentWidth, codeAreaHeight, 1.5, 1.5, 'F');

    d.setFont('courier', 'normal');
    d.setFontSize(7.6);
    d.setTextColor(...PALETTE.codeText);
    let cy = this.y + 4.5;
    for (const ln of wrapped) {
      d.text(ln, this.marginX + 3.5, cy);
      cy += 3.6;
    }

    this.y += codeAreaHeight + 3.5;
  }

  addTable(
    headers: string[],
    rows: string[][],
    columnStyles?: Record<number, Record<string, unknown>>,
    caption?: string
  ): void {
    this.ensureSpace(22);
    const d = this.doc;
    if (caption) {
      d.setFont('helvetica', 'bold');
      d.setFontSize(8.6);
      d.setTextColor(...PALETTE.ink);
      d.text(cleanText(caption), this.marginX, this.y);
      this.y += 3.2;
    }

    this.autoTable(d, {
      startY: this.y,
      head: [headers.map((h) => cleanText(h))],
      body: rows.map((r) => r.map((c) => cleanText(c))),
      margin: {
        left: this.marginX,
        right: this.marginX,
        top: this.marginTop,
        bottom: this.marginBottom,
      },
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.1,
        cellPadding: 2.3,
        textColor: PALETTE.inkSoft,
        lineColor: PALETTE.border,
        lineWidth: 0.2,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: PALETTE.accentDark,
        textColor: PALETTE.white,
        fontStyle: 'bold',
        fontSize: 8.3,
      },
      alternateRowStyles: {
        fillColor: PALETTE.surface,
      },
      columnStyles: columnStyles || {},
    });

    const lastAutoTable = (d as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
    this.y = (lastAutoTable?.finalY || this.y + 20) + 4.5;
  }

  applyHeadersAndFooters(): void {
    const d = this.doc;
    const totalPages = d.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      d.setPage(i);
      if (i === 1) {
        // Cover footer only
        d.setFont('helvetica', 'normal');
        d.setFontSize(7.8);
        d.setTextColor(...PALETTE.muted);
        d.text(
          'NARA AI Enterprise Suite - Dokumen Resmi Panduan Sistem',
          this.marginX,
          this.pageHeight - 9
        );
        d.text(`Halaman ${i} dari ${totalPages}`, this.pageWidth - this.marginX, this.pageHeight - 9, {
          align: 'right',
        });
        continue;
      }

      // Running Header
      d.setDrawColor(...PALETTE.border);
      d.setLineWidth(0.25);
      d.line(this.marginX, 13.5, this.pageWidth - this.marginX, 13.5);
      d.setFont('helvetica', 'bold');
      d.setFontSize(7.8);
      d.setTextColor(...PALETTE.accentDark);
      d.text('NARA AI', this.marginX, 11);
      d.setFont('helvetica', 'normal');
      d.setTextColor(...PALETTE.muted);
      d.text(this.docShortTitle, this.pageWidth - this.marginX, 11, { align: 'right' });

      // Running Footer
      d.line(this.marginX, this.pageHeight - 13, this.pageWidth - this.marginX, this.pageHeight - 13);
      d.setFont('helvetica', 'normal');
      d.setFontSize(7.8);
      d.setTextColor(...PALETTE.muted);
      d.text(
        'Dokumen Internal Perusahaan - Dilarang menyebarluaskan kredensial tanpa izin',
        this.marginX,
        this.pageHeight - 8.5
      );
      d.text(`Halaman ${i} dari ${totalPages}`, this.pageWidth - this.marginX, this.pageHeight - 8.5, {
        align: 'right',
      });
    }
  }
}

async function createBookBuilder(shortTitle: string): Promise<PdfBookBuilder> {
  const [{ jsPDF: JsPDFCtor }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new JsPDFCtor({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  return new PdfBookBuilder(doc, autoTable as unknown as AutoTableFn, shortTitle);
}

function getFormattedDateId(): string {
  return new Date().toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

// ============================================================================
// BOOK 1: BUKU PANDUAN OPERASIONAL PENGGUNA (USER MANUAL + SAVE IMPACT MATRIX)
// ============================================================================

export async function buildUserManualPdfDoc(): Promise<jsPDF> {
  const b = await createBookBuilder('Buku Panduan Operasional Pengguna NARA AI');
  const todayStr = getFormattedDateId();

  b.addCoverPage({
    badge: 'BUKU PANDUAN OPERASIONAL PENGGUNA (END-USER MANUAL)',
    title: 'Panduan Lengkap Pengoperasian Sistem NARA AI',
    subtitle:
      'Panduan langkah demi langkah seluruh modul (Dashboard, Tanya AI, ERP Live, BI, SOP Repository, Compliance Guard, Aset, Meeting, AI Studio, Notifikasi, dan RBAC) dilengkapi Matriks Dampak Aksi saat Klik Simpan.',
    version: 'v2.4 (Lengkap + Compliance Guard)',
    audience: 'Direksi, Manajer, Admin Divisi & Staf',
    preparedDate: todayStr,
    highlights: [
      'Penjelasan lengkap 12 modul utama dan seluruh sub-tab operasional di Desktop maupun Mobile/Tablet (PWA).',
      'Matriks "Dampak Saat Klik Simpan / Aksi" di setiap bab agar pengguna memahami efek perubahan terhadap database, AI, notifikasi, dan hak akses.',
      'Panduan khusus SOP-to-ERP Live Compliance Guard untuk memantau pelanggaran SOP terhadap transaksi ERP secara real-time.',
      'Pemecahan masalah (Troubleshooting) praktis untuk kendala operasional sehari-hari.',
    ],
    tocItems: [
      { chapter: 'Bab 1', title: 'Login, Navigasi & Aplikasi Mobile (PWA)', scope: 'Akses akun, ganti sandi, Ctrl+K, bahasa, tema gelap/terang' },
      { chapter: 'Bab 2', title: 'Dashboard Eksekutif (Beranda)', scope: 'KPI, Ringkasan ERP, Grafik Pinned, Mode Presentasi, PDF' },
      { chapter: 'Bab 3', title: 'Tanya AI (Asisten SOP & Live ERP)', scope: 'Prompt efektif, kutipan SOP, grafik otomatis, filter RBAC' },
      { chapter: 'Bab 4', title: 'Pusat Notifikasi & Pengingat', scope: 'Kotak masuk, kirim pengingat In-App / Email / WhatsApp' },
      { chapter: 'Bab 5', title: 'Modul ERP Live (6 Sub-Modul)', scope: 'BI, Finance, Purchasing, Sales, Inventory, Fixed Assets' },
      { chapter: 'Bab 6', title: 'Aset Operasional & Maintenance', scope: 'Inventaris aset, jadwal servis preventif, status pemeliharaan' },
      { chapter: 'Bab 7', title: 'Repositori SOP & Siklus Dokumen', scope: 'Draft, Review, Disetujui, Cek Konflik AI, Arsip & Indeks AI' },
      { chapter: 'Bab 8', title: 'SOP-to-ERP Live Compliance Guard', scope: 'Audit otomatis ERP vs SOP, kelola aturan, Ekstrak AI' },
      { chapter: 'Bab 9', title: 'Meetings & Notulen Rapat', scope: 'Jadwal rapat, banner pengingat, notulen -> konversi ke SOP' },
      { chapter: 'Bab 10', title: 'Import & AI Studio', scope: 'Impor PDF/DOCX/XLSX, AI SOP Writer, Handover Interview' },
      { chapter: 'Bab 11', title: 'Admin Console, User Login & User Role', scope: 'Analitik celah SOP, struktur divisi, matriks 8 izin RBAC' },
      { chapter: 'Bab 12', title: 'Troubleshooting & FAQ Pengguna', scope: 'Solusi cepat kendala login, izin menu, AI & ERP' },
    ],
  });

  // --- BAB 1 ---
  b.addChapter(
    '1',
    'Pengenalan Sistem, Login & Navigasi Dasar',
    'NARA AI adalah platform kerja terpadu yang menggabungkan manajemen SOP perusahaan, asisten kecerdasan buatan (Tanya AI), pemantauan data ERP secara live (read-only), audit kepatuhan SOP-to-ERP, manajemen aset, dan notulen rapat dalam satu pintu.'
  );

  b.addSubHeading('1.1 Cara Login dan Keamanan Akun');
  b.addNumberedSteps([
    'Buka alamat URL NARA AI perusahaan Anda melalui browser modern (Chrome, Edge, Safari, atau Firefox).',
    'Masukkan Username atau Email kantor beserta Kata Sandi yang diberikan oleh Administrator, lalu klik tombol Masuk.',
    'Jika lupa kata sandi atau akun terkunci/nonaktif, hubungi Administrator untuk melakukan Reset Kata Sandi melalui menu User Login.',
    'Setelah berhasil masuk, sistem otomatis memuat menu sesuai Hak Akses (Role) jabatan Anda. Menu yang tidak diizinkan tidak akan tampil.',
  ]);

  b.addSubHeading('1.2 Navigasi Desktop, Pencarian Global & Mobile PWA');
  b.addBullets([
    'Sidebar Kiri (Desktop): Dikelompokkan menjadi 4 bagian: Utama (Beranda, Tanya AI, Notifikasi), ERP & Aset (ERP Live beserta 6 sub-modulnya, Aset & Maintenance), Tata Kelola (Repositori SOP, Compliance Guard, Meetings, AI Studio), dan Administrasi (User Login, User Role, Admin Console).',
    'Pencarian Global (Ctrl+K / Cmd+K): Tekan Ctrl+K (Windows) atau Cmd+K (Mac), atau klik kotak pencarian di bilah atas untuk mencari cepat dokumen SOP, nomor transaksi ERP (PO/SO/DO/SI/RI), customer, supplier, meeting, atau aset.',
    'Bilah Atas (Header): Menyediakan tombol ganti bahasa (Indonesia / English / Japanese), tombol tema Terang/Gelap, Lonceng Notifikasi + Transaksi Pending, serta menu Profil Pengguna (Ganti Kata Sandi, Unduh Panduan PDF, Install Aplikasi PWA, dan Keluar).',
    'Tampilan Mobile & Tablet (PWA): Dilengkapi bilah navigasi bawah (Beranda, ERP Live, Tanya AI, SOP, dan Menu Lainnya). Anda dapat memasang NARA AI sebagai aplikasi layar utama HP melalui tombol Install Aplikasi di menu Profil atau Menu Lainnya.',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Lokasi', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Masuk (Login)',
        'Halaman Login',
        'Server memverifikasi kredensial dan menerbitkan token sesi RBAC terenkripsi. Profil, matriks izin menu, dan akses data ERP langsung dimuat sesuai Role Anda.',
      ],
      [
        'Simpan Kata Sandi Baru',
        'Menu Profil -> Ganti Kata Sandi',
        'Kata sandi lama diverifikasi lalu hash sandi baru disimpan permanen di server. Login berikutnya wajib memakai kata sandi baru.',
      ],
      [
        'Ganti Bahasa / Tema',
        'Bilah Atas / Menu Mobile',
        'Tersimpan lokal di perangkat Anda (localStorage). Tidak memengaruhi tampilan pengguna lain.',
      ],
      [
        'Keluar (Sign Out)',
        'Menu Profil',
        'Menghapus token sesi dari browser dan mengembalikan layar ke halaman Login. Aman digunakan di komputer bersama.',
      ],
    ],
    { 0: { cellWidth: 38, fontStyle: 'bold' }, 1: { cellWidth: 36 }, 2: { cellWidth: 'auto' } },
    'Tabel 1.1 - Matriks Dampak Aksi pada Login & Profil'
  );

  // --- BAB 2 ---
  b.addChapter(
    '2',
    'Dashboard Eksekutif (Beranda)',
    'Dashboard Eksekutif dirancang sebagai layar pantau utama bagi manajemen dan kepala divisi untuk melihat denyut operasional perusahaan, status SOP, pending transaksi ERP, dan kumpulan grafik presentasi rapat.'
  );

  b.addSubHeading('2.1 Komponen Utama di Dashboard');
  b.addBullets([
    'Strip 4 KPI Workspace: Menampilkan jumlah SOP Disetujui, total Aset Aktif (beserta jumlah jadwal servis mendesak), Jadwal Meeting Mendatang, dan jumlah Grafik Pinned. Klik kartu KPI untuk langsung berpindah ke modul terkait.',
    'Ringkasan ERP Live: Menampilkan Omzet Penjualan (default sesuai Bulan Berjalan, dengan tombol pilihan cepat "Bulan Ini" atau ">= Mar 2026"), Piutang Overdue (AR), Hutang Usaha (AP), dan Stok Aktif Gudang dalam nominal Rupiah penuh. Hanya tampil jika Role Anda memiliki izin akses ERP.',
    'Panel Perlu Tindakan (Pending Transactions): Menampilkan ringkasan dokumen ERP yang menunggu tindak lanjut (misalnya PO menunggu persetujuan, DO belum dibuatkan faktur, GRN belum dibuatkan RI). Klik baris aturan untuk langsung melompat ke daftar dokumen terkait di ERP Live.',
    'Galeri Grafik Pinned & Mode Presentasi: Menampilkan grafik hasil analisis Tanya AI yang telah disematkan. Klik "Mulai Presentasi" untuk membuka tampilan layar penuh (Fullscreen Slideshow Deck) siap pakai saat rapat direksi.',
    'Tombol Unduh Laporan PDF: Menghasilkan ringkasan eksekutif rapat manajemen (PDF) berisi KPI ERP, pending transaksi, statistik SOP/Aset, dan daftar SOP terbaru.',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Ubah Pengaturan Grafik (Tipe / Palet / Label / Catatan Pembicara)',
        'Perubahan langsung disimpan ke database (Firestore). Jika grafik berstatus "Dibagikan (Shared)", seluruh pengguna lain di perusahaan langsung melihat tampilan grafik yang diperbarui.',
      ],
      [
        'Toggle Bagikan ke Semua (Shared / Pribadi)',
        'Status visibilitas grafik berubah di database: jika Shared aktif, semua user dapat melihat grafik di tab "Dibagikan"; jika Pribadi, hanya pemilik dan Super Admin yang dapat melihatnya.',
      ],
      [
        'Tombol Naik / Turun Urutan Grafik',
        'Memperbarui nilai displayOrder di database sehingga urutan slide presentasi dan grid Dashboard berubah permanen.',
      ],
      [
        'Hapus Grafik Pinned',
        'Menghapus kartu grafik secara permanen dari Dashboard. Data ERP dan percakapan chat asal tidak terhapus.',
      ],
      [
        'Klik Refresh / Ganti Tab "Bulan Ini" vs ">= Mar 2026"',
        'Meminta data terbaru langsung dari server (bypass cache 60 detik saat klik Refresh) dan memperbarui seluruh kartu KPI.',
      ],
    ],
    { 0: { cellWidth: 62, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
    'Tabel 2.1 - Dampak Aksi pada Dashboard Eksekutif'
  );

  // --- BAB 3 ---
  b.addChapter(
    '3',
    'Tanya AI (Asisten Pengetahuan SOP & Live ERP)',
    'Modul Tanya AI memungkinkan seluruh karyawan bertanya dengan bahasa Indonesia sehari-hari mengenai prosedur kerja (SOP) maupun angka operasional ERP secara real-time tanpa perlu membuka banyak laporan manual.'
  );

  b.addSubHeading('3.1 Cara Menggunakan Tanya AI secara Efektif');
  b.addNumberedSteps([
    'Buka menu Tanya AI (di desktop lewat sidebar, di mobile lewat tombol tengah bilah bawah).',
    'Ketik pertanyaan spesifik pada kotak input di bagian bawah layar lalu tekan Enter atau klik tombol Kirim. Contoh: "Bagaimana prosedur retur barang dari customer?", "Berapa total piutang overdue bulan ini dan 5 customer terbesar?", atau "Cek stok SKU kabel NYM di gudang utama".',
    'AI akan menjawab secara streaming (real-time). Untuk pertanyaan SOP, AI menyertakan tombol rujukan pasal SOP yang dapat diklik untuk membuka dokumen asli.',
    'Untuk pertanyaan data perbandingan/tren, AI otomatis merender tabel terstruktur dan grafik interaktif. Anda dapat mengklik "Sematkan ke Dashboard" agar grafik tersebut tersimpan permanen untuk rapat.',
    'Gunakan tombol saran lanjutan (Follow-up) di bawah jawaban AI untuk menggali rincian lebih dalam tanpa mengetik ulang.',
  ]);

  b.addCallout(
    'PERLINDUNGAN PRIVASI DATA BERBASIS ROLE (AI RBAC GATING)',
    [
      'Tanya AI tidak pernah membocorkan data di luar hak akses pengguna. Server otomatis memeriksa matriks izin Role sebelum menarik data ERP untuk dijawab AI.',
      'Contoh: Akun Staf tanpa izin Finance tidak akan bisa menanyakan Laba Rugi atau Neraca lewat Tanya AI; AI akan membatasi konteks hanya pada SOP dan modul yang diizinkan bagi Role tersebut.',
    ],
    'info'
  );

  b.addTable(
    ['Aksi / Tombol', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Kirim Pertanyaan',
        'Sistem memanggil API server (RBAC-filtered), mengambil potongan SOP relevan & data ERP live (read-only), mencatat log pertanyaan (Query Log) untuk analitik celah SOP di Admin Console, dan menyimpan percakapan di riwayat chat akun Anda.',
      ],
      [
        'Sematkan ke Dashboard (Pin Chart)',
        'Menyimpan spesifikasi grafik beserta data saat itu ke koleksi Pinned Charts agar muncul di Dashboard Eksekutif dan dapat dipresentasikan.',
      ],
      [
        'Percakapan Baru / Hapus Riwayat Chat',
        'Memulai konteks percakapan bersih atau menghapus histori sesi chat pribadi dari penyimpanan server/lokal. Tidak memengaruhi data SOP atau ERP.',
      ],
    ],
    { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
    'Tabel 3.1 - Dampak Aksi pada Modul Tanya AI'
  );

  // --- BAB 4 ---
  b.addChapter(
    '4',
    'Pusat Notifikasi & Pengingat (In-App, Email, WhatsApp)',
    'Modul ini menjadi pusat pengiriman dan penerimaan pengingat tugas, tindak lanjut SOP, jadwal rapat, dan servis aset antar karyawan maupun divisi.'
  );

  b.addSubHeading('4.1 Membaca & Mengirim Pengingat');
  b.addBullets([
    'Kotak Masuk (Inbox): Menampilkan daftar notifikasi masuk dengan filter Semua / Belum Dibaca serta kategori sumber (SOP, Meeting, Maintenance, Pengingat Manual).',
    'Kirim Pengingat Baru: Klik tombol Buat Pengingat, pilih penerima (bisa lebih dari satu dari direktori karyawan), tulis judul & isi pesan, tentukan tanggal/tautan dokumen sumber, lalu pilih kanal pengiriman (In-App, Email, dan/atau WhatsApp).',
    'Pengiriman Otomatis vs Tautan Cepat: Jika SMTP/Resend atau Fonnte/WhatsApp Cloud API sudah dikonfigurasi di server, sistem mengirim otomatis di latar belakang. Jika belum dikonfigurasi, sistem tetap menyimpan notifikasi In-App dan menyediakan tombol 1-klik "Buka Email (mailto:)" dan "Kirim via WhatsApp (wa.me)".',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Dampak Saat Klik Simpan / Kirim'],
    [
      [
        'Kirim Pengingat',
        'Menyimpan catatan notifikasi ke database sehingga badge lonceng penerima bertambah. Jika kanal Email/WA aktif di server, pesan sungguhan langsung terkirim ke alamat email / nomor WhatsApp penerima dan status pengirimannya dicatat.',
      ],
      [
        'Tandai Sudah Dibaca / Tandai Semua Dibaca',
        'Mengubah status isRead menjadi true di database dan langsung mengurangi angka badge notifikasi di header dan bilah bawah mobile.',
      ],
      [
        'Hapus Notifikasi',
        'Menghapus catatan notifikasi dari kotak masuk secara permanen.',
      ],
    ],
    { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
    'Tabel 4.1 - Dampak Aksi pada Pusat Notifikasi'
  );

  // --- BAB 5 ---
  b.addChapter(
    '5',
    'Modul ERP Live (6 Sub-Modul Terintegrasi Read-Only)',
    'Seluruh tampilan di ERP Live mengambil data langsung (real-time) dari sistem ERP perusahaan (MySQL ERP / HTTP Bridge / Accurate Online). Akses ERP bersifat 100% READ-ONLY sehingga tidak mungkin mengubah, mengedit, atau menghapus jurnal dan transaksi pembukuan asli ERP.',
    true
  );

  b.addSubHeading('5.1 Sub-Modul Business Intelligence (BI)');
  b.addBullets([
    'Terdiri dari 5 tab analitik eksekutif: BI Finance (Laba Rugi, Margin, Rasio Likuiditas, Cash Conversion Cycle, Valuasi), BI Sales (Tren Omzet, Top Customer, Delivery & Retur), BI Purchasing (Order, Receiving, Kinerja Supplier), BI Inventory (Perputaran Stok, Dead Stock, Nilai Persediaan), dan BI Production (Realisasi WO vs SO).',
    'Setiap grafik BI dilengkapi filter periode tanggal, tabel angka rinci, serta kemampuan menanyakan analisis lanjutan ke Tanya AI.',
  ]);

  b.addSubHeading('5.2 Sub-Modul Finance & Accounting');
  b.addBullets([
    'Menyajikan Laporan Laba Rugi (Income Statement), Neraca (Balance Sheet), Buku Besar & Jurnal Umum (General Ledger), serta mutasi Kas, Bank & Pembayaran.',
    'Dilengkapi filter rentang tanggal, pencarian nama/nomor akun COA, serta rincian mutasi debit/kredit per akun.',
  ]);

  b.addSubHeading('5.3 Sub-Modul Purchasing & Pembelian');
  b.addBullets([
    'Menampilkan KPI Pembelian Bersih (GL vs Sub-Ledger), Hutang Usaha (AP) kumulatif, Hutang Overdue, serta 7 sub-tab: Overview, PR, PO, GRN, Faktur Pembelian (RI), Pembayaran (VP), Retur, dan Daftar Hutang Belum Lunas.',
    'Klik nomor dokumen (PO/GRN/RI/PR) untuk membuka Modal Detail Dokumen lengkap dengan rincian item barang, harga, pajak, dan riwayat status. Klik nama Supplier untuk membuka Profil Kontak Supplier.',
  ]);

  b.addSubHeading('5.4 Sub-Modul Sales & Penjualan');
  b.addBullets([
    'Menampilkan KPI Total Omzet Aktif (>= Mar 2026 secara default, dapat difilter per bulan/custom), Piutang Belum Lunas, Overdue AR, dan sub-tab Overview, KPI Salesman (peringkat omzet, AOV, Collection Rate per tenaga penjual), SO, DO, Faktur Penjualan (SI), Piutang Belum Lunas, dan Retur (SR).',
    'Fitur Penagihan Piutang: Pada tab Piutang Belum Lunas, tersedia tombol "Salin Pengingat WA" (otomatis menyusun teks tagihan sopan beserta nomor faktur, jatuh tempo, dan nominal sisa piutang) serta pencatatan status follow-up penagihan.',
  ]);

  b.addSubHeading('5.5 Sub-Modul Inventory & Gudang serta Fixed Assets ERP');
  b.addBullets([
    'Stok Gudang: Menampilkan daftar SKU aktif pada gudang fisik (sistem otomatis mengecualikan Gudang Intransit virtual dan barang tidak aktif agar angka stok akurat). Mendukung filter gudang, kategori, pencarian kode/nama, serta sortir qty.',
    'Peta & Kapasitas Gudang: Visualisasi ringkas okupansi dan distribusi stok per gudang.',
    'Pengaturan Gudang & Safety Stock: Memungkinkan manajer gudang menetapkan ambang batas stok minimum (safety stock), klasifikasi gudang, dan catatan operasional per gudang.',
    'Fixed Assets ERP: Menampilkan daftar aset tetap dari ERP lengkap dengan kategori, tanggal perolehan, nilai perolehan, akumulasi penyusutan, dan sisa nilai buku.',
    'Paginasi Gaya Navicat: Setiap tabel ERP dilengkapi kontrol "Limit Records", pilihan jumlah baris per halaman (10 s.d. 500 atau Semua), lompat halaman langsung, serta tombol "Terapkan ke Semua Tabel".',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Lokasi', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Simpan Pengaturan Gudang / Safety Stock',
        'ERP Live -> Inventory -> Pengaturan Gudang',
        'Menyimpan konfigurasi ambang batas minimum & metadata gudang ke penyimpanan NARA AI (tidak mengubah tabel ERP). Langsung memengaruhi status indikator stok menipis.',
      ],
      [
        'Simpan Status Follow-Up Piutang',
        'ERP Live -> Sales -> Piutang Belum Lunas',
        'Mencatat tanggal, status tindak lanjut, dan catatan penagihan ke database NARA AI agar tim Finance & Sales melihat riwayat penagihan terbaru secara bersama.',
      ],
      [
        'Terapkan ke Semua Tabel (Paginasi)',
        'Footer Tabel ERP',
        'Menyimpan preferensi jumlah baris per halaman secara global di browser Anda sehingga semua tabel ERP lain otomatis mengikuti ukuran halaman tersebut.',
      ],
      [
        'Ubah Mode Live / Demo atau Tes/Simpan Koneksi DB',
        'Header ERP Live (Khusus username: administrator)',
        'Mengalihkan sumber data seluruh sistem antara ERP Produksi (Live) dan database simulasi (Demo) secara real-time di server, sekaligus menghapus cache ERP agar data langsung segar. Terkunci keras hanya untuk akun "administrator".',
      ],
    ],
    { 0: { cellWidth: 44, fontStyle: 'bold' }, 1: { cellWidth: 38 }, 2: { cellWidth: 'auto' } },
    'Tabel 5.1 - Dampak Aksi pada Modul ERP Live'
  );

  // --- BAB 6 ---
  b.addChapter(
    '6',
    'Aset Operasional & Jadwal Maintenance',
    'Berbeda dari daftar Fixed Assets pembukuan di ERP, modul Aset & Maintenance digunakan oleh tim operasional/GA/teknisi untuk melacak kondisi fisik peralatan, penanggung jawab (PIC), dan jadwal perawatan berkala.'
  );

  b.addSubHeading('6.1 Langkah Mengelola Aset & Jadwal Servis');
  b.addNumberedSteps([
    'Buka menu Aset & Maintenance. Gunakan tab Inventaris Aset untuk menambah aset baru (kode aset, nama, kategori, lokasi, divisi, PIC, kondisi, tanggal perolehan).',
    'Buka tab Jadwal Maintenance untuk menambahkan rencana servis berkala (judul servis, aset terkait, interval/tanggal jatuh tempo, estimasi biaya, teknisi/vendor, dan prioritas).',
    'Jadwal yang mendekati atau melewati jatuh tempo otomatis menaikkan badge peringatan pada menu Aset di sidebar dan Dashboard Eksekutif.',
    'Setelah servis selesai dikerjakan, klik tombol Selesaikan / Update Status, masukkan catatan hasil servis, lalu simpan.',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Simpan Aset Baru / Edit Aset',
        'Menyimpan atau memperbarui data aset di database Firestore. Aset langsung muncul di Pencarian Global (Ctrl+K), KPI Dashboard, dan dapat ditanyakan ke Tanya AI.',
      ],
      [
        'Simpan Jadwal Maintenance / Tandai Selesai',
        'Memperbarui status jadwal perawatan di database, menghitung ulang jumlah maintenance mendesak (urgent badge) di sidebar & Dashboard, serta memperbarui konteks Tanya AI.',
      ],
      [
        'Kirim Pengingat Jadwal Servis',
        'Membuka draft pengingat di Pusat Notifikasi dengan judul dan rincian aset yang sudah terisi otomatis.',
      ],
      [
        'Hapus Aset / Hapus Jadwal',
        'Menghapus catatan secara permanen dari database setelah konfirmasi. Pastikan tidak salah hapus karena tidak dapat dibatalkan.',
      ],
    ],
    { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
    'Tabel 6.1 - Dampak Aksi pada Aset & Maintenance'
  );

  // --- BAB 7 ---
  b.addChapter(
    '7',
    'Repositori SOP & Siklus Hidup Dokumen',
    'Repositori SOP adalah pusat dokumentasi standar operasional perusahaan yang menjadi sumber kebenaran utama (knowledge base) bagi seluruh karyawan dan mesin Tanya AI.'
  );

  b.addSubHeading('7.1 Membaca, Membuat & Mengelola Versi SOP');
  b.addNumberedSteps([
    'Gunakan filter Divisi, Departemen, Status (Draft, Review, Disetujui, Arsip), atau kotak pencarian untuk menemukan dokumen SOP.',
    'Klik kartu dokumen untuk membuka tampilan baca lengkap (Detail Modal) termasuk daftar pasal, tanggal efektif, PIC, dan riwayat revisi.',
    'Untuk membuat SOP baru, klik tombol "Buat SOP Baru" (hanya tampil bagi Role yang memiliki izin Insert/Update pada menu Kelola SOP).',
    'Isi Nomor Dokumen (mis. SOP-FIN-001), Judul, Divisi, Departemen, Status, Ringkasan, serta susun Pasal/Langkah Kerja (Heading + Isi).',
    'Sebelum mengubah status menjadi "Disetujui", gunakan fitur "Cek Konflik AI" untuk mendeteksi apakah ada pasal yang bertentangan dengan SOP aktif lainnya.',
    'Anda juga dapat meminta AI melakukan revisi otomatis berdasarkan umpan balik lapangan melalui tombol Revisi AI di modal detail SOP.',
  ]);

  b.addCallout(
    'DAMPAK KRUSIAL STATUS SOP TERHADAP TANYA AI',
    [
      'Hanya dokumen SOP berstatus "Disetujui" yang menjadi rujukan resmi utama jawaban Tanya AI kepada seluruh karyawan.',
      'Saat Anda menekan Simpan dengan status "Disetujui", sistem otomatis menjalankan proses indexing/embedding ulang potongan pasal (logical chunks) agar Tanya AI langsung menguasai isi SOP terbaru dalam hitungan detik.',
      'Mengubah SOP menjadi "Arsip" akan mengeluarkannya dari hasil pencarian aktif karyawan namun tetap menyimpan jejak sejarahnya.',
    ],
    'warning'
  );

  b.addTable(
    ['Aksi / Tombol', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Simpan sebagai Draft / Review',
        'Menyimpan dokumen ke database tanpa memublikasikannya sebagai pedoman resmi final. Cocok untuk penyusunan atau peninjauan manajer.',
      ],
      [
        'Simpan & Setujui (Status: Disetujui)',
        'Memublikasikan SOP secara resmi, menaikkan angka KPI "SOP Disetujui" di Dashboard, memperbarui versi & log revisi, serta mengindeks ulang vektor AI agar langsung dijawab di Tanya AI.',
      ],
      [
        'Cek Konflik Pre-Publish AI',
        'Membandingkan draf pasal terhadap seluruh SOP aktif menggunakan AI (read-only, belum menyimpan) dan menampilkan daftar potensi tumpang tindih atau kontradiksi aturan.',
      ],
      [
        'Arsipkan / Hapus SOP',
        'Arsipkan memindahkan dokumen ke status Arsip (aman untuk audit). Hapus menghilangkan dokumen permanen dari database dan indeks pencarian AI.',
      ],
    ],
    { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
    'Tabel 7.1 - Dampak Aksi pada Repositori SOP'
  );

  // --- BAB 8 ---
  b.addChapter(
    '8',
    'SOP-to-ERP Live Compliance Guard (Audit Kepatuhan Otomatis)',
    'Fitur unggulan NARA AI yang menghubungkan teks SOP secara langsung dengan transaksi live di ERP. Sistem secara otomatis mendeteksi transaksi Penjualan, Pembelian, maupun Stok Gudang yang melanggar batas SLA atau ketentuan SOP perusahaan.',
    true
  );

  b.addSubHeading('8.1 Membaca Dashboard Kepatuhan & Menindaklanjuti Pelanggaran');
  b.addBullets([
    '4 KPI Utama: Skor Kepatuhan Keseluruhan (%), Pelanggaran Aktif (beserta jumlah Kritis), Total Eksposur Terdampak (Rupiah), dan Aturan SOP Aktif.',
    'Kartu Domain (Penjualan, Pembelian, Gudang): Klik kartu domain mana saja untuk langsung menyaring daftar pelanggaran pada domain tersebut. Domain yang tidak diizinkan oleh Role akun Anda otomatis dikunci di server.',
    'Tab Pelanggaran Aktif (Live): Menampilkan nomor dokumen ERP, pihak/item, pasal SOP yang dilanggar, nilai eksposur Rupiah, dan besaran deviasi SLA (misalnya "+16 hari di atas batas").',
    'Tindakan 1-Klik pada Setiap Baris Pelanggaran: (1) Klik Nomor Dokumen ERP untuk membuka rincian dokumen ERP; (2) Klik Nomor SOP untuk membaca pasal SOP resminya; (3) Klik "Tanya AI" untuk meminta AI menyusun langkah remediasi & draf teguran/follow-up; (4) Klik "Ekspor CSV" untuk mengunduh laporan audit ke Excel.',
  ]);

  b.addSubHeading('8.2 Mengelola Aturan & Ekstraksi Otomatis dari SOP (AI Extractor)');
  b.addNumberedSteps([
    'Buka tab "Matriks Aturan SOP" untuk melihat seluruh aturan yang aktif (tersedia 8 aturan standar siap pakai meliputi SLA DO->SI, Piutang Overdue, Eksposur Piutang Customer, SLA SO->DO, SLA GRN->RI, Hutang Overdue, PO Menggantung, serta Stok Kosong/Safety Stock).',
    'Untuk menambah aturan manual, klik "Tambah Aturan", pilih Jenis Metrik ERP (9 pilihan metrik), isi ambang batas (hari / Rupiah / unit), tingkat keparahan (Kritis / Peringatan / Info), dan tautkan langsung ke dokumen SOP di Repositori.',
    'Untuk menggunakan AI Extractor: klik "Ekstrak dari SOP (AI)", pilih dokumen SOP dari daftar, lalu klik "Analisis Pasal SOP dengan AI". AI akan membaca seluruh isi pasal SOP dan mengusulkan draf aturan ERP lengkap dengan kutipan pasalnya.',
    'Centang aturan yang ingin diterapkan, periksa ambang batasnya, lalu klik "Impor Aturan Terpilih". Sistem langsung menyimpan dan mengevaluasi transaksi ERP terhadap aturan baru tersebut.',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Simpan Aturan Baru / Edit Aturan',
        'Menyimpan konfigurasi aturan secara permanen di server (data/compliance-rules.json) dengan validasi ketat, lalu segera menghitung ulang Skor Kepatuhan dan daftar pelanggaran ERP secara live.',
      ],
      [
        'Toggle Switch Aktif / Nonaktif Aturan',
        'Mengaktifkan atau menjeda evaluasi aturan tertentu secara instan tanpa menghapus konfigurasinya. Skor kepatuhan dan angka badge sidebar langsung diperbarui.',
      ],
      [
        'Impor Aturan Terpilih (AI Extractor)',
        'Menambahkan seluruh draf aturan hasil ekstraksi AI yang dicentang ke dalam daftar aturan aktif dan langsung mengaudit transaksi ERP.',
      ],
      [
        'Reset ke Aturan Bawaan (Default)',
        'Menghapus semua perubahan aturan kustom dan mengembalikan 8 aturan kepatuhan standar perusahaan. Gunakan hanya jika ingin memulai ulang konfigurasi.',
      ],
      [
        'Hapus Aturan',
        'Menghapus aturan tersebut secara permanen dari mesin audit. Transaksi ERP asli tidak berubah sama sekali.',
      ],
    ],
    { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
    'Tabel 8.1 - Dampak Aksi pada SOP-to-ERP Live Compliance Guard'
  );

  // --- BAB 9 ---
  b.addChapter(
    '9',
    'Meetings & Notulen Rapat',
    'Mengelola penjadwalan rapat internal, pengingat otomatis sebelum rapat dimulai, dokumentasi notulen, serta konversi langsung hasil rapat menjadi dokumen SOP.'
  );

  b.addBullets([
    'Jadwal & Banner Pengingat: Rapat berstatus "Terjadwal" otomatis memunculkan banner pengingat di bagian atas layar seluruh peserta menjelang waktu mulai rapat.',
    'Notulen & Action Items: Catat poin keputusan rapat, penanggung jawab tindak lanjut, dan tenggat waktu pada halaman detail rapat.',
    'Konversi Notulen ke SOP (1-Klik): Klik tombol "Ubah Notulen jadi SOP" untuk mengirim isi keputusan rapat langsung ke AI Studio agar disusun menjadi draf SOP baru.',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Simpan Jadwal Meeting / Edit Meeting',
        'Menyimpan jadwal di database, memperbarui KPI "Jadwal Meeting" di Dashboard, dan mengaktifkan pemicu Banner Pengingat Global saat waktu rapat mendekat.',
      ],
      [
        'Simpan Notulen & Keputusan',
        'Memperbarui catatan resmi rapat di database sehingga seluruh peserta di divisi terkait dapat membacanya.',
      ],
      [
        'Ubah Notulen jadi SOP',
        'Membuka halaman Import & AI Studio dengan teks notulen sudah terisi otomatis (belum menyimpan SOP sebelum Anda meninjau dan klik Simpan di Repositori).',
      ],
      [
        'Hapus Meeting',
        'Menghapus jadwal dan notulen rapat secara permanen dari database.',
      ],
    ],
    { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
    'Tabel 9.1 - Dampak Aksi pada Modul Meetings & Notulen'
  );

  // --- BAB 10 ---
  b.addChapter(
    '10',
    'Import & AI Studio (Pembuatan SOP Cepat)',
    'Modul khusus bagi Admin Divisi dan Super Admin untuk mempercepat digitalisasi dokumen SOP lama (PDF/DOCX/XLSX) maupun menyusun SOP baru dari hasil wawancara staf berpengalaman.'
  );

  b.addBullets([
    'Impor Dokumen (PDF / DOCX / XLSX): Unggah file SOP lama dari komputer Anda. Server mengekstrak teksnya (termasuk dukungan ringkasan visual untuk PDF scan) dan AI menata ulang isinya menjadi judul, ringkasan, serta pasal-pasal bernomor rapi.',
    'AI SOP Writer: Ketik topik, ruang lingkup, atau poin kasar prosedur, lalu biarkan AI menyusun draf SOP lengkap berstandar perusahaan.',
    'Wawancara Serah Terima (Handover Interview): Mode tanya-jawab interaktif di mana AI mewawancarai staf yang akan pindah/resign untuk menggali langkah kerja sehari-hari, lalu mengonversinya menjadi dokumen SOP terdokumentasi.',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Unggah File & Proses AI (Generate Draft)',
        'File dibaca di memori server lalu AI menghasilkan draf terstruktur di layar pratinjau. Belum masuk ke Repositori SOP sebelum Anda meninjau dan menyimpannya.',
      ],
      [
        'Simpan ke Repositori SOP',
        'Membuka form editor SOP atau menyimpan dokumen baru ke database Repositori SOP (status Draft / Disetujui sesuai pilihan Anda). Jika Disetujui, langsung terindeks ke Tanya AI.',
      ],
    ],
    { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
    'Tabel 10.1 - Dampak Aksi pada Import & AI Studio'
  );

  // --- BAB 11 ---
  b.addChapter(
    '11',
    'Admin Console, Manajemen User Login & User Role (RBAC)',
    'Tiga modul administrasi ini hanya dapat diakses oleh Administrator / Super Admin untuk menjaga tata kelola organisasi, keamanan akses, dan kualitas pengetahuan perusahaan.'
  );

  b.addSubHeading('11.1 Admin Console');
  b.addBullets([
    'Analitik & Deteksi Celah SOP (Knowledge Gap): Melihat daftar pertanyaan karyawan di Tanya AI yang belum memiliki dokumen SOP pendukung atau tingkat keyakinannya rendah, sehingga manajemen tahu SOP mana yang perlu segera dibuat.',
    'Struktur Organisasi: Menambah, mengubah, atau menghapus daftar Divisi dan Departemen perusahaan.',
    'Audit Log Sistem: Memantau jejak aktivitas penting pengguna dan perubahan hak akses.',
  ]);

  b.addSubHeading('11.2 Manajemen User Login & User Role (Matriks 8 Hak Akses)');
  b.addBullets([
    'Form User Login: Mengelola seluruh akun pengguna (Nama Lengkap, Username, Email, Divisi, Role, Status Aktif/Nonaktif, dan Reset Kata Sandi).',
    'Form User Role: Mengatur matriks izin secara sangat terperinci di 5 tab modul dengan 8 jenis hak akses: Favorit, Select/View (melihat menu), Insert (menambah data), Update/Draft (mengedit), Delete (menghapus), Data (akses rincian data), Approve (menyetujui dokumen), dan Notifikasi (menerima pemicu notifikasi pending ERP).',
    'Proteksi Khusus Akun "administrator": Pengaturan Koneksi Database ERP dan tombol pindah Mode Live / Demo terkunci ketat secara eksklusif hanya untuk username "administrator" demi keamanan produksi.',
  ]);

  b.addTable(
    ['Aksi / Tombol', 'Lokasi', 'Dampak Saat Klik Simpan / Eksekusi'],
    [
      [
        'Simpan User Login Baru',
        'User Login',
        'Membuat akun baru di server RBAC (data/rbac-store.json) dengan password ter-hash (scrypt). Pengguna langsung bisa login menggunakan username/email dan sandi tersebut.',
      ],
      [
        'Edit User / Ubah Role / Nonaktifkan Akun',
        'User Login',
        'Perubahan Role langsung mengubah daftar menu dan data ERP yang boleh dilihat pengguna. Menonaktifkan akun segera menolak sesi login pengguna tersebut (HTTP 401/403).',
      ],
      [
        'Reset Kata Sandi User',
        'User Login',
        'Mengganti hash sandi akun pengguna secara instan. Informasikan sandi sementara ke pengguna agar segera diganti melalui menu Profil.',
      ],
      [
        'Simpan Matriks User Role',
        'User Role',
        'BERDAMPAK GLOBAL PADA ROLE TERSEBUT: Seluruh pengguna yang memakai Role ini otomatis menerima perubahan izin pada Sidebar, API Server, Compliance Guard, Notifikasi Pending, serta batas data yang boleh dijawab oleh Tanya AI.',
      ],
      [
        'Simpan Divisi / Departemen',
        'Admin Console',
        'Memperbarui pilihan dropdown Divisi/Departemen di seluruh modul (SOP, User Login, Aset, Meeting).',
      ],
    ],
    { 0: { cellWidth: 42, fontStyle: 'bold' }, 1: { cellWidth: 28 }, 2: { cellWidth: 'auto' } },
    'Tabel 11.1 - Dampak Aksi pada Modul Administrasi & RBAC'
  );

  // --- BAB 12 ---
  b.addChapter(
    '12',
    'Pemecahan Masalah Cepat (Troubleshooting Pengguna)',
    'Gunakan tabel panduan cepat berikut apabila menemui kendala saat mengoperasikan sistem sehari-hari.'
  );

  b.addTable(
    ['Gejala / Kendala', 'Penyebab Umum', 'Solusi Cepat'],
    [
      [
        'Menu tertentu (mis. Finance / Admin) tidak muncul',
        'Role akun belum diberi centang "Select / View" untuk menu tersebut.',
        'Hubungi Super Admin untuk memeriksa matriks Role di menu User Role.',
      ],
      [
        'Tanya AI tidak menjawab data keuangan / stok tertentu',
        'Filter keamanan AI RBAC menyaring data di luar hak akses Role akun Anda.',
        'Pastikan Role Anda memiliki akses ke modul ERP terkait dan izin Ask AI -> Tanya Data Live ERP.',
      ],
      [
        'SOP baru dibuat tapi belum muncul di jawaban Tanya AI',
        'Status SOP masih "Draft" atau "Review" (belum "Disetujui").',
        'Buka SOP di Repositori, ubah status menjadi "Disetujui", lalu klik Simpan agar AI mengindeks isinya.',
      ],
      [
        'Angka Omzet di Dashboard berbeda dengan ERP Live',
        'Dashboard default menampilkan periode "Bulan Ini", sedangkan ERP Live default menampilkan ">= Mar 2026".',
        'Klik tombol ">= Mar 2026" di kanan atas kartu Ringkasan ERP Live Dashboard untuk melihat total kumulatif yang persis sama.',
      ],
      [
        'Data ERP Live tidak muncul / pesan koneksi gagal',
        'Server ERP kantor offline, bridge terhenti, atau jaringan tunnel terputus.',
        'Klik Refresh. Jika tetap gagal, hubungi IT / Administrator untuk mengecek service ERP Bridge & koneksi database.',
      ],
      [
        'Sesi login berakhir sendiri',
        'Token sesi habis masa berlaku atau akun dinonaktifkan admin.',
        'Login kembali dengan username dan kata sandi Anda. Jika ditolak, konfirmasi status akun ke Admin.',
      ],
    ],
    { 0: { cellWidth: 44, fontStyle: 'bold' }, 1: { cellWidth: 50 }, 2: { cellWidth: 'auto' } },
    'Tabel 12.1 - Panduan Troubleshooting Pengguna'
  );

  b.applyHeadersAndFooters();
  return b.doc;
}

// ============================================================================
// BOOK 2: PANDUAN SETUP AWAL CUSTOMER BARU & DEPLOYMENT VPS (LINUX & WINDOWS)
// ============================================================================

export async function buildDeploymentManualPdfDoc(): Promise<jsPDF> {
  const b = await createBookBuilder('Panduan Setup Customer Baru & Deployment VPS (Linux & Windows)');
  const todayStr = getFormattedDateId();

  b.addCoverPage({
    badge: 'PANDUAN IMPLEMENTASI & INFRASTRUKTUR (TECHNICAL DEPLOYMENT GUIDE)',
    title: 'Panduan Setup Awal Customer Baru & Deployment VPS (Linux & Windows)',
    subtitle:
      'Standar operasional teknis dari Hari 0 hingga Go-Live untuk instalasi NARA AI bagi setiap customer baru: persiapan Cloud/Firebase, koneksi ERP (Bridge/Direct/Accurate), deployment lengkap VPS Linux Ubuntu vs VPS Windows Server, isolasi Multi-Client, Backup, dan Checklist UAT.',
    version: 'v2.4 (Production Ready)',
    audience: 'Tim Implementasi, DevOps & IT Admin',
    preparedDate: todayStr,
    highlights: [
      'Alur onboarding customer baru end-to-end (Tahap 1 s.d. Go-Live) tanpa ada konfigurasi penting yang terlewat.',
      'Panduan instalasi lengkap & perintah siap pakai untuk VPS Linux (Ubuntu 22.04/24.04 + PM2 + Nginx + SSL Certbot).',
      'Panduan instalasi lengkap untuk VPS Windows Server (2022/2025 + Node.js + NSSM Service + Caddy/IIS + SSL HTTPS).',
      'Arsitektur Multi-Client (1 VPS untuk 3-5+ customer) dengan isolasi data, port, domain, dan backup harian otomatis.',
    ],
    tocItems: [
      { chapter: 'Bab 1', title: 'Checklist Pra-Implementasi & Spesifikasi VPS', scope: 'Data wajib customer, sizing VPS, Linux vs Windows' },
      { chapter: 'Bab 2', title: 'Tahap 1: Persiapan Firebase, AI Key & Secret', scope: 'Firebase project per client, Firestore rules, secret key' },
      { chapter: 'Bab 3', title: 'Tahap 2: Koneksi Database ERP Customer', scope: 'Jalur A Bridge+Tunnel, Jalur B MySQL Direct, Jalur C Accurate' },
      { chapter: 'Bab 4', title: 'Tahap 3: Deployment di VPS LINUX (Ubuntu)', scope: 'Hardening, Node 22, .env, Build, PM2, Nginx SSE & Certbot SSL' },
      { chapter: 'Bab 5', title: 'Tahap 4: Deployment di VPS WINDOWS SERVER', scope: 'Firewall, Node 22, NSSM Service, Caddy/IIS SSE & SSL' },
      { chapter: 'Bab 6', title: 'Tahap 5: Onboarding Aplikasi Hari 1 Customer', scope: 'Login administrator, Live ERP, Divisi, Role, User, SOP & Guard' },
      { chapter: 'Bab 7', title: 'Multi-Client, Backup, Update & Checklist Go-Live', scope: 'Isolasi multi-tenant, jadwal backup, prosedur update, UAT' },
    ],
  });

  // --- BAB 1 ---
  b.addChapter(
    '1',
    'Checklist Pra-Implementasi & Spesifikasi Server VPS',
    'Sebelum menyentuh server, kumpulkan seluruh informasi dan kredensial dari customer baru agar proses instalasi berjalan mulus dalam 1-2 jam kerja tanpa bolak-balik.'
  );

  b.addTable(
    ['No', 'Item Kebutuhan Customer', 'Detail yang Harus Disiapkan Sebelum Instalasi'],
    [
      ['1', 'Domain / Subdomain', 'Contoh: nara.namacustomer.co.id (A Record DNS diarahkan ke IP Publik VPS).'],
      ['2', 'Sumber Data ERP', 'Pilih 1 jalur: (A) MySQL Lokal + ERP Bridge + Cloudflare Tunnel, (B) MySQL Direct TCP (host/port/user/pass read-only), atau (C) Accurate Online (Token + DB ID + Signature Secret).'],
      ['3', 'Firebase Project', 'Disarankan 1 Firebase Project terpisah per customer (Authentication + Firestore Database) agar dokumen SOP/Aset/Meeting terisolasi penuh.'],
      ['4', 'Gemini API Key', 'API Key Gemini aktif (disarankan project/billing terpisah atau kuota terpantau per customer).'],
      ['5', 'Email & WhatsApp (Opsional)', 'Kredensial SMTP kantor / Resend API Key untuk Email, dan Fonnte Token / Meta WhatsApp Cloud API untuk notifikasi otomatis.'],
      ['6', 'Data Awal Organisasi', 'Daftar Divisi, Departemen, Daftar Nama + Email/Username Karyawan beserta Jabatan/Role, dan file SOP awal (PDF/DOCX).'],
    ],
    { 0: { cellWidth: 10 }, 1: { cellWidth: 44, fontStyle: 'bold' }, 2: { cellWidth: 'auto' } },
    'Tabel 1.1 - Checklist Data Wajib Customer Baru'
  );

  b.addSubHeading('1.1 Rekomendasi Spesifikasi VPS & Perbandingan Linux vs Windows');
  b.addTable(
    ['Aspek', 'VPS Linux (Ubuntu 24.04 LTS) - REKOMENDASI', 'VPS Windows Server (2022 / 2025)'],
    [
      ['Konsumsi RAM OS', 'Sangat hemat (~300-500 MB RAM untuk OS).', 'Lebih berat (~1.5-2.5 GB RAM hanya untuk OS & GUI).'],
      ['Spesifikasi 1 Client', '2 vCPU, 2-4 GB RAM, 40 GB SSD.', '2 vCPU, 4 GB RAM, 60 GB SSD.'],
      ['Spesifikasi 3-5 Client', '4 vCPU, 8 GB RAM, 80-120 GB NVMe SSD.', '4 vCPU, 12-16 GB RAM, 120 GB SSD.'],
      ['Biaya Lisensi OS', 'Gratis (Rp 0 biaya lisensi OS).', 'Ada biaya lisensi Windows Server (~Rp 200rb-500rb/bln ekstra).'],
      ['Reverse Proxy & SSL', 'Nginx + Certbot Let\'s Encrypt otomatis (sangat stabil untuk SSE Streaming).', 'Caddy (paling mudah, auto HTTPS) atau IIS + ARR + win-acme.'],
      ['Process Manager', 'PM2 bawaan ekosistem Node.js (auto-restart, log rotation, zero-downtime).', 'NSSM (Non-Sucking Service Manager) atau PM2 Windows Service.'],
      ['Kapan Dipilih?', 'Standar utama untuk hampir semua deployment & multi-client.', 'Pilih hanya jika tim IT customer hanya terbiasa GUI Windows / sudah punya VPS Windows eksisting.'],
    ],
    { 0: { cellWidth: 32, fontStyle: 'bold' }, 1: { cellWidth: 74 }, 2: { cellWidth: 'auto' } },
    'Tabel 1.2 - Perbandingan VPS Linux vs Windows Server untuk NARA AI'
  );

  // --- BAB 2 ---
  b.addChapter(
    '2',
    'Tahap 1: Persiapan Firebase, Gemini API Key & Security Secrets',
    'Lakukan langkah ini terlebih dahulu untuk setiap customer baru agar identitas keamanan dan database dokumen (SOP, Aset, Meeting, Pinned Charts, Notifikasi) terisolasi sepenuhnya antar customer.'
  );

  b.addNumberedSteps([
    'Buat Firebase Project baru di console.firebase.google.com (misal: nara-pt-maju). Aktifkan Authentication (Email/Password) dan Cloud Firestore (pilih region asia-southeast2 Jakarta atau asia-southeast1 Singapore).',
    'Daftarkan Web App di Firebase Project Settings -> salin konfigurasi ke file firebase-applet-config.json di folder instalasi customer.',
    'Deploy file firestore.rules yang ada di repositori ke Firebase Project customer (menggunakan Firebase CLI: firebase deploy --only firestore:rules).',
    'Siapkan GEMINI_API_KEY dari Google AI Studio (aistudio.google.com) dengan billing aktif agar tidak terkena batas kuota gratis saat digunakan banyak karyawan.',
    'Buat kunci sesi acak 32+ karakter untuk RBAC_SESSION_SECRET (perintah cepat: openssl rand -hex 32 atau node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"). WAJIB berbeda untuk setiap customer!',
    'Tentukan kata sandi awal yang kuat (minimal 12 karakter kombinasi huruf/angka/simbol) untuk ADMIN_DEFAULT_PASSWORD (akun admin) dan ADMINISTRATOR_PASSWORD (akun eksklusif administrator).',
  ]);

  b.addCallout(
    'PERINGATAN KEAMANAN SECRET',
    [
      'JANGAN PERNAH menggunakan RBAC_SESSION_SECRET, GEMINI_API_KEY, atau password administrator yang sama antar customer.',
      'File .env hanya disimpan di server (chmod 600 di Linux) dan dilarang keras di-commit ke repositori Git.',
    ],
    'warning'
  );

  // --- BAB 3 ---
  b.addChapter(
    '3',
    'Tahap 2: Menyiapkan Koneksi ERP Customer (3 Jalur Integrasi)',
    'Pilih salah satu dari 3 jalur integrasi ERP berikut sesuai infrastruktur database ERP milik customer. Semua jalur menggunakan akses READ-ONLY (SELECT) untuk menjamin keamanan penuh data akuntansi customer.'
  );

  b.addSubHeading('3.1 Jalur A (PALING DIREKOMENDASIKAN): MySQL Lokal Kantor + ERP Bridge + Cloudflare Tunnel');
  b.addParagraph(
    'Cocok jika server MySQL ERP berada di jaringan LAN kantor customer dan tidak memiliki IP Publik statis (atau tidak boleh membuka port 3306 ke internet).'
  );
  b.addNumberedSteps([
    'Buat user MySQL khusus read-only di server ERP kantor customer (hanya hak SELECT):',
  ]);
  b.addCodeBlock('SQL - Membuat User MySQL Read-Only di Server ERP Customer', [
    "CREATE USER 'nara_readonly'@'localhost' IDENTIFIED BY 'GantiPasswordKuat#2026';",
    "GRANT SELECT ON nama_database_erp.* TO 'nara_readonly'@'localhost';",
    'FLUSH PRIVILEGES;',
  ]);
  b.addNumberedSteps(
    [
      'Unduh skrip erp-mysql-bridge.mjs (tersedia di menu ERP Live ketika login sebagai administrator), simpan di PC/Server lokal yang satu LAN dengan MySQL ERP.',
      'Isi konfigurasi MySQL read-only dan BRIDGE_TOKEN rahasia (32+ karakter) pada file konfigurasi/env bridge, lalu jalankan dengan Node.js / PM2 / NSSM di port lokal (misal 4050).',
      'Pasang Cloudflare Tunnel (cloudflared) di PC/Server tersebut untuk mengekspos http://localhost:4050 ke subdomain aman HTTPS (misal https://bridge-clientA.domainanda.com) TANPA membuka port router kantor.',
      'Di file .env VPS NARA AI customer, isi: ERP_PROVIDER="mysql", ERP_BRIDGE_URL="https://bridge-clientA.domainanda.com", dan ERP_BRIDGE_TOKEN="token_rahasia_bridge".',
    ],
    2
  );

  b.addSubHeading('3.2 Jalur B: Koneksi Langsung MySQL Direct TCP (VPS / IP Publik / VPN)');
  b.addBullets([
    'Buat user MySQL read-only (SELECT only) yang hanya mengizinkan koneksi dari IP Publik VPS NARA AI (misal: \'nara_readonly\'@\'IP_VPS_ANDA\').',
    'Aktifkan enkripsi SSL/TLS jika melewati jaringan publik (ERP_MYSQL_SSL="true").',
    'Isi ERP_PROVIDER="mysql", ERP_MYSQL_HOST, ERP_MYSQL_PORT (3306), ERP_MYSQL_DATABASE, ERP_MYSQL_USER, dan ERP_MYSQL_PASSWORD di file .env VPS.',
  ]);

  b.addSubHeading('3.3 Jalur C: Accurate Online REST API');
  b.addBullets([
    'Di akun Accurate Online customer, buat API Token / OAuth Access Token beserta Signature Secret dan catat Database ID (ACCURATE_DB_ID).',
    'Isi di .env VPS: ERP_PROVIDER="accurate", ACCURATE_ACCESS_TOKEN, ACCURATE_DB_ID, dan ACCURATE_SIGNATURE_SECRET.',
  ]);

  // --- BAB 4 ---
  b.addChapter(
    '4',
    'Tahap 3: Instalasi & Deployment di VPS LINUX (Ubuntu 22.04 / 24.04 LTS)',
    'Ikuti urutan langkah berikut secara persis untuk membangun server produksi Linux yang cepat, aman, hemat RAM, dan mendukung multi-client.',
    true
  );

  b.addSubHeading('4.1 Persiapan OS, Timezone & Firewall (UFW)');
  b.addCodeBlock('Bash (Ubuntu) - Update OS, Timezone WIB & Firewall', [
    'sudo apt update && sudo apt upgrade -y',
    'sudo timedatectl set-timezone Asia/Jakarta',
    'sudo apt install -y curl git build-essential nginx certbot python3-certbot-nginx ufw fail2ban',
    '',
    '# Aktifkan Firewall: HANYA buka SSH (22), HTTP (80), dan HTTPS (443)',
    'sudo ufw allow OpenSSH',
    "sudo ufw allow 'Nginx Full'",
    'sudo ufw enable',
    'sudo ufw status',
  ]);

  b.addSubHeading('4.2 Instalasi Node.js 22 LTS & PM2 Process Manager');
  b.addCodeBlock('Bash (Ubuntu) - Install Node.js 22 LTS & PM2', [
    'curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -',
    'sudo apt install -y nodejs',
    'node -v   # Pastikan v22.x atau lebih baru (wajib untuk node:sqlite bawaan)',
    'npm -v',
    'sudo npm install -g pm2',
  ]);

  b.addSubHeading('4.3 Struktur Folder, Clone Aplikasi, Konfigurasi .env & Build');
  b.addParagraph(
    'Gunakan nama folder, DATA_DIR, dan PORT unik untuk setiap customer (contoh: clientA menggunakan port 3001, clientB port 3002, dst.).'
  );
  b.addCodeBlock('Bash (Ubuntu) - Setup Folder Customer Baru & Build', [
    'sudo mkdir -p /var/www/nara-clientA /var/data/nara-clientA',
    'sudo chown -R $USER:$USER /var/www/nara-clientA /var/data/nara-clientA',
    '',
    'cd /var/www/nara-clientA',
    'git clone <URL_REPO_PRIVATE_NARA_AI> .',
    'npm ci',
    '',
    '# Salin template env dan isi kredensial khusus Customer A',
    'cp .env.example .env',
    'nano .env',
    'chmod 600 .env',
    '',
    '# Pastikan firebase-applet-config.json sudah diisi config Firebase Customer A',
    'npm run build',
  ]);

  b.addCodeBlock('Contoh Isi File .env Produksi (Customer A)', [
    'NODE_ENV=production',
    'PORT=3001',
    'APP_URL="https://nara.clienta.co.id"',
    'DATA_DIR="/var/data/nara-clientA"',
    'GEMINI_API_KEY="AIzaSy...KEY_CUSTOMER_A"',
    'RBAC_SESSION_SECRET="hasil_openssl_rand_hex_32_unik_clientA"',
    'ADMIN_DEFAULT_PASSWORD="AdminClientA#2026Strong!"',
    'ADMINISTRATOR_PASSWORD="SuperRootClientA#2026Strong!"',
    '',
    '# Pilih jalur ERP (Contoh Jalur A: Bridge + Cloudflare Tunnel)',
    'ERP_PROVIDER="mysql"',
    'ERP_BRIDGE_URL="https://bridge-clienta.domainanda.com"',
    'ERP_BRIDGE_TOKEN="token_bridge_rahasia_clientA"',
    '',
    '# Opsional: Notifikasi Email & WhatsApp',
    'SMTP_HOST="smtp.gmail.com"',
    'SMTP_PORT="587"',
    'SMTP_SECURE="false"',
    'SMTP_USER="notif@clienta.co.id"',
    'SMTP_PASS="app_password_smtp"',
    'SMTP_FROM="NARA AI Notification <notif@clienta.co.id>"',
    'WHATSAPP_PROVIDER="fonnte"',
    'FONNTE_TOKEN="token_fonnte_clientA"',
  ]);

  b.addSubHeading('4.4 Menjalankan Service Permanen dengan PM2');
  b.addCodeBlock('Bash (Ubuntu) - Buat ecosystem.config.cjs & Aktifkan Auto-Start', [
    'cat << \'EOF\' > /var/www/nara-clientA/ecosystem.config.cjs',
    'module.exports = {',
    '  apps: [{',
    '    name: "nara-clientA",',
    '    cwd: "/var/www/nara-clientA",',
    '    script: "npx",',
    '    args: "tsx server.ts",',
    '    env: { NODE_ENV: "production", PORT: 3001 },',
    '    max_memory_restart: "900M",',
    '    time: true',
    '  }]',
    '};',
    'EOF',
    '',
    'pm2 start /var/www/nara-clientA/ecosystem.config.cjs',
    'pm2 save',
    'pm2 startup   # Jalankan perintah sudo yang ditampilkan PM2 agar auto-start saat reboot',
    'pm2 status',
    'curl -s http://127.0.0.1:3001/api/health',
  ]);

  b.addSubHeading('4.5 Konfigurasi Nginx Reverse Proxy (Wajib Support SSE Streaming) & SSL Gratis');
  b.addCodeBlock('Nginx Config - /etc/nginx/sites-available/nara-clientA', [
    'server {',
    '    listen 80;',
    '    server_name nara.clienta.co.id;',
    '    client_max_body_size 30M;',
    '',
    '    location / {',
    '        proxy_pass http://127.0.0.1:3001;',
    '        proxy_http_version 1.1;',
    '        proxy_set_header Host $host;',
    '        proxy_set_header X-Real-IP $remote_addr;',
    '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
    '        proxy_set_header X-Forwarded-Proto $scheme;',
    '        # WAJIB agar streaming jawaban Tanya AI (SSE) tidak tertahan/buffering:',
    '        proxy_buffering off;',
    '        proxy_cache off;',
    '        proxy_read_timeout 300s;',
    '    }',
    '}',
  ]);
  b.addCodeBlock('Bash (Ubuntu) - Aktifkan Site Nginx & Terbitkan SSL HTTPS Otomatis', [
    'sudo ln -s /etc/nginx/sites-available/nara-clientA /etc/nginx/sites-enabled/',
    'sudo nginx -t && sudo systemctl reload nginx',
    'sudo certbot --nginx -d nara.clienta.co.id --non-interactive --agree-tos -m it@perusahaan.co.id',
    'sudo certbot renew --dry-run   # Pastikan perpanjangan SSL otomatis berjalan',
  ]);

  // --- BAB 5 ---
  b.addChapter(
    '5',
    'Tahap 4: Instalasi & Deployment di VPS WINDOWS SERVER (2022 / 2025)',
    'Jika menggunakan VPS Windows Server, ikuti panduan ini. Aplikasi dijalankan sebagai Windows Service (NSSM) sehingga tetap menyala 24/7 meskipun sesi Remote Desktop (RDP) ditutup atau server di-restart.',
    true
  );

  b.addSubHeading('5.1 Instalasi Prasyarat di Windows Server');
  b.addNumberedSteps([
    'Login ke VPS Windows via Remote Desktop (RDP). Atur Timezone ke (UTC+07:00) Bangkok, Hanoi, Jakarta.',
    'Unduh & pasang Node.js 22 LTS (64-bit .msi) dari nodejs.org dan Git for Windows dari git-scm.com.',
    'Unduh NSSM (Non-Sucking Service Manager, nssm.exe 64-bit) dari nssm.cc dan simpan di C:\\Tools\\nssm\\nssm.exe.',
    'Untuk Reverse Proxy + SSL HTTPS otomatis, unduh Caddy (caddy.exe Windows amd64 dari caddyserver.com) dan simpan di C:\\Tools\\caddy\\caddy.exe. (Sangat direkomendasikan dibanding IIS karena otomatis menerbitkan & memperpanjang SSL Let\'s Encrypt serta langsung mendukung SSE streaming!).',
    'Buka Windows Defender Firewall with Advanced Security -> Inbound Rules -> izinkan TCP Port 80 (HTTP) dan Port 443 (HTTPS). JANGAN buka port 3001/3002 ke publik.',
  ]);

  b.addSubHeading('5.2 Clone, Konfigurasi .env & Build Aplikasi (PowerShell Administrator)');
  b.addCodeBlock('PowerShell (Admin) - Setup Folder Customer A & Build', [
    'New-Item -ItemType Directory -Force -Path C:\\Apps\\nara-clientA, C:\\Data\\nara-clientA, C:\\Logs\\nara-clientA',
    'cd C:\\Apps\\nara-clientA',
    'git clone <URL_REPO_PRIVATE_NARA_AI> .',
    'npm ci',
    'Copy-Item .env.example .env',
    'notepad .env',
    '# Pastikan di .env: PORT=3001, NODE_ENV=production, DATA_DIR="C:\\Data\\nara-clientA"',
    '# Pastikan juga firebase-applet-config.json sudah diisi config Firebase Customer A',
    'npm run build',
  ]);

  b.addSubHeading('5.3 Mendaftarkan Aplikasi sebagai Windows Service (NSSM)');
  b.addCodeBlock('PowerShell (Admin) - Pasang Windows Service via NSSM', [
    '# Temukan lokasi node.exe (biasanya C:\\Program Files\\nodejs\\node.exe)',
    'C:\\Tools\\nssm\\nssm.exe install NaraClientA "C:\\Program Files\\nodejs\\node.exe"',
    'C:\\Tools\\nssm\\nssm.exe set NaraClientA AppDirectory "C:\\Apps\\nara-clientA"',
    'C:\\Tools\\nssm\\nssm.exe set NaraClientA AppParameters "node_modules\\tsx\\dist\\cli.mjs server.ts"',
    'C:\\Tools\\nssm\\nssm.exe set NaraClientA AppEnvironmentExtra "NODE_ENV=production" "PORT=3001"',
    'C:\\Tools\\nssm\\nssm.exe set NaraClientA AppStdout "C:\\Logs\\nara-clientA\\stdout.log"',
    'C:\\Tools\\nssm\\nssm.exe set NaraClientA AppStderr "C:\\Logs\\nara-clientA\\stderr.log"',
    'C:\\Tools\\nssm\\nssm.exe set NaraClientA Start SERVICE_AUTO_START',
    '',
    'Start-Service NaraClientA',
    'Get-Service NaraClientA',
    'Invoke-RestMethod http://127.0.0.1:3001/api/health',
  ]);

  b.addSubHeading('5.4 Reverse Proxy + SSL HTTPS Otomatis dengan Caddy (atau Catatan IIS)');
  b.addCodeBlock('Caddyfile - C:\\Tools\\caddy\\Caddyfile (Auto SSL + Support SSE Streaming)', [
    'nara.clienta.co.id {',
    '    reverse_proxy 127.0.0.1:3001 {',
    '        flush_interval -1',
    '    }',
    '}',
    '',
    '# Untuk menambah Customer B di VPS Windows yang sama, cukup tambahkan blok:',
    '# nara.clientb.co.id {',
    '#     reverse_proxy 127.0.0.1:3002 {',
    '#         flush_interval -1',
    '#     }',
    '# }',
  ]);
  b.addCodeBlock('PowerShell (Admin) - Jalankan Caddy sebagai Windows Service', [
    'C:\\Tools\\nssm\\nssm.exe install CaddyProxy "C:\\Tools\\caddy\\caddy.exe"',
    'C:\\Tools\\nssm\\nssm.exe set CaddyProxy AppDirectory "C:\\Tools\\caddy"',
    'C:\\Tools\\nssm\\nssm.exe set CaddyProxy AppParameters "run --config C:\\Tools\\caddy\\Caddyfile"',
    'C:\\Tools\\nssm\\nssm.exe set CaddyProxy Start SERVICE_AUTO_START',
    'Start-Service CaddyProxy',
  ]);
  b.addCallout(
    'CATATAN JIKA PERUSAHAAN WAJIB MEMAKAI IIS (BUKAN CADDY)',
    [
      'Pasang IIS + modul URL Rewrite + Application Request Routing (ARR), aktifkan "Enable Proxy", buat rule Reverse Proxy ke http://127.0.0.1:3001, dan atur responseBufferLimit="0" pada handler agar streaming Tanya AI tidak terhenti.',
      'Gunakan win-acme (wacs.exe) untuk menerbitkan & memperpanjang sertifikat SSL Let\'s Encrypt otomatis pada binding HTTPS port 443 IIS.',
    ],
    'info'
  );

  // --- BAB 6 ---
  b.addChapter(
    '6',
    'Tahap 5: Onboarding & Konfigurasi Awal di Dalam Aplikasi (Hari 1 Customer)',
    'Setelah URL HTTPS customer (https://nara.clienta.co.id) aktif dan terbuka di browser, lakukan 7 langkah onboarding berikut secara berurutan sebelum menyerahkan akun ke karyawan customer.',
    true
  );

  b.addTable(
    ['Urutan', 'Langkah Onboarding', 'Menu & Detail Tindakan', 'Hasil / Verifikasi'],
    [
      [
        'Langkah 1',
        'Aktifkan Mode Live ERP & Tes Koneksi',
        'Login menggunakan akun eksklusif "administrator" (password sesuai .env). Buka ERP Live -> pastikan switcher berada di Mode Live (bukan Demo) -> klik Tes Koneksi ERP.',
        'Indikator koneksi ERP hijau; data Stok, Sales, Purchasing, dan Finance customer tampil akurat.',
      ],
      [
        'Langkah 2',
        'Atur Struktur Organisasi',
        'Buka Admin Console -> tab Struktur Organisasi. Tambahkan seluruh Divisi & Departemen sesuai bagan organisasi customer (hapus/edit data contoh jika tidak dipakai).',
        'Dropdown Divisi/Departemen siap dipakai di seluruh modul.',
      ],
      [
        'Langkah 3',
        'Kalibrasi Matriks User Role (RBAC)',
        'Buka menu User Role. Periksa role bawaan (ADM01, FIN01, PUR01, SAL01, WH01, STAFF) atau buat role khusus sesuai jabatan customer. Pastikan modul sensitif (Finance, AP, Gaji/Audit) hanya dibuka untuk role berwenang.',
        'Matriks 8 izin tersimpan rapi; tidak ada staf operasional yang bisa mengakses Neraca/Laba Rugi.',
      ],
      [
        'Langkah 4',
        'Buat Akun User Login Karyawan',
        'Buka menu User Login -> Tambah Pengguna untuk Direksi, Manajer, dan Staf. Nonaktifkan atau hapus akun demo bawaan (seperti rina.finance/andi.sales/siti.staff) agar lingkungan bersih!',
        'Setiap karyawan punya akun pribadi; akun demo sudah bersih/nonaktif.',
      ],
      [
        'Langkah 5',
        'Unggah & Publikasikan SOP Awal',
        'Buka Import & AI Studio -> unggah file SOP PDF/DOCX milik customer -> rapikan pasal -> simpan ke Repositori SOP dengan status "Disetujui".',
        'SOP terindeks di AI. Uji di Tanya AI untuk memastikan kutipan pasal muncul akurat.',
      ],
      [
        'Langkah 6',
        'Kalibrasi Compliance Guard & Gudang',
        'Buka Compliance Guard -> sesuaikan batas SLA hari/Rupiah pada 8 aturan bawaan atau gunakan "Ekstrak dari SOP (AI)". Buka ERP Live -> Inventory -> Pengaturan Gudang untuk atur safety stock.',
        'Skor kepatuhan mencerminkan aturan resmi customer.',
      ],
      [
        'Langkah 7',
        'Uji Notifikasi & Serah Terima Admin',
        'Buka Pusat Notifikasi -> kirim 1 pengingat uji coba ke akun Admin customer (cek In-App, Email, WA). Serahkan Buku Panduan Operasional (PDF) & akun "admin" (bukan "administrator") ke PIC customer.',
        'Customer siap Go-Live; pengaturan DB tetap aman terkunci di tangan tim implementasi ("administrator").',
      ],
    ],
    {
      0: { cellWidth: 18, fontStyle: 'bold', textColor: PALETTE.accentDark },
      1: { cellWidth: 34, fontStyle: 'bold' },
      2: { cellWidth: 74 },
      3: { cellWidth: 'auto' },
    },
    'Tabel 6.1 - Urutan Wajib Konfigurasi Awal Customer Baru'
  );

  // --- BAB 7 ---
  b.addChapter(
    '7',
    'Arsitektur Multi-Client, Backup Otomatis, Update & Checklist Go-Live',
    'Satu VPS berkapasitas memadai dapat melayani banyak customer secara bersamaan dengan keamanan isolasi penuh (Single-Tenant Instance per Customer) tanpa risiko kebocoran data lintas perusahaan.'
  );

  b.addSubHeading('7.1 Peta Isolasi Multi-Client pada 1 VPS');
  b.addTable(
    ['Komponen', 'Customer A', 'Customer B', 'Customer C'],
    [
      ['Subdomain HTTPS', 'nara.clienta.co.id', 'nara.clientb.co.id', 'nara.clientc.co.id'],
      ['Port Lokal Internal', '127.0.0.1:3001', '127.0.0.1:3002', '127.0.0.1:3003'],
      ['Folder Aplikasi', '/var/www/nara-clientA', '/var/www/nara-clientB', '/var/www/nara-clientC'],
      ['Folder Data (DATA_DIR)', '/var/data/nara-clientA', '/var/data/nara-clientB', '/var/data/nara-clientC'],
      ['PM2 / Service Name', 'nara-clientA', 'nara-clientB', 'nara-clientC'],
      ['Firebase & ERP DB', 'Terpisah 100%', 'Terpisah 100%', 'Terpisah 100%'],
    ],
    { 0: { cellWidth: 38, fontStyle: 'bold' } },
    'Tabel 7.1 - Isolasi Wajib Multi-Client pada 1 VPS'
  );

  b.addSubHeading('7.2 Backup Otomatis Harian & Prosedur Update Versi');
  b.addCodeBlock('Bash (Linux) - Contoh Skrip Backup Harian (Cron jam 02:00 WIB)', [
    '# Simpan di /usr/local/bin/backup-nara.sh lalu chmod +x',
    '#!/bin/bash',
    'STAMP=$(date +%Y%m%d)',
    'mkdir -p /var/backups/nara',
    'tar -czf /var/backups/nara/nara-data-$STAMP.tar.gz /var/data /var/www/nara-*/.env',
    '# Hapus arsip lokal lebih dari 14 hari (dan opsional sync ke Google Drive/S3 via rclone):',
    'find /var/backups/nara -type f -mtime +14 -delete',
    '# crontab -e -> tambahkan: 0 2 * * * /usr/local/bin/backup-nara.sh',
  ]);
  b.addCodeBlock('Prosedur Update Versi Aplikasi per Customer (Zero-Hassle)', [
    '# Linux (Ubuntu + PM2):',
    'cd /var/www/nara-clientA && git pull && npm ci && npm run build && pm2 restart nara-clientA',
    '',
    '# Windows Server (PowerShell Admin + NSSM):',
    'cd C:\\Apps\\nara-clientA; git pull; npm ci; npm run build; Restart-Service NaraClientA',
  ]);

  b.addSubHeading('7.3 Checklist Final Go-Live (UAT 10 Poin Wajib Lulus)');
  b.addBullets([
    '[ ] 1. URL HTTPS valid (gembok hijau SSL aktif, HTTP otomatis redirect ke HTTPS).',
    '[ ] 2. Login akun admin & 1 akun staf non-admin berhasil; akun demo bawaan sudah dihapus/dinonaktifkan.',
    '[ ] 3. Mode Live ERP aktif; data Stok, Sales, Purchasing, Finance, dan BI sesuai dengan software ERP asli customer.',
    '[ ] 4. Akun non-administrator TIDAK melihat tombol pindah Mode Live/Demo maupun menu Pengaturan Koneksi DB.',
    '[ ] 5. Uji RBAC: Akun Staf tidak bisa membuka Finance/Admin Console dan Tanya AI menolak/membatasi data sensitif.',
    '[ ] 6. Uji Tanya AI Streaming: Jawaban mengalir kata demi kata lancar (tidak macet oleh buffering Nginx/IIS).',
    '[ ] 7. Minimal 3 SOP inti customer berstatus "Disetujui" dan kutipan pasalnya muncul saat ditanya di Tanya AI.',
    '[ ] 8. SOP-to-ERP Compliance Guard memuat skor & daftar pelanggaran tanpa error.',
    '[ ] 9. Uji kirim notifikasi (In-App + Email/WhatsApp) dan Ekspor PDF Dashboard berjalan sukses.',
    '[ ] 10. Auto-start server (reboot test PM2 / NSSM Service) & Backup harian otomatis sudah terverifikasi.',
  ]);

  b.applyHeadersAndFooters();
  return b.doc;
}

export async function exportUserManualPdf(): Promise<void> {
  const doc = await buildUserManualPdfDoc();
  doc.save('Panduan-Operasional-Pengguna-NARA-AI.pdf');
}

export async function exportDeploymentOnboardingManualPdf(): Promise<void> {
  const doc = await buildDeploymentManualPdfDoc();
  doc.save('Panduan-Setup-Customer-Baru-VPS-Linux-Windows-NARA-AI.pdf');
}
