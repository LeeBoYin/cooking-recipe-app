import { usePhotoUrls } from '../../data/hooks.ts';
import type { AvatarPhoto } from '../../data/photos.ts';
import { SeenImg } from '../../ui/SeenImg.tsx';

// 圓形大頭貼；還沒有照片時顯示暱稱的第一個字
// size 給 'fill' 時撐滿外層（外層決定大小，例：「我和朋友」頁頭像列縮放時用寬高的動畫，不用 scale）
export function Avatar({ photo, name, size = 72 }: { photo?: AvatarPhoto | null; name: string; size?: number | 'fill' }) {
  const urls = usePhotoUrls(photo ? [photo.thumb_path] : []);
  const url = photo ? urls.data?.[photo.thumb_path] : undefined;
  return (
    <span
      aria-hidden="true"
      style={size === 'fill' ? { fontSize: 26 } : { width: size, height: size, fontSize: size * 0.36 }}
      className={`grid shrink-0 ${size === 'fill' ? 'size-full' : ''} place-items-center overflow-hidden rounded-full bg-surface-2 font-bold text-ink`}
    >
      {url ? <SeenImg lazy={false} src={url} alt="" className="size-full object-cover" /> : Array.from(name)[0]}
    </span>
  );
}
