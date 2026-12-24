import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t } from '../../i18n/index.ts';
import { Icon } from './Icon.tsx';

type ToastAction = { label: string; onClick: () => void };
type ToastOptions = { action?: ToastAction; durationMs?: number };
type ToastState = { id: number; message: string; action?: ToastAction };

const ToastContext = createContext<(message: string, options?: ToastOptions) => void>(() => {});

const DEFAULT_MS = 4000;
const ACTION_MS = 6000;

// 共用的提示：一次一則，幾秒後自己消失（或按 ✕ 關掉），不擋操作（17〈提示〉）。
// 在底部分頁列或動作列上方 8px（它們用 --bottom-ui 告訴提示自己占多高，見 bottomUi.ts）；
// 都沒有時離底部安全區域和 16px 取較大的再加 8px。aria-live 讓讀屏軟體念出來。
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const seq = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const dismiss = useCallback(() => {
    clearTimeout(timer.current);
    setToast(null);
  }, []);

  const show = useCallback((message: string, options?: ToastOptions) => {
    clearTimeout(timer.current);
    seq.current += 1;
    setToast({ id: seq.current, message, ...(options?.action ? { action: options.action } : {}) });
    timer.current = setTimeout(() => setToast(null), options?.durationMs ?? (options?.action ? ACTION_MS : DEFAULT_MS));
  }, []);

  const action = toast?.action;
  const value = useMemo(() => show, [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="toast-motion pointer-events-none fixed inset-x-8 bottom-[calc(var(--bottom-ui,max(env(safe-area-inset-bottom),16px))+8px)] z-[60] mx-auto max-w-[528px]"
      >
        {toast && (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-center gap-2 rounded-card bg-ink py-2 pr-1 pl-4 text-caption text-surface"
          >
            <span className="min-w-0 flex-1">{toast.message}</span>
            {action && (
              <button
                type="button"
                onClick={() => {
                  dismiss();
                  action.onClick();
                }}
                className="min-h-11 shrink-0 border-0 bg-transparent px-2 text-caption font-bold text-brand-text underline underline-offset-4"
              >
                {action.label}
              </button>
            )}
            {/* 按鈕高 44px，用負的外距收起來，提示不會因為多了 ✕ 變高 */}
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={dismiss}
              className="-my-3 grid size-11 shrink-0 place-items-center border-0 bg-transparent p-0 text-surface"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
