import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Avatar } from '../me/Avatar.tsx';
import { AddSheet } from './AddSheet.tsx';
import { useBottomUi } from './bottomUi.ts';
import { Icon, type IconName } from './Icon.tsx';
import { useNavHidden } from './navVisibility.ts';

const SIDE_TAB = 'flex size-11 items-center justify-center justify-self-center rounded-full border-0 bg-transparent p-0 no-underline';

// 分頁只有圖示，名稱放在 aria-label；選取中是 40px 的 surface-2 圓形底
function SideTab({
  to,
  icon,
  label,
  end,
  avatar,
}: {
  to: string;
  icon: IconName;
  label: string;
  end?: boolean;
  avatar?: ReactNode;
}) {
  const { pathname } = useLocation();
  // 已經在這個分頁的首頁：不導頁，平滑捲回最上面（減少動態時直接跳）
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (pathname !== to) return;
    e.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  };
  return (
    <NavLink to={to} end={end} aria-label={label} className={SIDE_TAB} onClick={onClick}>
      {({ isActive }) => (
        <span className={`flex size-10 items-center justify-center rounded-full ${isActive ? 'bg-surface-2 text-ink' : 'text-ink-muted'}`}>
          {avatar ?? <Icon name={icon} />}
        </span>
      )}
    </NavLink>
  );
}

// 登入後的外殼：內容在上、底部分頁列在下（17 第四節）。分頁沒有標題列。
// 底部分頁列：浮在內容上面的膠囊，「動態」「我的菜」「＋」「想做」「我」五格等寬、只有圖示；
// 「＋」和其他分頁同樣式，點了開面板、不會變成選取中；「我」顯示自己的大頭貼（沒有就用預設圖示）。
export function AppShell() {
  const [addOpen, setAddOpen] = useState(false);
  const userId = useSession()?.user.id;
  const avatar = useAvatar(userId);
  const navRef = useRef<HTMLElement>(null);
  const hidden = useNavHidden();
  useBottomUi(navRef, hidden ? 0 : 60 + 16); // 分頁列高 60＋離底 16，提示放在它上面；收起時登記 0
  return (
    <div className="mx-auto min-h-dvh max-w-[560px] px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-[calc(60px+16px+16px)]">
      <Outlet />
      <nav
        ref={navRef}
        aria-label="main"
        inert={hidden}
        className={`nav-motion fixed inset-x-4 bottom-4 z-10 mx-auto grid h-[60px] max-w-[528px] grid-cols-5 items-center rounded-full border border-solid border-line bg-surface/85 shadow-[var(--nav-shadow)] backdrop-blur-md ${hidden ? 'translate-y-[calc(100%+16px+env(safe-area-inset-bottom))]' : ''}`}
      >
        <SideTab to="/" icon="home" label={t('tab.feed')} end />
        <SideTab to="/dishes" icon="recipes" label={t('tab.mine')} />
        <button
          type="button"
          aria-label={t('tab.add')}
          aria-haspopup="dialog"
          onClick={() => setAddOpen(true)}
          className={SIDE_TAB}
        >
          <span className="flex size-10 items-center justify-center rounded-full text-ink-muted">
            <Icon name="plus" />
          </span>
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
