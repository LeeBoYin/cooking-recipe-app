import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useAvatar, useMyIdentity, useSetAvatar, useUpdateProfile } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { Button } from '../../ui/Button.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { ProfileEditSkeleton } from '../../ui/Skeleton.tsx';
import { TextField } from '../../ui/TextField.tsx';
import { Icon } from '../shell/Icon.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { Avatar } from './Avatar.tsx';
import { AvatarCropper } from './AvatarCropper.tsx';

const NAME_MAX = 20;
const BIO_MAX = 100;
const nameLength = (s: string) => Array.from(s.trim()).length;

// 編輯個人資料（內頁）：大頭貼、暱稱、一句自我介紹。「我和朋友」頁與新手引導 ⑤ 共用這一頁。
// 大頭貼點了選照片、進全螢幕的裁切畫面，回來還在這一頁。
export function ProfileEditPage() {
  const navigate = useNavigate();
  const identity = useMyIdentity();
  const avatar = useAvatar(identity.data?.user_id);
  const setAvatar = useSetAvatar();
  const save = useUpdateProfile();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [bioDraft, setBioDraft] = useState<string | null>(null);

  useUnsavedEdits(
    picked !== null ||
      (!!identity.data &&
        ((draft !== null && draft !== identity.data.display_name) || (bioDraft !== null && bioDraft !== (identity.data.bio ?? '')))),
  );

  // 先預載 WebP 轉檔程式（iPhone 的 Safari 才需要）
  useEffect(() => {
    void preloadWebpEncoder().catch(() => undefined);
  }, []);

  if (identity.isError) {
    return <SubPage title={t('me.edit.title')}><p role="alert" className="text-caption text-error">{t('me.loadError')}</p></SubPage>;
  }
  if (!identity.data) {
    return <SubPage title={t('me.edit.title')}><ProfileEditSkeleton /></SubPage>;
  }

  const name = draft ?? identity.data.display_name;
  const bio = bioDraft ?? identity.data.bio ?? '';
  const valid = nameLength(name) >= 1 && nameLength(name) <= NAME_MAX && nameLength(bio) <= BIO_MAX;
  // 直接用網址進來（沒有上一頁）就回「我」
  const back = () => void ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/me', { replace: true }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    save.mutate({ displayName: name, bio }, { onSuccess: back });
  };

  return (
    <SubPage title={t('me.edit.title')}>
      <form onSubmit={submit} className="flex flex-col gap-3.5">
        <button
          type="button"
          aria-label={t('me.avatar.change')}
          disabled={setAvatar.isPending}
          onClick={() => input.current?.click()}
          className="relative mx-auto size-[72px] shrink-0 rounded-full border-0 bg-transparent p-0 disabled:opacity-60"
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
        {setAvatar.isError && <p role="alert" className="m-0 text-center text-caption text-error">{t('me.avatar.error')}</p>}

        <div className="flex flex-col gap-1">
          <TextField label={t('me.name.label')} value={name} onChange={(e) => setDraft(e.target.value)} aria-describedby="display-name-hint" />
          <p id="display-name-hint" className="m-0 text-small text-ink-muted">{t('me.name.hint', { max: NAME_MAX })}</p>
        </div>
        <div className="flex flex-col gap-1">
          <MultilineInput label={t('me.bio.label')} value={bio} onChange={setBioDraft} maxLength={BIO_MAX} placeholder={t('me.bio.placeholder')} minHeight={72} />
          <p className="m-0 text-small text-ink-muted">{t('me.bio.hint', { max: BIO_MAX })}</p>
        </div>

        {save.isError && <p role="alert" className="m-0 text-small text-error">{t('me.name.error')}</p>}
        <Button type="submit" disabled={!valid || save.isPending}>{t('common.save')}</Button>
      </form>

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
    </SubPage>
  );
}
