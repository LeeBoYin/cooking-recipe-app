import type { ReactNode } from 'react';
import { FormattedMessage } from 'react-intl';
import { Link } from 'react-router';
import { Icon } from '../shell/Icon.tsx';
import { primeKeyboard } from '../../ui/primeKeyboard.ts';

// 食材與廚具共用的動作列：右邊「編輯」與「＋ 新增…」；左邊廚具是「快速盤點」，食材是篩選（`left`）。
// 都是圖示加文字、沒有外框；只有「新增」有淡淡的底色。編輯模式時「編輯」變「完成」。
export function ActionBar({
  inventory, left, addTo, addId, addFocuses = false, editing, canEdit, onToggleEdit,
}: {
  inventory?: { to: string; id: string };
  left?: ReactNode;
  addTo: string;
  addId: string;
  // 新增頁一進去就對焦輸入框時設 true：點的當下先叫出 iPhone 的鍵盤
  addFocuses?: boolean;
  editing: boolean;
  canEdit: boolean;
  onToggleEdit: () => void;
}) {
  const quiet = 'flex h-11 items-center gap-1 rounded-card border-0 bg-transparent px-2 text-caption font-bold text-ink-muted no-underline';
  return (
    <div className="flex items-center justify-between">
      {inventory && !editing && (
        <Link to={inventory.to} className={quiet}>
          <Icon name="zonePantry" size={18} />
          <FormattedMessage id={inventory.id} />
        </Link>
      )}
      {!editing && left}
      <div className="ml-auto flex items-center gap-1">
        {canEdit && (
          <button type="button" onClick={onToggleEdit} className={quiet}>
            <Icon name={editing ? 'check' : 'edit'} size={18} />
            <FormattedMessage id={editing ? 'kitchen.list.editDone' : 'kitchen.list.edit'} />
          </button>
        )}
        {!editing && (
          <Link to={addTo} onClick={addFocuses ? primeKeyboard : undefined} className="flex h-11 items-center gap-1 rounded-card bg-bulb-soft px-3 text-caption font-bold text-ink no-underline">
            <Icon name="plus" size={18} />
            <FormattedMessage id={addId} />
          </Link>
        )}
      </div>
    </div>
  );
}
