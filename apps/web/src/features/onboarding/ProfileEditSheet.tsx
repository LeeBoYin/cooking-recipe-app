import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAvatar, useMyIdentity, useSetAvatar, useUpdateProfile } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { AvatarCropper } from '../me/AvatarCropper.tsx';
import { Icon } from '../shell/Icon.tsx';

const NAME_MAX = 20;
const BIO_MAX = 100;
const nameLength = (s: string) => Array.from(s.trim()).length;

// 新手引導 ⑤ 的「改」：和「我」頁的編輯個人資料同一份欄位與文案（暱稱、一句自我介紹、換大頭貼），
// 用同一批資料函式與元件（Sheet、Avatar、AvatarCropper）。
export function ProfileEditSheet({ onClose }: { onClose: () => void }) {
  const identity = useMyIdentity();
  const avatar = useAvatar(identity.data?.user_id);
  const setAvatar = useSetAvatar();
  const save = useUpdateProfile();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [draft, setDraft] = useState(identity.data?.display_name ?? '');
  const [bioDraft, setBioDraft] = useState(identity.data?.bio ?? '');

  // 先預載 WebP 轉檔程式（iPhone 的 Safari 才需要）
  useEffect(() => {
    void preloadWebpEncoder().catch(() => undefined);
  }, []);

  const valid = nameLength(draft) >= 1 && nameLength(draft) <= NAME_MAX && nameLength(bioDraft) <= BIO_MAX;
  const submit = (e: FormEvent, close: () => void) => {
    e.preventDefault();
    if (!valid) return;
    save.mutate({ displayName: draft, bio: bioDraft }, { onSuccess: close });
  };

  return (
    <>
      <Sheet label={t('me.edit.title')} onClose={onClose} locked={save.isPending}>
        {(requestClose) => (
          <form onSubmit={(e) => submit(e, requestClose)} className="flex flex-col gap-2">
            <button
              type="button"
              aria-label={t('me.avatar.change')}
              disabled={setAvatar.isPending}
              onClick={() => input.current?.click()}
              className="relative mx-auto size-[72px] shrink-0 rounded-full border-0 bg-transparent p-0 disabled:opacity-60"
            >
              <Avatar photo={avatar.data} name={draft || identity.data?.display_name || ''} />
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
            {setAvatar.isError && <p role="alert" className="m-0 text-center text-small text-error">{t('me.avatar.error')}</p>}
            <label className="sr-only" htmlFor="onboarding-display-name">{t('me.name.label')}</label>
            <input
              id="onboarding-display-name"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-describedby="onboarding-display-name-hint"
              className="h-11 w-full rounded-full border border-line bg-surface px-3 text-body text-ink"
            />
            <p id="onboarding-display-name-hint" className="m-0 text-small text-ink-muted">
              {t('me.name.hint', { max: NAME_MAX })}
            </p>
            <label className="sr-only" htmlFor="onboarding-bio">{t('me.bio.label')}</label>
            <textarea
              id="onboarding-bio"
              value={bioDraft}
              rows={2}
              placeholder={t('me.bio.placeholder')}
              onChange={(e) => setBioDraft(e.target.value)}
              aria-describedby="onboarding-bio-hint"
              className="w-full resize-none rounded-[24px] border border-line bg-surface px-4 py-3 text-body text-ink"
            />
            <p id="onboarding-bio-hint" className="m-0 text-small text-ink-muted">
              {t('me.bio.hint', { max: BIO_MAX })}
            </p>
            {save.isError && <p role="alert" className="m-0 text-small text-error">{t('me.name.error')}</p>}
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
    </>
  );
}
