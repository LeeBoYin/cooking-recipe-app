import { useRef, useState } from 'react';
import { dotIndexFromX } from './photoDots.ts';
import { vibrate } from './vibrate.ts';

// 照片輪播下面的小圓點（動態的紀錄卡與一筆紀錄頁共用，17 畫面 1、2）：一張照片一個點，目前這張是 ink。只有一張時不顯示。
// 給 onSelect 時圓點條可以操作（17〈照片圓點〉）：整條 44px 高的觸控範圍，按住左右拖，x 位置對應第幾張，
// 拖的時候目前那個點放大一點；單點某個圓點跳到那張。圓點條上的點擊不會傳給外面的連結（動態卡不會因此進紀錄頁）。
export function PhotoDots({
  count,
  index,
  onSelect,
  className = '',
}: {
  count: number;
  index: number;
  onSelect?: (index: number) => void;
  className?: string;
}) {
  const row = useRef<HTMLSpanElement>(null);
  const last = useRef(-1);
  const [dragging, setDragging] = useState(false);
  if (count <= 1) return null;

  const pick = (x: number) => {
    const rect = row.current?.getBoundingClientRect();
    if (!rect || !onSelect) return;
    const i = dotIndexFromX(x, rect.left, rect.width, count);
    if (i === last.current) return;
    last.current = i;
    onSelect(i);
    vibrate(8);
  };

  const dots = (
    <span ref={row} className="flex">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="flex h-1.5 w-3 justify-center">
          <span
            className={`size-1.5 rounded-full transition-transform ${i === index ? 'bg-ink' : 'bg-line'} ${dragging && i === index ? 'scale-150' : ''}`}
          />
        </span>
      ))}
    </span>
  );

  if (!onSelect) {
    return (
      <span aria-hidden className={`flex justify-center ${className}`}>
        {dots}
      </span>
    );
  }
  return (
    <span
      aria-hidden
      // 視覺上圓點離照片 8px；觸控範圍往下延伸到 44px，後面的內容疊在上面，點得到它們
      className={`-mb-[30px] flex h-11 select-none justify-center pt-2 ${className}`}
      style={{ touchAction: 'none' }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = index;
        setDragging(true);
        pick(e.clientX);
      }}
      onPointerMove={(e) => {
        if (dragging) pick(e.clientX);
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {dots}
    </span>
  );
}
