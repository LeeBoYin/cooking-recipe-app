import { useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router';
import { useAvatar, useMyIdentity } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { installMode } from '../../pwa/install.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { Icon, type IconName } from '../shell/Icon.tsx';
import { InstallStep } from './InstallStep.tsx';

// 小煙火：幾個彩色圓點，位置固定、不動
const SPARKS: { left: number; top: number; size: number; color: string }[] = [
  { left: 70, top: 70, size: 10, color: 'bg-brand' }, { left: 300, top: 60, size: 8, color: 'bg-error' },
  { left: 110, top: 40, size: 6, color: 'bg-ink' }, { left: 270, top: 120, size: 12, color: 'bg-brand' },
  { left: 60, top: 150, size: 7, color: 'bg-ink' }, { left: 320, top: 170, size: 6, color: 'bg-error' },
  { left: 150, top: 30, size: 8, color: 'bg-error' }, { left: 240, top: 30, size: 6, color: 'bg-brand' },
];

const TABS: { id: 'feed' | 'mine' | 'add' | 'wish' | 'me'; icon: IconName }[] = [
  { id: 'feed', icon: 'home' },
  { id: 'mine', icon: 'recipes' },
  { id: 'add', icon: 'plus' },
  { id: 'wish', icon: 'bulb' },
  { id: 'me', icon: 'people' },
];

// ⑤ 收尾（12 ⑤）：先謝謝使用者，再用一頁讓人知道底部分頁各做什麼；還沒安裝的再提醒一次。
export function DoneStep({ onStart }: { onStart: () => void }) {
  const navigate = useNavigate();
  const [showInstall, setShowInstall] = useState(false);
  const identity = useMyIdentity();
  const avatar = useAvatar(identity.data?.user_id);
  // 進到這一頁時決定一次，之後從安裝頁回來也不變
  const [canInstall] = useState(() => installMode() !== null);

  if (showInstall) {
    return <InstallStep onDone={() => setShowInstall(false)} onAutoSkip={() => setShowInstall(false)} />;
  }

  return (
    <div className="relative flex flex-1 flex-col gap-3">
      {SPARKS.map((s, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`pointer-events-none absolute rounded-full ${s.color}`}
          style={{ left: `${(s.left / 390) * 100}%`, top: s.top - 44, width: s.size, height: s.size } as CSSProperties}
        />
      ))}
      {identity.data && (
        <div className="relative flex items-center gap-3 rounded-card bg-surface px-3.5 py-2.5">
          <Avatar photo={avatar.data} name={identity.data.display_name} size={48} />
          <b className="min-w-0 flex-1 break-words text-list">{identity.data.display_name}</b>
          <IconButton icon="edit" size={18} small outline label={t('onboarding.done.profile.edit')} onClick={() => void navigate('/me/edit')} />
        </div>
      )}
      <h1 className="m-0 pt-1 text-center text-title">{t('onboarding.done.title')}</h1>
      <ul className="m-0 mt-1 flex list-none flex-col rounded-card bg-surface px-3.5 py-1">
        {TABS.map((tab) => (
          <li key={tab.id} className="flex items-center gap-3 py-2">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft">
              <Icon name={tab.icon} size={22} />
            </span>
            <span className="flex flex-col gap-0.5">
              <b className="text-list">{t(`onboarding.done.${tab.id}`)}</b>
              <span className="text-[13px] leading-snug text-ink-muted">{t(`onboarding.done.${tab.id}.body`)}</span>
            </span>
          </li>
        ))}
      </ul>
      {canInstall && (
        <button type="button" onClick={() => setShowInstall(true)} className="flex min-h-9 items-center justify-center border-0 bg-transparent font-[inherit] text-[14px] text-ink-muted underline underline-offset-4">
          {t('onboarding.done.install')}
        </button>
      )}
      <div className="mt-auto flex flex-col gap-1">
        <button type="button" onClick={onStart} className="h-12 rounded-full border-0 bg-brand font-[inherit] text-body font-bold text-on-brand">
          {t('onboarding.done.start')}
        </button>
      </div>
    </div>
  );
}
