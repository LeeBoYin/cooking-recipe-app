import type { LookSuggestion } from '../../data/cooks.ts';
import type { Friend } from '../../data/friends.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { lookFriendOrder } from './look.ts';

// 請朋友來看的面板（02 K）：好友一人一列、勾選框；跟這道菜有關的朋友先列。勾了就生效，按「完成」只是收起來
export function LookInviteSheet({
  friends,
  failed,
  suggestions,
  selected,
  onChange,
  onClose,
}: {
  // 還在讀是 undefined
  friends: readonly Friend[] | undefined;
  failed: boolean;
  suggestions: readonly LookSuggestion[];
  selected: readonly string[];
  onChange: (ids: string[]) => void;
  onClose: () => void;
}) {
  const toggle = (id: string, on: boolean) => onChange(on ? [...selected, id] : selected.filter((x) => x !== id));
  return (
    <Sheet
      label={t('record.look.row')}
      onClose={onClose}
      footer={(close) => <Button className="w-full" onClick={close}>{t('record.look.done')}</Button>}
    >
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-card-title font-bold">{t('record.look.row')}</h2>
        <p className="m-0 text-small text-ink-muted">{t('record.look.hint')}</p>
      </div>
      {failed ? (
        <p role="alert" className="m-0 text-caption text-error">{t('record.look.loadError')}</p>
      ) : !friends ? (
        <RowsSkeleton />
      ) : friends.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('record.look.empty')}</p>
      ) : (
        <ListGroup>
          {lookFriendOrder(friends, suggestions).map(({ friend, reason }) => (
            <FriendCheck
              key={friend.friendId}
              friend={friend}
              reason={reason}
              checked={selected.includes(friend.friendId)}
              onChange={(on) => toggle(friend.friendId, on)}
            />
          ))}
        </ListGroup>
      )}
    </Sheet>
  );
}

function FriendCheck({ friend, reason, checked, onChange }: { friend: Friend; reason: LookSuggestion['reason'] | null; checked: boolean; onChange: (on: boolean) => void }) {
  const avatar = useAvatar(friend.friendId);
  return (
    <div className="px-3">
      <Checkbox
        boxEnd
        checked={checked}
        onChange={onChange}
        label={
          <span className="flex items-center gap-3">
            <Avatar photo={avatar.data} name={friend.displayName} size={40} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{friend.displayName}</span>
              {reason && <span className="text-small text-ink-muted">{t(`record.look.${reason}`)}</span>}
            </span>
          </span>
        }
      />
    </div>
  );
}
