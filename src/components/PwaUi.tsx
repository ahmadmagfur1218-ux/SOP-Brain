import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  PlusSquare,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'card' | 'menu-item' | 'compact';
  onActionComplete?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'card',
  onActionComplete,
}) => {
  const { tr } = useI18n();
  const { canPromptNative, isInstalled, isIOS, installing, promptInstall } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  // Never show install prompts when already running as installed standalone PWA
  if (isInstalled) return null;

  // On desktop menu-item, only show if native install prompt is available or iOS
  if (variant === 'menu-item' && !canPromptNative && !isIOS) {
    return null;
  }

  const handleClick = async () => {
    if (canPromptNative) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') {
        onActionComplete?.();
      }
      return;
    }
    setGuideOpen(true);
  };

  const label = tr('Pasang Aplikasi NARA AI', 'Install NARA AI App', 'NARA AIアプリをインストール');
  const shortLabel = tr('Pasang Aplikasi', 'Install App', 'アプリを追加');

  return (
    <>
      {variant === 'card' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          className="w-full text-left flex items-center gap-3 p-3.5 rounded-2xl bg-[linear-gradient(135deg,#042F42_0%,#084C60_55%,#0D7678_100%)] dark:bg-[linear-gradient(135deg,#0F2830_0%,#104D54_100%)] text-white border border-[#5EEAD4]/25 shadow-sm active:scale-[0.98] transition-transform cursor-pointer"
        >
          <div className="w-11 h-11 rounded-xl bg-white/12 border border-white/15 flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5 text-[#5EEAD4]" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-xs font-semibold text-white truncate">{label}</p>
            <p className="text-[11px] text-[#C5E8E7] leading-snug mt-0.5">
              {canPromptNative
                ? tr(
                    'Akses instan dari layar utama tanpa bar browser.',
                    'Instant home screen access without browser chrome.',
                    'ホーム画面からアプリのようにすぐ起動できます。'
                  )
                : isIOS
                  ? tr(
                      'Tambahkan ke Layar Utama iPhone / iPad Anda.',
                      'Add NARA AI to your iPhone / iPad Home Screen.',
                      'iPhone / iPadのホーム画面に追加して利用できます。'
                    )
                  : tr(
                      'Gunakan seperti aplikasi native di layar utama HP.',
                      'Use like a native app right from your home screen.',
                      'ホーム画面に追加してアプリ感覚で操作できます。'
                    )}
            </p>
          </div>
          <span className="inline-flex items-center justify-center px-2.5 h-8 rounded-lg bg-[#5EEAD4] text-[#042429] text-[11px] font-bold shrink-0">
            {tr('Pasang', 'Install', '追加')}
          </span>
        </button>
      ) : variant === 'menu-item' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)] rounded-lg transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>{shortLabel}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          title={label}
          aria-label={label}
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 hover:bg-[var(--accent)] hover:text-[var(--on-accent)] transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>{shortLabel}</span>
        </button>
      )}

      {guideOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-[var(--overlay-bg)] backdrop-blur-[2px] animate-backdrop-in"
          role="dialog"
          aria-modal="true"
          aria-label={label}
          onClick={() => setGuideOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-[24px] sm:rounded-2xl bg-[var(--surface)] border-t sm:border border-[var(--border)] shadow-[var(--modal-shadow)] animate-sheet-up pb-safe overflow-hidden"
          >
            <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
              <span className="w-10 h-1 rounded-full bg-[var(--border-strong)]" />
            </div>

            <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <h3 className="font-display text-sm font-semibold text-[var(--text)] truncate">
                  {label}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label={tr('Tutup', 'Close', '閉じる')}
                className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-2)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs text-[var(--text-muted)]">
              <p className="leading-relaxed">
                {isIOS
                  ? tr(
                      'Ikuti 3 langkah singkat berikut di Safari agar NARA AI berjalan layar penuh seperti aplikasi bawaan:',
                      'Follow these 3 quick steps in Safari to run NARA AI full-screen like a native app:',
                      'Safariで以下の3ステップを行うと、NARA AIを全画面アプリとして起動できます:'
                    )
                  : tr(
                      'Buka menu browser Anda untuk menambahkan NARA AI ke Layar Utama perangkat:',
                      'Open your browser menu to add NARA AI to your device Home Screen:',
                      'ブラウザのメニューからNARA AIをホーム画面に追加してください:'
                    )}
              </p>

              <ol className="space-y-2.5">
                <li className="flex items-start gap-3 p-3 rounded-xl bg-[var(--surface-2)]/70 border border-[var(--border)]">
                  <span className="w-6 h-6 rounded-full bg-[var(--accent)] text-[var(--on-accent)] text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <div className="min-w-0 flex-1 text-[var(--text)] leading-relaxed">
                    {isIOS ? (
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <span>{tr('Ketuk ikon', 'Tap the', '画面下部の')}</span>
                        <Share className="w-3.5 h-3.5 text-[var(--accent-text)] inline" />
                        <strong>{tr('Bagikan (Share)', 'Share button', '共有アイコン')}</strong>
                        <span>{tr('di bagian bawah Safari.', 'at the bottom of Safari.', 'をタップします。')}</span>
                      </span>
                    ) : (
                      <span>
                        {tr(
                          'Ketuk menu titik tiga (⋮) di pojok kanan atas browser Chrome / Edge.',
                          'Tap the three-dot menu (⋮) in the top-right corner of Chrome / Edge.',
                          'Chrome / Edge右上のメニューアイコン（⋮）をタップします。'
                        )}
                      </span>
                    )}
                  </div>
                </li>

                <li className="flex items-start gap-3 p-3 rounded-xl bg-[var(--surface-2)]/70 border border-[var(--border)]">
                  <span className="w-6 h-6 rounded-full bg-[var(--accent)] text-[var(--on-accent)] text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <div className="min-w-0 flex-1 text-[var(--text)] leading-relaxed">
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <span>{tr('Pilih', 'Select', '')}</span>
                      <PlusSquare className="w-3.5 h-3.5 text-[var(--accent-text)] inline" />
                      <strong>
                        {isIOS
                          ? tr('Tambah ke Layar Utama', 'Add to Home Screen', 'ホーム画面に追加')
                          : tr('Instal Aplikasi / Tambahkan ke Layar Utama', 'Install App / Add to Home Screen', 'アプリをインストール / ホーム画面に追加')}
                      </strong>
                      {isIOS && <span>{tr('.', '.', 'を選択します。')}</span>}
                    </span>
                  </div>
                </li>

                <li className="flex items-start gap-3 p-3 rounded-xl bg-[var(--surface-2)]/70 border border-[var(--border)]">
                  <span className="w-6 h-6 rounded-full bg-[var(--accent)] text-[var(--on-accent)] text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <div className="min-w-0 flex-1 text-[var(--text)] leading-relaxed">
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] inline" />
                      <span>
                        {tr(
                          'Ketuk Tambah / Instal — ikon NARA AI langsung muncul di layar utama Anda.',
                          'Tap Add / Install — the NARA AI icon will appear on your Home Screen.',
                          '「追加」または「インストール」をタップするとホーム画面にアイコンが追加されます。'
                        )}
                      </span>
                    </span>
                  </div>
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="w-full h-11 rounded-xl text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
              >
                {tr('Mengerti', 'Got it', 'わかりました')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { tr } = useI18n();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      className="fixed left-3.5 right-3.5 sm:left-auto sm:right-5 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-5 z-50 sm:max-w-sm rounded-xl bg-[#1F2937] dark:bg-[#1E293B] text-white border border-amber-400/35 shadow-lg px-3.5 py-2.5 flex items-center gap-2.5"
    >
      <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
      <p className="text-xs leading-snug">
        {tr(
          'Anda sedang offline. Beberapa data ERP & AI membutuhkan koneksi internet.',
          'You are offline. Live ERP & AI features require an internet connection.',
          'オフライン状態です。ERPやAI機能にはインターネット接続が必要です。'
        )}
      </p>
    </div>
  );
};
