import type { ReactNode } from 'react';
import type { MutualFriend } from '../../data/friends.ts';
import { useAvatar } from '../../data/hooks.ts';
import { Avatar } from '../me/Avatar.tsx';
import { MutualLine } from './MutualLine.tsx';

// 要不要加這個人（收到與送出的好友邀請、可能認識的人共用），一人一張，外觀同朋友卡片。
// 上面是頭像、暱稱、共同好友（沒有時寫 hint），點了開個人小卡；按鈕在下面靠右，名字才有整張卡片的寬度
export function AskCard({
  userId,
  name,
  mutuals,
  more,
  hint,
  corner,
  actions,
  onOpen,
}: {
  userId: string;
  name: string;
  mutuals: MutualFriend[];
  more: boolean;
  // 沒有共同好友時的那一行
  hint?: string;
  // 右上角的「選項」
  corner?: ReactNode;
  actions: ReactNode;
  onOpen: () => void;
}) {
  const avatar = useAvatar(userId);
  return (
    <div className="flex flex-col rounded-card bg-surface pb-3">
      <div className={`flex items-center gap-1 pl-3 ${corner ? 'pr-2' : 'pr-3'}`}>
        <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent px-0 pb-2 pt-3 text-left text-ink">
          <Avatar photo={avatar.data} name={name} size={56} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <b className="truncate text-body">{name}</b>
            {mutuals.length > 0 ? <MutualLine mutuals={mutuals} more={more} /> : hint && <span className="text-small text-ink-muted">{hint}</span>}
          </span>
        </button>
        {corner}
      </div>
      <div className="flex min-h-8 items-center justify-end gap-2 px-3">{actions}</div>
    </div>
  );
}
