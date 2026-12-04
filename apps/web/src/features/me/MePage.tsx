import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAvatar, useMyIdentity, useSetAvatar, useUpdateProfile } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { InstallSheet } from '../../pwa/InstallSheet.tsx';
import { installMode } from '../../pwa/install.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { FriendCodeLine } from '../friends/FriendCodeLine.tsx';
import { FriendsSection } from '../friends/FriendsSection.tsx';
import { Icon } from '../shell/Icon.tsx';
import { StickyBar, useScrolledAway } from '../shell/StickyBar.tsx';
import { Avatar } from './Avatar.tsx';
import { AvatarCropper } from './AvatarCropper.tsx';

const NAME_MAX = 20;
const BIO_MAX = 100;
const nameLength = (s: string) => Array.from(s.trim()).length;

// 「我」分頁（02 資訊架構）：頭像、暱稱、一句自我介紹、右上角設定入口、好友區塊；還沒安裝成 PWA 時多一列「加到主畫面」
export function MePage() {
  const identity = useMyIdentity();
  const avatar = useAvatar(identity.data?.user_id);
  const setAvatar = useSetAvatar();
  const save = useUpdateProfile();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const input = useRef<HTMLInputElement>(null);
  const compact = useScrolledAway();
  const [picked, setPicked] = useState<File | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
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
  }, [ready, hash]);

  if (identity.isError) {
    return <p role="alert" className="text-caption text-error">{t('me.loadError')}</p>;
  }
  if (!identity.data) {
    return <p className="text-caption text-ink-muted">{t('common.loading')}</p>;
  }
  const name = identity.data.display_name;
  const bio = identity.data.bio ?? '';
  const valid = nameLength(draft) >= 1 && nameLength(draft) <= NAME_MAX && nameLength(bioDraft) <= BIO_MAX;

  const startEdit = () => {
    setDraft(name);
    setBioDraft(bio);
    save.reset();
    setEditing(true);
  };
  const submit = (e: FormEvent, close: () => void) => {
    e.preventDefault();
    if (!valid) return;
    save.mutate({ displayName: draft, bio: bioDraft }, { onSuccess: close });
  };

  return (
    <section className="flex flex-col gap-3.5">
      <h1 className="sr-only">{t('tab.me')}</h1>
      <StickyBar className="pointer-events-none h-[calc(16px+env(safe-area-inset-top)+72px+4px)]">
        <div
          className={`me-bar-motion pointer-events-auto flex items-center gap-3.5 bg-bg px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-1 ${compact ? 'h-[calc(16px+env(safe-area-inset-top)+44px+4px)]' : 'h-[calc(16px+env(safe-area-inset-top)+72px+4px)]'}`}
        >
          <button
            type="button"
            aria-label={t('me.avatar.change')}
            disabled={setAvatar.isPending}
            onClick={() => input.current?.click()}
            className={`me-bar-motion relative shrink-0 rounded-full border-0 bg-transparent p-0 disabled:opacity-60 ${compact ? 'size-11' : 'size-[72px]'}`}
          >
            <span
              className={`me-bar-motion block size-[72px] origin-top-left ${compact ? 'scale-[0.6111]' : ''}`}
            >
              <Avatar photo={avatar.data} name={name} />
            </span>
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
            onClick={startEdit}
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
          <ListRow label={t('me.install')} onClick={() => setInstallOpen(true)} />
        </ListGroup>
      )}

      {editing && (
        <Sheet label={t('me.edit.title')} onClose={() => setEditing(false)} locked={save.isPending}>
          {(requestClose) => (
            <form onSubmit={(e) => submit(e, requestClose)} className="flex flex-col gap-2">
              <label className="sr-only" htmlFor="display-name">{t('me.name.label')}</label>
              <input
                id="display-name"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                aria-describedby="display-name-hint"
                className="h-11 w-full rounded-full border border-line bg-surface px-3 text-body text-ink"
              />
              <p id="display-name-hint" className="m-0 text-small text-ink-muted">
                {t('me.name.hint', { max: NAME_MAX })}
              </p>
              <label className="sr-only" htmlFor="bio">{t('me.bio.label')}</label>
              <textarea
                id="bio"
                value={bioDraft}
                rows={2}
                placeholder={t('me.bio.placeholder')}
                onChange={(e) => setBioDraft(e.target.value)}
                aria-describedby="bio-hint"
                className="w-full resize-none rounded-[24px] border border-line bg-surface px-4 py-3 text-body text-ink"
              />
              <p id="bio-hint" className="m-0 text-small text-ink-muted">
                {t('me.bio.hint', { max: BIO_MAX })}
              </p>
              {save.isError && (
                <p role="alert" className="m-0 text-small text-error">{t('me.name.error')}</p>
              )}
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={!valid || save.isPending}
                  className="h-11 flex-1 rounded-full border-0 bg-brand text-body font-bold text-on-brand disabled:opacity-50"
                >
                  {t('common.save')}
                </button>
                <button
                  type="button"
                  onClick={requestClose}
                  className="h-11 flex-1 rounded-full border border-line bg-surface text-body text-ink"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          )}
        </Sheet>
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
