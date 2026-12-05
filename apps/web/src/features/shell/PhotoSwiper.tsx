import { useRef, useState } from 'react';
import { photoRatio, rememberPhotoRatio } from '../../data/photoHints.ts';
import { t } from '../../i18n/index.ts';
import { PinchZoomImage } from '../../ui/PinchZoomImage.tsx';
import { Tag } from '../../ui/Tag.tsx';

// 照片橫向滑動：一次停一張（scroll-snap），只有一張時不能滑；右上角「1 / N」跟著目前這張。
// 滿版（抵掉頁面左右的 16px 內距、沒有圓角），框的比例照第一張照片，最高到寬度的 1.25 倍（4:5），和一筆紀錄頁的輪播同一套規則；
// 不知道長寬時先用正方形。照片不裁切：比框更長或更寬的照片完整縮小、置中（17〈不裁切照片本身〉）。
// touch-action: pan-x pan-y 讓直向捲動照常；兩指捏照片是放大（PinchZoomImage）。滑動結束的那一下不算點擊，不會誤進紀錄頁。
export function PhotoSwiper({
  photos,
  urls,
}: {
  photos: { feed_path: string; width?: number; height?: number }[];
  urls: Record<string, string> | undefined;
}) {
  const [index, setIndex] = useState(0);
  const moved = useRef(false);
  const down = useRef<{ x: number; y: number } | null>(null);
  const paths = photos.map((p) => p.feed_path);
  const many = paths.length > 1;
  const first = photos[0];
  const natural = first?.width && first.height ? first.width / first.height : (first && photoRatio(first.feed_path)) ?? 1;
  return (
    <span className="relative -mx-4 block overflow-hidden bg-surface" style={{ aspectRatio: Math.max(natural, 0.8) }}>
      <span
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth > 0) setIndex(Math.round(el.scrollLeft / el.clientWidth));
        }}
        onPointerDown={(e) => {
          down.current = { x: e.clientX, y: e.clientY };
          moved.current = false;
        }}
        onPointerMove={(e) => {
          if (down.current && Math.abs(e.clientX - down.current.x) > 8) moved.current = true;
        }}
        onClickCapture={(e) => {
          if (moved.current) {
            e.preventDefault();
            e.stopPropagation();
            moved.current = false;
          }
        }}
        className={`flex size-full snap-x snap-mandatory overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${many ? 'overflow-x-auto' : 'overflow-x-hidden'}`}
        style={{ touchAction: 'pan-x pan-y' }}
      >
        {paths.map((path) => (
          <span key={path} className="block size-full shrink-0 snap-center snap-always">
            {urls?.[path] && <PinchZoomImage
                src={urls[path]}
                alt=""
                loading="lazy"
                draggable={false}
                onLoad={(e) => rememberPhotoRatio(path, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
                className="size-full object-contain"
              />}
          </span>
        ))}
      </span>
      {many && (
        <Tag kind="photo" className="pointer-events-none absolute top-2 right-2">
          {t('record.photos.position', { index: Math.min(index, paths.length - 1) + 1, total: paths.length })}
        </Tag>
      )}
    </span>
  );
}
