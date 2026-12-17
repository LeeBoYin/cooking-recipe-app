import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAvatar, useMyIdentity, useSetAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { InstallSheet } from '../../pwa/InstallSheet.tsx';
import { installMode } from '../../pwa/install.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { MeSkeleton } from '../../ui/Skeleton.tsx';
import { FriendCodeLine } from '../friends/FriendCodeLine.tsx';
import { FriendsSection } from '../friends/FriendsSection.tsx';
import { Icon } from '../shell/Icon.tsx';
import { BAR_FADE } from '../shell/barFade.ts';
import { StickyBar, useCompactAfterHide } from '../shell/StickyBar.tsx';
import { Avatar } from './Avatar.tsx';
import { AvatarCropper } from './AvatarCropper.tsx';

// 「我」分頁（02 資訊架構）：頭像、暱稱、一句自我介紹、右上角設定入口、好友區塊；還沒安裝成 PWA 時多一列「加到主畫面」
export function MePage() {
  const identity = useMyIdentity();
  useScreenReady('me', !!identity.data, identity.dataUpdatedAt);
  const avatar = useAvatar(identity.data?.user_id);
  const setAvatar = useSetAvatar();
  const navigate = useNavigate();
  const { hash, key } = useLocation();
  const input = useRef<HTMLInputElement>(null);
  const compact = useCompactAfterHide();
  const [picked, setPicked] = useState<File | null>(null);
  useUnsavedEdits(picked !== null);
  const [installOpen, setInstallOpen] = useState(false);
  // 還沒從主畫面打開、而且這個瀏覽器能教或能裝，才顯示入口
  const [canInstall] = useState(() => installMode() !== null);

  // 打開頁面時先預載 WebP 轉檔程式（iPhone 的 Safari 才需要）
  useEffect(() => {
    void preloadWebpEncoder().catch(() => undefined);
  }, []);

  // 舊的好友頁網址（/friends）導到 /me#friends：資料載入完、好友區塊出現後捲過去
  const ready = Boolean(identity.data);
  useEffect(() => {
    if (ready && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
    // key：已經在這一頁、又點了好友的推播時，再捲一次
  }, [ready, hash, key]);

  if (identity.isError) {
    return <p role="alert" className="text-caption text-error">{t('me.loadError')}</p>;
  }
  if (!identity.data) {
    return <MeSkeleton />;
  }
  const name = identity.data.display_name;
  const bio = identity.data.bio ?? '';
  return (
    <section className="flex flex-col gap-3.5">
      <h1 className="sr-only">{t('tab.me')}</h1>
      <StickyBar className="pointer-events-none h-[calc(16px+env(safe-area-inset-top)+72px+4px)]">
        <div
          className={`me-bar-motion pointer-events-auto relative isolate flex items-center gap-3.5 ${BAR_FADE} px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-1 ${compact ? 'h-[calc(16px+env(safe-area-inset-top)+44px+4px)]' : 'h-[calc(16px+env(safe-area-inset-top)+72px+4px)]'}`}
        >
          <button
            type="button"
            aria-label={t('me.avatar.change')}
            disabled={setAvatar.isPending}
            onClick={() => input.current?.click()}
            className={`me-bar-motion relative shrink-0 rounded-full border-0 bg-transparent p-0 disabled:opacity-60 ${compact ? 'size-11' : 'size-[72px]'}`}
          >
            <Avatar photo={avatar.data} name={name} size="fill" />
            <span
              className={`me-bar-motion absolute -bottom-0.5 -right-0.5 grid size-7 place-items-center rounded-full border-2 border-bg bg-brand text-on-brand ${compact ? 'scale-0 opacity-0' : ''}`}
            >
              <Icon name="camera" size={16} />
            </span>
          </button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) setPicked(file);
            }}
          />

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <b className="truncate text-bar">{name}</b>
            {bio && (
              <span
                className={`me-bar-motion truncate text-caption text-ink-muted ${compact ? 'max-h-0 opacity-0' : 'max-h-5'}`}
              >
                {bio}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label={t('me.name.edit')}
            onClick={() => void navigate('/me/edit')}
            className="grid size-11 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="edit" size={20} />
          </button>
          <button
            type="button"
            aria-label={t('me.settings')}
            onClick={() => void navigate('/settings')}
            className="grid size-11 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="gear" size={22} />
          </button>
        </div>
      </StickyBar>

      <FriendCodeLine />

      {setAvatar.isError && (
        <p role="alert" className="m-0 text-caption text-error">{t('me.avatar.error')}</p>
      )}


      <FriendsSection />

      {canInstall && (
        <ListGroup>
          <ListRow chevron label={t('me.install')} onClick={() => setInstallOpen(true)} />
        </ListGroup>
      )}

      {installOpen && <InstallSheet onClose={() => setInstallOpen(false)} />}

      {picked && (
        <AvatarCropper
          file={picked}
          onCancel={() => setPicked(null)}
          onDone={(blob) => {
            setPicked(null);
            setAvatar.mutate(blob);
          }}
        />
      )}
    </section>
  );
}
