import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { listDrafts } from '../../data/cooks.ts';
import { signOut, useSession } from '../../data/auth.ts';
import { useAvatar, useMyIdentity, useSetAvatar, useUpdateDisplayName } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { InstallSheet } from '../../pwa/InstallSheet.tsx';
import { installMode } from '../../pwa/install.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { THEME_CHOICES, setTheme, useTheme } from '../../ui/theme.ts';
import { Icon } from '../shell/Icon.tsx';
import { Avatar } from './Avatar.tsx';
import { AvatarCropper } from './AvatarCropper.tsx';
import { MyDishes } from '../mine/MyDishes.tsx';
import { WishList } from '../wish/WishList.tsx';
import { maskEmail } from './maskEmail.ts';

const NAME_MAX = 20;
const nameLength = (s: string) => Array.from(s.trim()).length;

// 「我的」頁（02 資訊架構）：頭像與暱稱、安裝、帳號
export function MePage() {
  const identity = useMyIdentity();
  const avatar = useAvatar(identity.data?.user_id);
  const setAvatar = useSetAvatar();
  const rename = useUpdateDisplayName();
  const session = useSession();
  const navigate = useNavigate();
  const drafts = useQuery({ queryKey: ['drafts'], queryFn: listDrafts });
  const [tab, setTab] = useState<'mine' | 'wish' | 'friends'>('mine');
  const theme = useTheme();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [installOpen, setInstallOpen] = useState(false);
  // 還沒從主畫面打開、而且這個瀏覽器能教或能裝，才顯示入口
  const [canInstall] = useState(() => installMode() !== null);

  // 打開頁面時先預載 WebP 轉檔程式（iPhone 的 Safari 才需要）
  useEffect(() => {
    void preloadWebpEncoder().catch(() => undefined);
  }, []);

  if (identity.isError) {
    return <p role="alert" className="text-caption text-error">{t('me.loadError')}</p>;
  }
  if (!identity.data) {
    return <p className="text-caption text-ink-muted">{t('common.loading')}</p>;
  }
  const name = identity.data.display_name;
  const valid = nameLength(draft) >= 1 && nameLength(draft) <= NAME_MAX;

  const startEdit = () => {
    setDraft(name);
    rename.reset();
    setEditing(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    rename.mutate(draft, { onSuccess: () => setEditing(false) });
  };

  return (
    <section className="flex flex-col gap-3.5">
      <h1 className="sr-only">{t('tab.me')}</h1>
      <div className="flex items-center gap-3.5">
        <button
          type="button"
          aria-label={t('me.avatar.change')}
          disabled={setAvatar.isPending}
          onClick={() => input.current?.click()}
          className="relative size-[72px] shrink-0 rounded-full border-0 bg-transparent p-0 disabled:opacity-60"
        >
          <Avatar photo={avatar.data} name={name} />
          <span className="absolute -bottom-0.5 -right-0.5 grid size-7 place-items-center rounded-full border-2 border-bg bg-brand text-on-brand">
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

        {editing ? (
          <form onSubmit={submit} className="flex flex-1 flex-col gap-1">
            <label className="sr-only" htmlFor="display-name">{t('me.name.label')}</label>
            <input
              id="display-name"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              aria-describedby="display-name-hint"
              className="h-11 w-full rounded-card border border-line bg-surface px-3 text-body text-ink"
            />
            <p id="display-name-hint" className="m-0 text-small text-ink-muted">
              {t('me.name.hint', { max: NAME_MAX })}
            </p>
            {rename.isError && (
              <p role="alert" className="m-0 text-small text-error">{t('me.name.error')}</p>
            )}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={!valid || rename.isPending}
                className="h-11 flex-1 rounded-card border-0 bg-brand text-body font-bold text-on-brand disabled:opacity-50"
              >
                {t('common.save')}
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="h-11 flex-1 rounded-card border border-line bg-surface text-body text-ink"
              >
                {t('common.cancel')}
              </button>
            </div>
          </form>
        ) : (
          <>
            <b className="min-w-0 flex-1 break-words text-bar">{name}</b>
            <button
              type="button"
              aria-label={t('me.name.edit')}
              onClick={startEdit}
              className="grid size-11 place-items-center border-0 bg-transparent text-ink"
            >
              <Icon name="edit" size={20} />
            </button>
          </>
        )}
      </div>

      {setAvatar.isError && (
        <p role="alert" className="m-0 text-caption text-error">{t('me.avatar.error')}</p>
      )}

      {/* 有草稿時才出現的一列；沒有就不出現，也不顯示數量 */}
      {(drafts.data?.length ?? 0) > 0 && (
        <ListGroup>
          <ListRow icon="edit" label={t('mine.drafts')} onClick={() => void navigate('/drafts')} />
        </ListGroup>
      )}

      <Tabs
        variant="underline"
        label={t('mine.tab.label')}
        value={tab}
        onChange={setTab}
        items={[
          { id: 'mine', label: t('mine.tab.mine') },
          { id: 'wish', label: t('mine.tab.wish') },
          { id: 'friends', label: t('mine.tab.friends') },
        ]}
      />
      {tab === 'mine' ? (
        <MyDishes />
      ) : tab === 'wish' ? (
        <WishList />
      ) : (
        <p className="m-0 py-6 text-center text-caption text-ink-muted">{t('mine.tab.soon')}</p>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-caption text-ink-muted">{t('theme.label')}</span>
        <Tabs
          variant="segmented"
          label={t('theme.label')}
          value={theme}
          onChange={setTheme}
          items={THEME_CHOICES.map((id) => ({ id, label: t(`theme.${id}`) }))}
        />
      </div>

      <ListGroup>
        {canInstall && <ListRow label={t('me.install')} onClick={() => setInstallOpen(true)} />}
        <ListRow label={t('me.account')} value={session?.user.email ? maskEmail(session.user.email) : undefined} />
        <ListRow danger label={t('signOut')} onClick={() => void signOut()} />
      </ListGroup>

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
