import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router';
import { useUnsavedEdits } from '../pwa/unsaved.ts';
import { Button } from './Button.tsx';
import { MultilineInput } from './MultilineInput.tsx';
import { TextField } from './TextField.tsx';
import { useBackLayer } from './useBackLayer.ts';
import { useContainTouchScroll } from './useContainTouchScroll.ts';

// 單一欄位的短輸入（取名、改名）用這個，不要用 Sheet：
// - 放在畫面上方（鍵盤的上方），輸入框一開始就看得到，iOS 不會為了顯示它把整頁往上平移，也不需要追鍵盤。
// - 掛載時直接 autoFocus：從點擊的那一下渲染出來，iOS 才會彈出鍵盤；不要延遲聚焦（脫離點擊事件就不會出鍵盤）。
// - 欄位標題只給讀屏軟體（畫面上有標題了）；不放 placeholder，除非呼叫端傳。
// multiline：改成多行輸入框（可列點、貼連結），最高約 40% 的畫面，超過在框裡捲動；Enter 是換行，只能按按鈕送出。
// 選單、清單、選擇用 Sheet；多行輸入通常也用 Sheet，只有從別的 Sheet 裡打開時才用這個，免得疊兩層底部面板。
// 關閉（取消、遮罩、Escape、Android 的返回）先淡出再呼叫 onClose；busy 時不能關。submit 成功後呼叫 onSubmit 拿到的 close。
// 換頁（網址改變）時直接關掉。prefers-reduced-motion：不放動畫。
const ANIM_MS = 150;

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function InputDialog({
  title,
  label,
  initialValue = '',
  placeholder,
  maxLength,
  hint,
  error,
  submitLabel,
  busy = false,
  allowEmpty = false,
  multiline = false,
  onChange,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  maxLength?: number;
  hint?: ReactNode;
  error?: ReactNode;
  submitLabel: string;
  busy?: boolean;
  // 預設空白不能送出；改名這類「留空有意義」的才開
  allowEmpty?: boolean;
  multiline?: boolean;
  onChange?: (value: string) => void;
  onSubmit: (value: string, close: () => void) => void;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(initialValue);
  useUnsavedEdits(value !== initialValue);
  const closing = useRef(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const timer = useRef<number | undefined>(undefined);
  useContainTouchScroll(root);

  const show = (visible: boolean) => {
    const p = panel.current;
    const b = backdrop.current;
    if (!p || !b) return;
    p.style.transition = `opacity ${ANIM_MS}ms ease-out, transform ${ANIM_MS}ms ease-out`;
    p.style.opacity = visible ? '1' : '0';
    p.style.transform = visible ? '' : 'scale(0.96)';
    b.style.transition = `opacity ${ANIM_MS}ms ease-out`;
    b.style.opacity = visible ? '1' : '0';
  };

  // 打開：先全透明，下一個 frame 再淡入；輸入框一開始就在最後的位置，只有透明度與縮放在動
  useLayoutEffect(() => {
    const p = panel.current;
    const b = backdrop.current;
    if (!p || !b || reduced()) return;
    p.style.transition = 'none';
    p.style.opacity = '0';
    p.style.transform = 'scale(0.96)';
    b.style.transition = 'none';
    b.style.opacity = '0';
    void p.offsetHeight;
    show(true);
  }, []);

  const closeNow = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    if (reduced()) {
      closeRef.current();
      return;
    }
    show(false);
    timer.current = window.setTimeout(() => closeRef.current(), ANIM_MS);
  }, []);
  const requestClose = useCallback(() => {
    if (!busyRef.current) closeNow();
  }, [closeNow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);
  useBackLayer('overlay', requestClose);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const { key: locationKey } = useLocation();
  const firstLocation = useRef(locationKey);
  useEffect(() => {
    if (locationKey === firstLocation.current || closing.current) return;
    closing.current = true;
    closeRef.current();
  }, [locationKey]);

  // 多行輸入框最高 40% 的畫面（打開當下量，鍵盤還沒出來）
  const [maxHeight] = useState(() => Math.round((window.visualViewport?.height ?? window.innerHeight) * 0.4));
  const canSubmit = !busy && (allowEmpty || value.trim() !== '');

  return createPortal(
    <div ref={root} className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12dvh]">
      <div ref={backdrop} aria-hidden="true" onClick={requestClose} className="absolute inset-0 bg-scrim" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title} className="relative w-full max-w-[400px] rounded-card bg-surface p-5">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) onSubmit(value, closeNow);
          }}
        >
          <h2 className="m-0 text-card-title font-bold">{title}</h2>
          {multiline ? (
            <MultilineInput
              ariaLabel={label}
              value={value}
              placeholder={placeholder ?? ''}
              maxLength={maxLength ?? 10_000}
              maxHeight={maxHeight}
              autoFocus
              onChange={(v) => {
                setValue(v);
                onChange?.(v);
              }}
            />
          ) : (
          <TextField
            label={label}
            hideLabel
            value={value}
            placeholder={placeholder}
            maxLength={maxLength}
            // 預設關掉 iOS 的聯絡人自動填入、自動修正（取名用的欄位不是人名）
            name="input-dialog-field"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            autoFocus
            onChange={(e) => {
              setValue(e.target.value);
              onChange?.(e.target.value);
            }}
          />
          )}
          {hint && <p className="m-0 text-small text-ink-muted">{hint}</p>}
          {error && <p role="alert" className="m-0 text-small text-error">{error}</p>}
          <Button type="submit" disabled={!canSubmit}>{submitLabel}</Button>
        </form>
      </div>
    </div>,
    document.body,
  );
}
