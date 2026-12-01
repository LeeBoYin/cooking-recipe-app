import { FormattedMessage } from 'react-intl';
import { NavLink, Outlet } from 'react-router';
import { Icon, type IconName } from './Icon.tsx';

const TABS: { to: string; icon: IconName; label: string; end?: boolean }[] = [
  { to: '/', icon: 'home', label: 'tab.feed', end: true },
  { to: '/me', icon: 'me', label: 'tab.me' },
];

// 登入後的外殼：內容在上、底部分頁列在下（17 第四節）。分頁沒有標題列。
export function AppShell() {
  return (
    <div className="mx-auto min-h-dvh max-w-[560px] px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-[calc(88px+env(safe-area-inset-bottom))]">
      <Outlet />
      <nav
        aria-label="main"
        className="fixed inset-x-0 bottom-0 z-10 mx-auto grid max-w-[560px] grid-cols-2 items-end bg-surface pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              `flex min-h-14 items-center justify-center no-underline ${isActive ? 'font-bold text-ink' : 'text-ink-muted'}`
            }
          >
            {({ isActive }) => (
              <span className={`flex flex-col items-center gap-0.5 rounded-2xl px-3 py-1.5 ${isActive ? 'bg-bulb-soft' : ''}`}>
                <Icon name={tab.icon} />
                <span className="text-tab">
                  <FormattedMessage id={tab.label} />
                </span>
              </span>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
