import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';
import { Link } from 'react-router';
import type { ItemStatus } from '../pantry/status.ts';
import { Icon, type IconName } from '../shell/Icon.tsx';

const BADGE: Record<ItemStatus, { icon: IconName; cls: string }> = {
  expired: { icon: 'clock', cls: 'text-error' },
  soon: { icon: 'clock', cls: 'text-ink' },
  useSoon: { icon: 'bulb', cls: 'text-ink' },
  runningLow: { icon: 'batteryLow', cls: 'text-ink' },
};

const CORNER = 'flex size-6 items-center justify-center rounded-full border-2 border-bg bg-surface shadow-sm';
const MAX_BADGES = 3;
const BADGE_STEP = 10; // 疊在下面的每一個往左錯開幾 px

// 廚房清單的小卡片（食材、廚具共用）：圖示加名稱，不放標籤。
// 右上角是疊在一起的狀態小圖示（最重要的在最上層）。選取模式時點卡片是選取或取消，左上角是勾選圓圈。
export function ItemCard({
  to, name, visual, badges = [], flash = false, selection,
}: {
  to: string;
  name: string;
  visual: ReactNode;
  badges?: ItemStatus[]; // 依重要性排好
  flash?: boolean; // 剛剛被改到：底色閃一下
  selection?: { selected: boolean; onToggle: () => void }; // 給了就是選取模式
}) {
  const intl = useIntl();
  const stack = badges.slice(0, MAX_BADGES);
  const body = (
    <>
      {visual}
      <span className="w-full truncate text-center">{name}</span>
    </>
  );
  const color = selection?.selected ? 'border-ink bg-bulb-soft' : 'border-line bg-surface';
  const cls = `flex min-h-[112px] w-full flex-col items-center justify-center gap-2 rounded-card border px-1 py-1.5 text-small text-ink no-underline ${color}${flash ? ' card-flash' : ''}`;
  return (
    <li className="relative">
      {selection ? (
        <button type="button" aria-pressed={selection.selected} onClick={selection.onToggle} className={`${cls} font-[inherit]`}>
          {body}
          <span
            aria-hidden="true"
            className={`absolute top-1 left-1 flex size-5 items-center justify-center rounded-full border-2 ${selection.selected ? 'border-ink bg-ink text-surface' : 'border-line bg-surface'}`}
          >
            {selection.selected && <Icon name="check" size={12} />}
          </span>
        </button>
      ) : (
        <Link to={to} className={cls}>{body}</Link>
      )}
      {stack.length > 0 && (
        // 整疊是一張圖，只念一段文字
        <span
          role="img"
          aria-label={stack.map((b) => intl.formatMessage({ id: `kitchen.badge.${b}` })).join(intl.formatMessage({ id: 'kitchen.badge.separator' }))}
          className="pointer-events-none absolute -top-3 -right-3 size-6"
        >
          {stack.map((b, i) => (
            <span
              key={b}
              data-badge={b}
              style={{ right: i * BADGE_STEP, zIndex: MAX_BADGES - i }}
              className={`${CORNER} absolute top-0 ${BADGE[b].cls}`}
            >
              <Icon name={BADGE[b].icon} size={14} />
            </span>
          ))}
        </span>
      )}
    </li>
  );
}
