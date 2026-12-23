import { useAvatar } from '../../data/hooks.ts';
import type { MutualFriend } from '../../data/friends.ts';
import { Avatar } from '../me/Avatar.tsx';
import { mutualText } from './mutualText.ts';

// 共同好友：最多兩顆疊在一起的小頭像，加「阿美、阿華的朋友」（最多兩行）
export function MutualLine({ mutuals, more }: { mutuals: MutualFriend[]; more: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex shrink-0">
        {mutuals.map((m, i) => (
          <MiniAvatar key={m.userId} friend={m} first={i === 0} />
        ))}
      </span>
      <span className="line-clamp-2 min-w-0 break-words text-small text-ink-muted">{mutualText(mutuals.map((m) => m.name), more)}</span>
    </span>
  );
}

// 第一顆往左 2px：外框和底色一樣看不見，照片才切齊上面的名字
function MiniAvatar({ friend, first }: { friend: MutualFriend; first: boolean }) {
  const avatar = useAvatar(friend.userId);
  return (
    <span className={`rounded-full border-2 border-solid border-surface ${first ? '-ml-0.5' : '-ml-2'}`}>
      <Avatar photo={avatar.data} name={friend.name} size={22} />
    </span>
  );
}
