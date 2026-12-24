// 「拼一張」與「做成圖卡」的畫布（17 第七節〈拼一張的畫布〉）：成品放在頂端列與浮動按鈕中間，兩指放大、放開後停住、一指拖曳；
// 每張照片與標題各疊一顆透明按鈕，跟著一起放大、移動。
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { t } from '../../i18n/index.ts';
import { distance, type Pt } from '../../ui/pinchZoom.ts';
import { CARD_PIXELS, type CardSize, type Rect } from './model.ts';
import { HOME, TAP_SLOP, panView, pinchView, settleView, type View } from './view.ts';

export interface HitArea {
  key: string;
  label: string;
  rect: Rect;
  // 斜放的相片（拍立得）：按鈕繞自己的中心轉
  angle?: number;
  onClick: () => void;
}

// 浮出的名稱與第一次的提示，都在成品中央
export interface Flash {
  // 換一次加一，同一句話也會重新出現
  n: number;
  text: string;
  // 下面多一行小字
  sub?: string;
  ms: number;
}

export function CollageCanvas({
  size,
  image,
  label,
  busy,
  hits,
  view,
  onView,
  onBlank,
  flash,
  onFlashEnd,
  message,
}: {
  // 成品的尺寸（照目前看到的那張圖）
  size: CardSize;
  image: string | null;
  label: string;
  busy: boolean;
  hits: HitArea[];
  view: View;
  onView: (view: View) => void;
  // 點在照片與標題以外
  onBlank: () => void;
  flash: Flash | null;
  // 播完要清掉，不然重畫完又會播一次
  onFlashEnd: () => void;
  // 放在成品位置的訊息（還沒有紀錄、讀不到、圖沒做出來）
  message?: ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Pt>());
  const start = useRef<{ view: View; points: Pt[] }>({ view: HOME, points: [] });
  // 移動超過 8px 或放了第二指，這一次就不算點
  const moved = useRef(false);
  const current = useRef(view);
  current.current = view;
  const [touching, setTouching] = useState(false);
  const { width, height } = CARD_PIXELS[size];
  const ratio = width / height;

  // 相對成品原本中心的位置（成品在舞台中間）
  const at = (e: ReactPointerEvent): Pt => {
    const box = stage.current!.getBoundingClientRect();
    return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 };
  };
  const rebase = () => {
    start.current = { view: current.current, points: [...pointers.current.values()] };
  };
  const move = (next: View) => {
    current.current = next;
    onView(next);
  };

  const down = (e: ReactPointerEvent) => {
    if (message || (e.pointerType === 'mouse' && e.button !== 0)) return;
    // 主要指標代表新的一次觸碰：清掉沒收到放開事件的舊紀錄
    if (e.isPrimary) pointers.current.clear();
    if (pointers.current.size === 0) moved.current = false;
    pointers.current.set(e.pointerId, at(e));
    if (pointers.current.size > 1) {
      moved.current = true;
      for (const id of pointers.current.keys()) e.currentTarget.setPointerCapture(id);
    }
    setTouching(true);
    rebase();
  };
  const drag = (e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const point = at(e);
    pointers.current.set(e.pointerId, point);
    const box = frame.current!;
    const { view: from, points } = start.current;
    const now = [...pointers.current.values()];
    if (now.length === 1) {
      if (!moved.current) {
        if (distance(points[0]!, point) <= TAP_SLOP) return;
        moved.current = true;
        // 抓住指標：手指滑到按鈕上也收得到，放開也不會變成點
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      if (from.scale > 1) move(panView(from, points[0]!, point, box.offsetWidth, box.offsetHeight));
      return;
    }
    move(pinchView(from, [points[0]!, points[1]!], [now[0]!, now[1]!], box.offsetWidth, box.offsetHeight));
  };
  const up = (e: ReactPointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size > 0) {
      rebase();
      return;
    }
    setTouching(false);
    move(settleView(current.current));
  };
  // 鍵盤按下的 click（detail 是 0）不受拖曳影響
  const tapped = (e: { detail: number }) => e.detail === 0 || !moved.current;

  return (
    <div
      onPointerDown={down}
      onPointerMove={drag}
      onPointerUp={up}
      onPointerCancel={up}
      onClick={(e) => {
        if (tapped(e)) onBlank();
      }}
      className="absolute inset-0 touch-none select-none [-webkit-touch-callout:none]"
    >
      {/* 原本大小時的區域：頂端列下面、浮動按鈕上面，左右至少 16px */}
      <div
        ref={stage}
        className="absolute inset-x-4 top-[calc(env(safe-area-inset-top)+64px)] bottom-[calc(env(safe-area-inset-bottom)+72px)] grid place-items-center [container-type:size]"
      >
        {message ?? (
          <div
            ref={frame}
            data-collage
            aria-busy={busy}
            className={`relative bg-white ${touching ? '' : 'transition-transform duration-[250ms] ease-out motion-reduce:transition-none'}`}
            style={{
              width: `min(100cqw, ${ratio * 100}cqh)`,
              aspectRatio: `${width} / ${height}`,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            }}
          >
            {image && <img src={image} alt={label} draggable={false} className="pointer-events-none absolute inset-0 size-full" />}
            {hits.map((hit) => (
              <button
                key={hit.key}
                type="button"
                aria-label={hit.label}
                onClick={(e) => {
                  e.stopPropagation();
                  if (tapped(e)) hit.onClick();
                }}
                className="absolute m-0 border-0 bg-transparent p-0"
                style={{
                  left: `${(hit.rect.x / width) * 100}%`,
                  top: `${(hit.rect.y / height) * 100}%`,
                  width: `${(hit.rect.width / width) * 100}%`,
                  height: `${(hit.rect.height / height) * 100}%`,
                  transform: hit.angle ? `rotate(${hit.angle}deg)` : undefined,
                }}
              />
            ))}
          </div>
        )}
        {busy && (
          <p role="status" className="pointer-events-none absolute m-0 flex items-center gap-2 rounded-full bg-bg/85 px-4 py-2 text-caption text-ink">
            <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-solid border-line border-t-ink motion-reduce:animate-none" />
            {t('card.preparing')}
          </p>
        )}
        {!busy && flash && (
          <p
            key={flash.n}
            role="status"
            onAnimationEnd={onFlashEnd}
            className={`collage-flash pointer-events-none absolute m-0 bg-bg/85 px-4 py-2 text-center text-caption text-ink ${flash.sub ? 'rounded-card' : 'rounded-full'}`}
            style={{ animationDuration: `${flash.ms}ms` }}
          >
            {flash.text}
            {flash.sub && <span className="block text-small text-ink-muted">{flash.sub}</span>}
          </p>
        )}
      </div>
    </div>
  );
}
