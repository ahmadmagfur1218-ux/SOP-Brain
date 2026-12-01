import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Building2,
  Calendar,
  CornerDownLeft,
  FileText,
  Loader2,
  Package,
  Search,
  ShoppingCart,
  Wrench,
  X,
} from 'lucide-react';
import { fetchApiJson } from '../lib/apiClient';
import { getFreshIdToken } from '../lib/firebase';
import { useI18n } from '../lib/i18n';
import type { CompanyAsset, MeetingDocument, SopDocument } from '../types/sop';
import type { ErpDocDetailType, ErpInspectTarget } from './ErpDocDetailModal';

interface ErpSearchHit {
  category:
    | 'stock'
    | 'sales_invoice'
    | 'sales_order'
    | 'delivery_order'
    | 'purchase_order'
    | 'purchase_invoice'
    | 'contact';
  id: number;
  title: string;
  subtitle: string;
  meta: string;
  docType?: ErpDocDetailType;
  contactType?: 'customer' | 'supplier';
}

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  idToken: string;
  sops: SopDocument[];
  meetings: MeetingDocument[];
  assets: CompanyAsset[];
  onSelectSop: (sop: SopDocument) => void;
  onSelectMeeting: (meetingId: string) => void;
  onSelectAssets: () => void;
  onSelectErpStock: () => void;
  onInspectErp: (target: ErpInspectTarget) => void;
}

