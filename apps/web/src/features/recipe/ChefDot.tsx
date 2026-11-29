import { useEffect, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import type { ChefMark } from './marks.ts';

// 大廚改過的地方右上角的小圓點：疊在上面、不佔排版空間，點擊範圍 44px。
// 點了在旁邊浮出小卡（原本的內容，或「大廚加的」），點別的地方就收起來。
// 放在 relative 的容器裡；點擊範圍從圓點往左下延伸，不蓋到右邊的按鈕。
export function ChefDot({ mark, servings = false, align = 'right', className = '-top-3 right-0' }: {
  mark: ChefMark | undefined;
  servings?: boolean; // 原本的內容是份量：寫成「原本：2 人份」
  align?: 'left' | 'right'; // 小卡往哪一邊靠齊
  className?: string;
}) {
  const intl = useIntl();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    // 用鍵盤移到別的地方也收起來
    const onFocus = (e: FocusEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocus);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocus);
    };
  }, [open]);

  useEffect(() => {
    if (!mark) setOpen(false);
  }, [mark]);

  if (!mark) return null;
  const added = mark.before === null;
  return (
    <span ref={root} className={`absolute ${open ? 'z-30' : 'z-[5]'} size-11 ${className}`}>
      <button
        type="button"
        aria-label={intl.formatMessage({ id: added ? 'chefMark.added' : 'chefMark.changed' })}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="relative block size-11 cursor-pointer border-0 bg-transparent p-0"
      >
        <span aria-hidden="true" className="absolute top-2 right-0 size-2 rounded-full bg-bulb ring-2 ring-surface" />
      </button>
      <span role="status" className={`absolute top-7 ${align === 'right' ? 'right-0' : 'left-0'}`}>
        {open && (
          <span className="block max-h-48 w-max max-w-[min(16rem,calc(100vw-64px))] overflow-y-auto overscroll-contain rounded-card border border-line bg-surface px-3 py-2 text-left text-caption leading-normal whitespace-pre-wrap text-ink [overflow-wrap:anywhere] shadow-[0_2px_12px_rgba(43,38,34,0.18)]">
            {added ? (
              <FormattedMessage id="chefMark.added" />
            ) : servings ? (
              <FormattedMessage id="chefMark.beforeServings" values={{ count: Number(mark.before) }} />
            ) : (
              <FormattedMessage id="chefMark.before" values={{ text: mark.before }} />
            )}
          </span>
        )}
      </span>
    </span>
  );
}
