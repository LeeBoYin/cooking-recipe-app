import type { ReactNode } from 'react';
import { FormattedMessage } from 'react-intl';
import { Link } from 'react-router';
import { Icon } from '../shell/Icon.tsx';
import { primeKeyboard } from '../../ui/primeKeyboard.ts';

// 選取模式（只有食材有）：左邊「全選」、右邊「取消」
export type SelectMode = {
  active: boolean;
  canSelect: boolean;
  allShown: boolean; // 畫面上看得到的都選了
  onToggle: () => void; // 進入或離開選取模式
  onToggleAll: () => void;
};

// 食材與廚具共用的動作列：左邊「選取」（食材）接食材的篩選（`left`），右邊「＋ 新增…」。
// 都是圖示加文字、沒有外框；只有「新增」有淡淡的底色。選取模式時「新增」藏起來。
export function ActionBar({
  left, addTo, addId, addFocuses = false, select,
}: {
  left?: ReactNode;
  addTo: string;
  addId: string;
  // 新增頁一進去就對焦輸入框時設 true：點的當下先叫出 iPhone 的鍵盤
  addFocuses?: boolean;
  select?: SelectMode;
}) {
  const quiet = 'flex h-11 items-center gap-1 rounded-card border-0 bg-transparent px-2 font-[inherit] text-caption font-bold text-ink-muted no-underline';
  const selecting = select?.active ?? false;
  return (
    <div className="flex items-center justify-between">
      <div className="flex min-w-0 items-center gap-1">
        {select && (selecting || select.canSelect) && (
          <button type="button" onClick={selecting ? select.onToggleAll : select.onToggle} className={quiet}>
            <Icon name="select" size={18} />
            <FormattedMessage id={!selecting ? 'kitchen.list.select' : select.allShown ? 'kitchen.list.selectNone' : 'kitchen.list.selectAll'} />
          </button>
        )}
        {left}
      </div>
      <div className="ml-auto flex items-center gap-1">
        {select && selecting && (
          <button type="button" onClick={select.onToggle} className={quiet}>
            <Icon name="close" size={18} />
            <FormattedMessage id="kitchen.list.selectCancel" />
          </button>
        )}
        {!selecting && (
          <Link to={addTo} onClick={addFocuses ? primeKeyboard : undefined} className="flex h-11 items-center gap-1 rounded-card bg-bulb-soft px-3 text-caption font-bold text-ink no-underline">
            <Icon name="plus" size={18} />
            <FormattedMessage id={addId} />
          </Link>
        )}
      </div>
    </div>
  );
}
