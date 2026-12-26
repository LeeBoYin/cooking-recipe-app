import { useRef, useState, type MouseEvent } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { t } from '../../i18n/index.ts';
import { useFeedStatus } from '../feed/useFeed.ts';
import { useNewSuggestions } from '../friends/useNewSuggestions.ts';
import { useFriendRequests } from '../friends/useFriendRequests.ts';
import { useJoinRequests } from '../invite/useJoinRequests.ts';
import { backToTop } from '../../ui/PullToRefresh.tsx';
import { useBackLayer } from '../../ui/useBackLayer.ts';
import { AddSheet } from './AddSheet.tsx';
import { hasInAppBack } from './backStack.ts';
import { useBottomUi } from './bottomUi.ts';
import { Icon, type IconName } from './Icon.tsx';
import { useNavHidden } from './navVisibility.ts';

const SIDE_TAB = 'flex size-11 items-center justify-center justify-self-center rounded-full border-0 bg-transparent p-0 no-underline';

// 分頁只有圖示，名稱放在 aria-label；選取中是 40px 的 line 圓形底加實心圖示
function SideTab({
  to,
  icon,
  label,
  end,
  dot,
  dotTestId = 'feed-dot',
}: {
  to: string;
  icon: IconName;
  label: string;
  end?: boolean;
  // 圖示右上角的圓點（樣式和通知鈴鐺一樣）；label 要跟著講得出來
  dot?: boolean;
  dotTestId?: string;
}) {
  const { pathname } = useLocation();
  // 已經在這個分頁的首頁：不導頁，捲回最上面；動態已經在最上面時重新整理
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (pathname !== to) return;
    e.preventDefault();
    backToTop({ refresh: to === '/' });
  };
  // 分頁之間用 replace：不留瀏覽紀錄，返回鍵與左滑不會跨分頁；各分頁的捲動位置在 TransitionRouter 記
  return (
    <NavLink data-press="icon" to={to} replace end={end} aria-label={label} className={SIDE_TAB} onClick={onClick}>
      {({ isActive }) => (
        <span className={`relative flex size-10 items-center justify-center rounded-full ${isActive ? 'bg-line text-ink' : 'text-ink-muted'}`}>
          <Icon name={icon} solid={isActive} />
          {dot && (
            <span
              data-testid={dotTestId}
              className={`absolute top-1.5 right-1.5 box-content size-[9px] rounded-full border-2 border-solid bg-brand ${isActive ? 'border-line' : 'border-surface'}`}
            />
          )}
        </span>
      )}
    </NavLink>
  );
}

// 登入後的外殼：內容在上、底部分頁列在下（17 第四節）。分頁沒有標題列。
// 底部分頁列：浮在內容上面的膠囊，「動態」「我的菜」「＋」「想做」「我和朋友」五格等寬、只有圖示；
// 「＋」和其他分頁同樣式，點了開面板、不會變成選取中；「我和朋友」用朋友（people）圖示。
export function AppShell() {
  const [addOpen, setAddOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const hidden = useNavHidden();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // 分頁之間不留瀏覽紀錄，Android 在其他分頁返回會直接離開 App：先回動態，在動態再返回才離開
  useBackLayer('page', () => void navigate('/', { replace: true }), pathname !== '/' && !hasInAppBack(window.history.state));
  const hasNew = useFeedStatus(true).data?.hasNew === true;
  const hasRequests = (useFriendRequests(true).data?.length ?? 0) > 0;
  const hasJoins = (useJoinRequests({ poll: true }).data?.length ?? 0) > 0;
  const hasPeople = useNewSuggestions().data === true;
  const meLabel = hasRequests && hasJoins ? 'tab.meBoth' : hasRequests ? 'tab.meRequests' : hasJoins ? 'tab.meJoins' : hasPeople ? 'tab.mePeople' : 'tab.me';
  useBottomUi(navRef, hidden ? 0 : 60 + 16); // 分頁列高 60＋離底 16，更新提示放在它上面；收起時登記 0
  return (
    <div className="mx-auto min-h-dvh max-w-[560px] px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-[calc(60px+16px+16px)]">
      <Outlet />
      {/* will-change：讓分頁列一直待在自己的合成層。iOS 加到主畫面的 App 在慣性捲動中接上下一頁、或收起動畫正在跑時，
          偶爾會把 fixed 元素留在舊的捲動位置、卡在畫面中間 */}
      <nav
        ref={navRef}
        aria-label="main"
        inert={hidden}
        className={`nav-motion fixed inset-x-8 bottom-4 z-10 mx-auto grid h-[60px] will-change-[translate] max-w-[528px] grid-cols-5 items-center rounded-full border border-solid border-line bg-surface/85 shadow-[var(--nav-shadow)] backdrop-blur-md ${hidden ? 'translate-y-[calc(100%+16px+env(safe-area-inset-bottom))]' : ''}`}
      >
        <SideTab to="/" icon="home" label={t(hasNew ? 'tab.feedNew' : 'tab.feed')} dot={hasNew} end />
        <SideTab to="/dishes" icon="recipes" label={t('tab.mine')} />
        <button
          type="button"
          data-press="icon"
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
        <SideTab to="/me" icon="people" label={t(meLabel)} dot={hasRequests || hasJoins || hasPeople} dotTestId="requests-dot" />
      </nav>
      {addOpen && <AddSheet onClose={() => setAddOpen(false)} />}
    </div>
  );
}
