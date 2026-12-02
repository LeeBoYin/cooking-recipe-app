import { useState, type ReactNode } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Avatar } from '../me/Avatar.tsx';
import { AddSheet } from './AddSheet.tsx';
import { Icon, type IconName } from './Icon.tsx';

const SIDE_TAB = 'flex min-h-14 items-center justify-center no-underline';

// dot：右上角的 9px 圓點（有新通知時用，階段二才接資料）
function SideTab({
  to,
  icon,
  label,
  end,
  dot,
  avatar,
}: {
  to: string;
  icon: IconName;
  label: string;
  end?: boolean;
  dot?: boolean;
  avatar?: ReactNode;
}) {
  return (
    <NavLink to={to} end={end} className={SIDE_TAB}>
      {({ isActive }) => (
        <span
          className={`flex flex-col items-center gap-0.5 rounded-card px-2 py-1.5 ${isActive ? 'bg-surface-2 font-bold text-ink' : 'text-ink-muted'}`}
        >
          <span className="relative">
            {avatar ?? <Icon name={icon} />}
            {dot && (
              <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 size-[9px] rounded-full border-2 border-solid border-bg bg-brand box-content" />
            )}
          </span>
          <span className="text-tab">{label}</span>
        </span>
      )}
    </NavLink>
  );
}

// 登入後的外殼：內容在上、底部分頁列在下（17 第四節）。分頁沒有標題列。
// 底部分頁列：「動態」「我的菜」「＋」「想做」「我」五格等寬，中間是 48px 的 brand 圓形按鈕；
// 「我」顯示自己的大頭貼（沒有就用預設圖示）。
export function AppShell() {
  const [addOpen, setAddOpen] = useState(false);
  const userId = useSession()?.user.id;
  const avatar = useAvatar(userId);
  return (
    <div className="mx-auto min-h-dvh max-w-[560px] px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-[calc(88px+env(safe-area-inset-bottom))]">
      <Outlet />
      <nav
        aria-label="main"
        className="fixed inset-x-0 bottom-0 z-10 mx-auto grid max-w-[560px] grid-cols-5 items-center border-t border-solid border-divider bg-bg pb-[env(safe-area-inset-bottom)]"
      >
        <SideTab to="/" icon="home" label={t('tab.feed')} end />
        <SideTab to="/dishes" icon="recipes" label={t('tab.mine')} />
        <button
          type="button"
          aria-label={t('tab.add')}
          aria-haspopup="dialog"
          onClick={() => setAddOpen(true)}
          className="mx-auto grid size-12 place-items-center rounded-full border-0 bg-brand text-on-brand"
        >
          <Icon name="plus" size={26} />
        </button>
        <SideTab to="/wishes" icon="bulb" label={t('tab.wish')} />
        <SideTab
          to="/me"
          icon="me"
          label={t('tab.me')}
          avatar={avatar.data ? <Avatar photo={avatar.data} name="" size={24} /> : undefined}
        />
      </nav>
      {addOpen && <AddSheet onClose={() => setAddOpen(false)} />}
    </div>
  );
}
