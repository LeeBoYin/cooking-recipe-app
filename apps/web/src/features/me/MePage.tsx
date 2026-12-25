import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAvatar, useMyIdentity, useSetAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { importQuietly } from '../../pwa/bootDiagnostics.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { MeSkeleton } from '../../ui/Skeleton.tsx';
import { FriendCodeLine } from '../friends/FriendCodeLine.tsx';
import { FriendsSection } from '../friends/FriendsSection.tsx';
import { Icon } from '../shell/Icon.tsx';
import { BAR_FADE } from '../shell/barFade.ts';
import { StickyBar, useCompactAfterHide } from '../shell/StickyBar.tsx';
import { OwnAvatar } from './OwnAvatar.tsx';

// 裁大頭貼的畫面偶爾才用，不放進啟動檔：打開這一頁時在背景下載，選好照片時已經在了
const loadCropper = () => import('./AvatarCropper.tsx');
const AvatarCropper = lazy(() => loadCropper().then((m) => ({ default: m.AvatarCropper })));

// 「我和朋友」分頁（02 資訊架構）：頭像、暱稱、一句自我介紹、好友區塊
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

  // 打開頁面時先預載裁大頭貼的畫面，和 WebP 轉檔程式（iPhone 的 Safari 才需要）
  useEffect(() => {
    void importQuietly(loadCropper);
    void preloadWebpEncoder().catch(() => undefined);
  }, []);

  // 舊的好友頁網址（/friends）導到 /me#friends：資料載入完、好友區塊出現後捲過去
  const ready = Boolean(identity.data);
  useEffect(() => {
    if (ready && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
    // key：已經在這一頁、又點了好友的推播時，再捲一次
  }, [ready, hash, key]);

  if (identity.isError && !identity.data) {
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
          <OwnAvatar
            photo={avatar.data}
            name={name}
            busy={setAvatar.isPending}
            compact={compact}
            onChange={() => input.current?.click()}
            className={`me-bar-motion ${compact ? 'size-11' : 'size-[72px]'}`}
          />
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
        </div>
      </StickyBar>

      <FriendCodeLine />

      {setAvatar.isError && (
        <p role="alert" className="m-0 text-caption text-error">{t('me.avatar.error')}</p>
      )}

      <FriendsSection />

      {picked && (
        <Suspense fallback={null}>
          <AvatarCropper
            file={picked}
            onCancel={() => setPicked(null)}
            onDone={(blob) => {
              setPicked(null);
              setAvatar.mutate(blob);
            }}
          />
        </Suspense>
      )}
    </section>
  );
}
