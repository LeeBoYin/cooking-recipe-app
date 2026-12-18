import { useRef, useState } from 'react';
import { photoFrameRatio, photoRatio, rememberPhotoRatio } from '../../data/photoHints.ts';
import { t } from '../../i18n/index.ts';
import { PhotoDots } from '../../ui/PhotoDots.tsx';
import { scrollToPhoto } from '../../ui/photoDots.ts';
import { PinchZoomImage } from '../../ui/PinchZoomImage.tsx';
import { markImageSeen, seenImageAttrs } from '../../ui/seenImage.ts';

// 照片橫向滑動：一次停一張（scroll-snap），只有一張時不能滑；照片下面的小圓點跟著目前這張，和一筆紀錄頁一樣。
// 滿版（抵掉頁面左右的 16px 內距、沒有圓角），框的比例照第一張照片，限制在 4:5～1.91:1，和一筆紀錄頁的輪播同一套規則；
// 不知道長寬時先用正方形。每張照片都填滿框、置中裁掉超出的部分，不留白（17〈照片填滿框〉）。
// touch-action: pan-x pan-y 讓直向捲動照常；兩指捏照片是放大（PinchZoomImage）。滑動結束的那一下不算點擊，不會誤進紀錄頁。
export function PhotoSwiper({
  photos,
  urls,
}: {
  photos: { feed_path: string; width?: number; height?: number }[];
  urls: Record<string, string> | undefined;
}) {
  const [index, setIndex] = useState(0);
  const scroller = useRef<HTMLSpanElement>(null);
  const moved = useRef(false);
  const down = useRef<{ x: number; y: number } | null>(null);
  const paths = photos.map((p) => p.feed_path);
  const many = paths.length > 1;
  const current = Math.min(index, paths.length - 1);
  const first = photos[0];
  const natural = first?.width && first.height ? first.width / first.height : (first && photoRatio(first.feed_path)) ?? 1;
  return (
    <span className="relative block">
      <span className="-mx-4 block overflow-hidden bg-surface" style={{ aspectRatio: photoFrameRatio(natural) }}>
        <span
          ref={scroller}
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
                  {...seenImageAttrs(urls[path])}
                  draggable={false}
                  onLoad={(e) => {
                    markImageSeen(urls[path]);
                    rememberPhotoRatio(path, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
                  }}
                  className="size-full object-cover"
                />}
            </span>
          ))}
        </span>
      </span>
      {many && <span className="sr-only">{t('cook.photoOf', { index: current + 1, total: paths.length })}</span>}
      <PhotoDots count={paths.length} index={current} onSelect={(i) => scrollToPhoto(scroller.current, i)} />
    </span>
  );
}