type SearchResultItem = {
  id: string;
  group: 'sop' | 'meeting' | 'asset' | 'erp';
  groupLabel: string;
  title: string;
  subtitle: string;
  meta: string;
  onSelect: () => void;
};

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  idToken,
  sops,
  meetings,
  assets,
  onSelectSop,
  onSelectMeeting,
  onSelectAssets,
  onSelectErpStock,
  onInspectErp,
}) => {
  const { tr } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [queryText, setQueryText] = useState('');
  const [erpHits, setErpHits] = useState<ErpSearchHit[]>([]);
  const [loadingErp, setLoadingErp] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    setQueryText('');
    setErpHits([]);
    setActiveIndex(0);
    const timer = setTimeout(() => inputRef.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = queryText.trim();
    if (trimmed.length < 2) {
      setErpHits([]);
      setLoadingErp(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoadingErp(true);
      try {
        const token = (await getFreshIdToken()) || idToken;
        const data = await fetchApiJson<{ hits?: ErpSearchHit[] }>(
          `/api/erp/global-search?q=${encodeURIComponent(trimmed)}&limit=10`,
          { headers: { Authorization: `Bearer ${token}` } },
          'Gagal mencari data ERP.'
        );
        if (!cancelled) {
          setErpHits(Array.isArray(data.hits) ? data.hits : []);
        }
      } catch {
        if (!cancelled) setErpHits([]);
      } finally {
        if (!cancelled) setLoadingErp(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, queryText, idToken]);

  const combinedItems = useMemo<SearchResultItem[]>(() => {
    const q = queryText.trim().toLowerCase();
    const list: SearchResultItem[] = [];

    // Local SOPs
    const matchedSops = (q
      ? sops.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.docNumber.toLowerCase().includes(q) ||
            (s.divisionName || '').toLowerCase().includes(q)
        )
      : sops.slice(0, 4)
    ).slice(0, 5);

    for (const sop of matchedSops) {
      list.push({
        id: `sop-${sop.id}`,
        group: 'sop',
        groupLabel: 'SOP',
        title: `${sop.docNumber} · ${sop.title}`,
        subtitle: `${sop.divisionName || 'Umum'} · ${sop.status}`,
        meta: sop.departmentName || '',
        onSelect: () => {
          onSelectSop(sop);
          onClose();
        },
      });
    }

    // Local Meetings
    if (q) {
      const matchedMeetings = meetings
        .filter(
          (m) =>
            m.title.toLowerCase().includes(q) ||
            (m.location || '').toLowerCase().includes(q) ||
            (m.divisionName || '').toLowerCase().includes(q)
        )
        .slice(0, 4);

      for (const mtg of matchedMeetings) {
        list.push({
          id: `mtg-${mtg.id}`,
          group: 'meeting',
          groupLabel: tr('Rapat', 'Meeting', '会議'),
          title: mtg.title,
          subtitle: `${mtg.date} · ${mtg.startTime}–${mtg.endTime}`,
          meta: mtg.status,
          onSelect: () => {
            onSelectMeeting(mtg.id);
            onClose();
          },
        });
      }

      // Local Assets
      const matchedAssets = assets
        .filter(
          (a) =>
            a.name.toLowerCase().includes(q) ||
            a.assetCode.toLowerCase().includes(q) ||
            (a.plateOrSerial || '').toLowerCase().includes(q) ||
            (a.location || '').toLowerCase().includes(q)
        )
        .slice(0, 4);

      for (const asset of matchedAssets) {
        list.push({
          id: `asset-${asset.id}`,
          group: 'asset',
          groupLabel: tr('Aset', 'Asset', '資産'),
          title: `${asset.assetCode} · ${asset.name}`,
          subtitle: `${asset.category} · ${asset.location || '-'}`,
          meta: asset.condition,
          onSelect: () => {
            onSelectAssets();
            onClose();
          },
        });
      }
    }

    // Live ERP Hits
    for (const hit of erpHits) {
      const groupLabel =
        hit.category === 'stock'
          ? 'Stok Aktif'
          : hit.category === 'sales_invoice'
            ? 'Faktur SI'
            : hit.category === 'sales_order'
              ? 'Sales Order'
              : hit.category === 'purchase_order'
                ? 'Purchase Order'
                : hit.category === 'purchase_invoice'
                  ? 'Faktur RI'
                  : 'Kontak ERP';

      list.push({
        id: `erp-${hit.category}-${hit.id}-${hit.title}`,
        group: 'erp',
        groupLabel,
        title: hit.title,
        subtitle: hit.subtitle,
        meta: hit.meta,
        onSelect: () => {
          onClose();
          if (hit.docType) {
            onInspectErp({
              mode: 'doc',
              docType: hit.docType,
              id: hit.id,
              docNo: hit.title,
            });
          } else if (hit.category === 'contact') {
            onInspectErp({
              mode: 'contact',
              contactType: hit.contactType || 'customer',
              name: hit.title,
              id: hit.id,
            });
          } else {
            onSelectErpStock();
          }
        },
      });
    }

    return list;
  }, [
    queryText,
    sops,
    meetings,
    assets,
    erpHits,
    onSelectSop,
    onSelectMeeting,
    onSelectAssets,
    onSelectErpStock,
    onInspectErp,
    onClose,
    tr,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [combinedItems.length, queryText]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) =>
          combinedItems.length > 0 ? (prev + 1) % combinedItems.length : 0
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          combinedItems.length > 0
            ? (prev - 1 + combinedItems.length) % combinedItems.length
            : 0
        );
      } else if (e.key === 'Enter' && combinedItems[activeIndex]) {
        e.preventDefault();
        combinedItems[activeIndex].onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, combinedItems, activeIndex, onClose]);

  if (!isOpen) return null;

  const renderIcon = (item: SearchResultItem) => {
    if (item.group === 'sop') return <BookOpen className="w-4 h-4 text-[var(--accent-text)]" />;
    if (item.group === 'meeting') return <Calendar className="w-4 h-4 text-[var(--text-muted)]" />;
    if (item.group === 'asset') return <Wrench className="w-4 h-4 text-[var(--text-muted)]" />;
    if (item.groupLabel === 'Stok Aktif') return <Package className="w-4 h-4 text-[var(--accent-text)]" />;
    if (item.groupLabel === 'Kontak ERP') return <Building2 className="w-4 h-4 text-[var(--text-muted)]" />;
    if (item.groupLabel.includes('PO') || item.groupLabel.includes('RI')) {
      return <ShoppingCart className="w-4 h-4 text-[var(--text-muted)]" />;
    }
    return <FileText className="w-4 h-4 text-[var(--accent-text)]" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-slate-950/60 backdrop-blur-[2px] p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl overflow-hidden flex flex-col max-h-[76vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="px-4 py-3 border-b border-[var(--border)] flex items-center gap-3">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={tr(
              'Cari nomor faktur, SO, PO, kode barang aktif, customer, SOP, aset, atau rapat...',
              'Search invoice no, SO, PO, active stock SKU, customer, SOP, asset, or meeting...',
              '請求書番号・SO・PO・有効在庫・顧客・SOP・資産・会議を検索...'
            )}
            className="flex-1 bg-transparent text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          {loadingErp && <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" />}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border)]/70">
          {combinedItems.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-[var(--text-muted)] space-y-1">
              <p className="font-medium text-[var(--text)]">
                {queryText.trim().length < 2
                  ? tr(
                      'Ketik minimal 2 karakter untuk mencari lintas modul & ERP Live',
                      'Type at least 2 characters to search across modules & Live ERP',
                      '2文字以上入力して全モジュールとERPを検索してください'
                    )
                  : tr('Tidak ditemukan hasil yang cocok.', 'No matching results found.', '一致する結果が見つかりません。')}
              </p>
              <p>
                {tr(
                  'Mendukung pencarian nomor faktur (SI/RI), SO, PO, barang aktif (baktif=1), customer, SOP, aset, dan rapat.',
                  'Searches invoices (SI/RI), SO, PO, active inventory (baktif=1), contacts, SOPs, assets, and meetings.',
                  '請求書・SO・PO・有効在庫・取引先・SOP・資産・会議を横断検索します。'
                )}
              </p>
            </div>
          ) : (
            combinedItems.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.onSelect}
                  className={`w-full text-left px-4 py-3 flex items-center gap-3 transition-colors cursor-pointer ${
                    isSelected ? 'bg-[var(--accent-soft)]/70' : 'hover:bg-[var(--surface-2)]/60'
                  }`}
                >
                  <div className="w-8 h-8 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-center shrink-0">
                    {renderIcon(item)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono font-semibold text-[var(--accent-text)] shrink-0">
                        {item.groupLabel}
                      </span>
                      <span className="text-xs font-semibold text-[var(--text)] truncate">
                        {item.title}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {item.subtitle}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.meta && (
                      <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] max-w-[160px] truncate hidden sm:inline">
                        {item.meta}
                      </span>
                    )}
                    {isSelected && (
                      <CornerDownLeft className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 border-t border-[var(--border)] bg-[var(--surface-2)]/50 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span>
            {tr(
              'Gunakan ↑ ↓ untuk memilih · Enter untuk membuka · Esc untuk tutup',
              'Use ↑ ↓ to navigate · Enter to open · Esc to close',
              '↑ ↓ で移動 · Enter で開く · Esc で閉じる'
            )}
          </span>
          <span className="font-mono">Ctrl+K</span>
        </div>
      </div>
    </div>
  );
};
