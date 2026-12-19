import type { AvatarPhoto } from '../../data/photos.ts';
import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { Avatar } from './Avatar.tsx';
import { useAvatarViewer } from './useAvatarViewer.tsx';

// 自己的大頭貼：點照片放大、點右下角的相機換照片；還沒有照片時點哪裡都是選照片。
// compact（頂端列縮小）時相機收起來，不能點也不能聚焦。兩顆按鈕是兄弟，不能巢狀。
export function OwnAvatar({
  photo,
  name,
  busy,
  onChange,
  compact = false,
  className,
}: {
  photo: AvatarPhoto | null | undefined;
  name: string;
  busy: boolean;
  onChange: () => void;
  compact?: boolean;
  className: string;
}) {
  const { open, viewer } = useAvatarViewer(photo, t('me.avatar.label'));
  const empty = photo === null;
  return (
    <div className={`relative shrink-0 ${busy ? 'opacity-60' : ''} ${className}`}>
      <button
        type="button"
        aria-label={t(empty ? 'me.avatar.pick' : 'me.avatar.view')}
        disabled={empty && busy}
        // undefined 是還在讀：不知道有沒有照片，先不做事
        onClick={empty ? onChange : photo ? open : undefined}
        className="block size-full rounded-full border-0 bg-transparent p-0"
      >
        <Avatar photo={photo} name={name} size="fill" />
      </button>
      {/* 看起來 28px；點擊範圍 44px，往外側長，少蓋到照片 */}
      <button
        type="button"
        aria-label={t('me.avatar.change')}
        disabled={busy}
        inert={compact}
        onClick={onChange}
        className={`absolute -right-3 -bottom-3 size-11 border-0 bg-transparent p-0 ${compact ? 'pointer-events-none' : ''}`}
      >
        <span
          className={`me-bar-motion absolute top-1.5 left-1.5 grid size-7 place-items-center rounded-full border-2 border-bg bg-brand text-on-brand ${compact ? 'scale-0 opacity-0' : ''}`}
        >
          <Icon name="camera" size={16} />
        </span>
      </button>
      {viewer}
    </div>
  );
}
