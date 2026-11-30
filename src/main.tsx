import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface RootErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RootErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): RootErrorBoundaryState {
    const message =
      error instanceof Error ? error.message : String(error || 'Terjadi kesalahan aplikasi.');
    return { hasError: true, message };
  }

  componentDidCatch(error: unknown) {
    console.error('NARA AI root render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--bg)] text-[var(--text)]">
          <div className="max-w-md w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4">
            <h1 className="text-base font-semibold">Gagal Memuat Halaman</h1>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Browser mengalami kendala saat menampilkan aplikasi. Silakan muat ulang halaman atau
              bersihkan cache browser Anda.
            </p>
            {this.state.message && (
              <pre className="text-[11px] font-mono p-2.5 rounded-lg bg-[var(--surface-2)] text-[var(--text-muted)] overflow-x-auto whitespace-pre-wrap break-words">
                {this.state.message}
              </pre>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center px-4 h-9 rounded-lg text-xs font-semibold bg-[var(--accent)] text-white cursor-pointer"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>
);
