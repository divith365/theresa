import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

type ToastVariant = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const moduleLoadError = /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|loading chunk \S+ failed|unable to preload css/i;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [reloadNeeded, setReloadNeeded] = useState(false);

  useEffect(() => {
    function handlePreloadError(event: Event) {
      const { payload } = event as Event & { payload?: unknown };
      const message = payload instanceof Error ? payload.message : String(payload);
      if (moduleLoadError.test(message)) setReloadNeeded(true);
    }
    window.addEventListener('vite:preloadError', handlePreloadError);
    return () => window.removeEventListener('vite:preloadError', handlePreloadError);
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = 'success') => {
      if (variant === 'error' && moduleLoadError.test(message)) {
        setReloadNeeded(true);
        return;
      }
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { id, message, variant }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 3600);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6"
      >
        {reloadNeeded && (
          <div role="status" className="pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-amber-950 shadow-lg">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold">Part of the portal couldn’t load.</p>
              <p className="mt-0.5">Save any edits, then reload and try the download again.</p>
              <button type="button" onClick={() => window.location.reload()}
                className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold hover:bg-amber-100">
                Reload Portal
              </button>
            </div>
            <button type="button" onClick={() => setReloadNeeded(false)} className="rounded-md p-0.5 opacity-70 hover:opacity-100"
              aria-label="Dismiss reload message">
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        )}
        {toasts.map((t) => {
          const styles =
            t.variant === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : t.variant === 'info'
                ? 'border-sky-200 bg-sky-50 text-sky-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900';
          const Icon =
            t.variant === 'error' ? AlertCircle : t.variant === 'info' ? Info : CheckCircle2;
          return (
            <div
              key={t.id}
              role="status"
              className={`pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border px-3.5 py-3 shadow-lg ${styles}`}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0" />
              <p className="flex-1 text-sm font-medium leading-snug">{t.message}</p>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="rounded-md p-0.5 opacity-70 hover:opacity-100"
                aria-label="Dismiss notification"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
