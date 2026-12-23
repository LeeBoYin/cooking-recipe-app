import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from 'react';
import { t } from '../../i18n/index.ts';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampState,
  cropRect,
  initialState,
  pan,
  pinch,
  zoomAt,
  type CropState,
  type Fingers,
} from '../../photos/avatarCrop.ts';
import { processAvatar } from '../../photos/process.ts';
import { useBackLayer } from '../../ui/useBackLayer.ts';

const MAX_FRAME = 300;

// 換大頭貼的圓框裁切（02 H 節）：拖曳移動、兩指縮放（桌機用滾輪或滑桿），按「使用」輸出 400px 正方形
export function AvatarCropper({
  file,
  onCancel,
  onDone,
}: {
  file: File;
  onCancel: () => void;
  onDone: (blob: Blob) => void;
}) {
  // Android 的返回等於取消
  useBackLayer('overlay', onCancel);
  // 網址要在 effect 裡建立與撤銷（StrictMode 會重跑 effect，不能用 useMemo 建）
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [state, setState] = useState<CropState>({ cx: 0, cy: 0, zoom: 1 });
  const latest = useRef(state);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [frame, setFrame] = useState(MAX_FRAME);
  const area = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // 兩指手勢開始時的照片狀態與兩指位置；之後每個事件都從這裡算
  const gesture = useRef<{ start: CropState; from: Fingers } | null>(null);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => setFrame(Math.max(160, Math.min(MAX_FRAME, el.clientWidth - 48, el.clientHeight - 24)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const apply = (fn: (s: CropState, w: number, h: number) => CropState) => {
    if (!size) return;
    // latest 立刻更新：第二根手指放上來時要拿到最新的狀態，不能等 React 重畫
    latest.current = fn(latest.current, size.w, size.h);
    setState(latest.current);
  };

  // 圓框中心在畫面上的位置，縮放時以手指中點為不動點
  const anchorOf = (clientX: number, clientY: number) => {
    const r = area.current?.getBoundingClientRect();
    return r ? { x: clientX - (r.left + r.width / 2), y: clientY - (r.top + r.height / 2) } : { x: 0, y: 0 };
  };

  const onPointerDown = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    restartGesture();
  };
  const fingers = (): Fingers => {
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return { x: 0, y: 0, distance: 0 };
    return { ...anchorOf((a.x + b.x) / 2, (a.y + b.y) / 2), distance: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  // 放上或放開手指：剛好兩指時（重新）記下起點
  const restartGesture = () => {
    gesture.current = pointers.current.size === 2 ? { start: latest.current, from: fingers() } : null;
  };
  const onPointerMove = (e: PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      apply((s, w, h) => pan(w, h, s, frame, e.clientX - prev.x, e.clientY - prev.y));
    } else if (pointers.current.size === 2 && gesture.current) {
      const { start, from } = gesture.current;
      const to = fingers();
      apply((_, w, h) => pinch(w, h, start, frame, from, to));
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    restartGesture();
  };
  const onWheel = (e: WheelEvent) => {
    const a = anchorOf(e.clientX, e.clientY);
    apply((s, w, h) => zoomAt(w, h, s, frame, s.zoom * Math.exp(-e.deltaY / 400), a.x, a.y));
  };

  const confirm = async () => {
    if (!size || busy) return;
    setBusy(true);
    try {
      const blob = await processAvatar(file, cropRect(size.w, size.h, state));
      onDone(blob);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  const scale = size ? frame / Math.min(size.w, size.h) * state.zoom : 1;

  return (
    <div role="dialog" aria-modal="true" aria-label={t('me.avatar.crop.title')} className="fixed inset-0 z-50 flex flex-col bg-[#14100e] text-white">
      <div className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),16px)]">
        <button type="button" onClick={onCancel} className="h-11 border-0 bg-transparent text-body text-white">
          {t('common.cancel')}
        </button>
        <b className="text-body">{t('me.avatar.crop.title')}</b>
        <button
          type="button"
          disabled={!size || busy}
          onClick={() => void confirm()}
          className="h-11 border-0 bg-transparent text-body font-bold text-brand disabled:opacity-50"
        >
          {t('me.avatar.crop.use')}
        </button>
      </div>

      <div
        ref={area}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        className="relative flex-1 touch-none select-none overflow-hidden"
      >
        <img
          src={url ?? undefined}
          alt=""
          draggable={false}
          onLoad={(e) => {
            const w = e.currentTarget.naturalWidth;
            const h = e.currentTarget.naturalHeight;
            setSize({ w, h });
            latest.current = initialState(w, h);
            setState(latest.current);
          }}
          onError={() => setFailed(true)}
          style={{
            width: size?.w,
            height: size?.h,
            transform: size
              ? `translate(${-state.cx * scale}px, ${-state.cy * scale}px) scale(${scale})`
              : undefined,
          }}
          className="pointer-events-none absolute left-1/2 top-1/2 max-w-none origin-top-left"
        />
        <div
          aria-hidden="true"
          style={{ width: frame, height: frame, boxShadow: '0 0 0 999px rgba(20, 16, 14, 0.62)' }}
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white"
        />
      </div>

      <div className="flex flex-col items-center gap-3 px-6 pb-[max(env(safe-area-inset-bottom),24px)] pt-4">
        <input
          type="range"
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={0.01}
          value={state.zoom}
          disabled={!size}
          aria-label={t('me.avatar.crop.zoom')}
          onChange={(e) => apply((s, w, h) => clampState(w, h, zoomAt(w, h, s, frame, Number(e.target.value))))}
          className="slider w-full max-w-xs disabled:opacity-40"
          style={{ '--p': ((state.zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 100, '--slider-track': 'rgb(255 255 255 / 0.3)' } as CSSProperties}
        />
        {failed ? (
          <p role="alert" className="m-0 text-caption text-[#ffb4a8]">{t('me.avatar.crop.error')}</p>
        ) : (
          <p className="m-0 text-center text-caption text-line">{t('me.avatar.crop.hint')}</p>
        )}
      </div>
    </div>
  );
}
