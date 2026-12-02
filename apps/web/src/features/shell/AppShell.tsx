import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { t } from '../../i18n/index.ts';
import { AddSheet } from './AddSheet.tsx';
import { Icon, type IconName } from './Icon.tsx';

const SIDE_TAB = 'flex min-h-14 items-center justify-center no-underline';

function SideTab({ to, icon, label, end }: { to: string; icon: IconName; label: string; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={SIDE_TAB}>
      {({ isActive }) => (
        <span
          className={`flex flex-col items-center gap-0.5 rounded-card px-4 py-1.5 ${isActive ? 'bg-surface-2 font-bold text-ink' : 'text-ink-muted'}`}
        >
          <Icon name={icon} />
          <span className="text-tab">{label}</span>
        </span>
      )}
    </NavLink>
  );
}

// 登入後的外殼：內容在上、底部分頁列在下（17 第四節）。分頁沒有標題列。
// 底部分頁列：「動態」「＋」「我的」三格等寬，中間是 48px 的 brand 圓形按鈕。
export function AppShell() {
  const [addOpen, setAddOpen] = useState(false);
  return (
    <div className="mx-auto min-h-dvh max-w-[560px] px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-[calc(88px+env(safe-area-inset-bottom))]">
      <Outlet />
      <nav
        aria-label="main"
        className="fixed inset-x-0 bottom-0 z-10 mx-auto grid max-w-[560px] grid-cols-3 items-center border-t border-solid border-divider bg-bg pb-[env(safe-area-inset-bottom)]"
      >
        <SideTab to="/" icon="home" label={t('tab.feed')} end />
        <button
          type="button"
          aria-label={t('tab.add')}
          aria-haspopup="dialog"
          onClick={() => setAddOpen(true)}
          className="mx-auto grid size-12 place-items-center rounded-full border-0 bg-brand text-on-brand"
        >
          <Icon name="plus" size={26} />
        </button>
        <SideTab to="/me" icon="me" label={t('tab.me')} />
      </nav>
      {addOpen && <AddSheet onClose={() => setAddOpen(false)} />}
    </div>
  );
}
