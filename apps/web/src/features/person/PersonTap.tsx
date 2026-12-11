import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { listFriends } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { PersonCard } from '../friends/PersonCard.tsx';
import { FRIENDS_KEY } from '../friends/queries.ts';
import { useToast } from '../shell/Toast.tsx';

// 頭像與名字的入口（02 I〈朋友的頁面〉）：好友 → 朋友的頁面；不是好友 → 個人小卡；自己 → 「我」。
// userId 是空的（匿名、刪除帳號、彼此有封鎖由呼叫的人傳空的）就不能點。
// 不能放在另一個按鈕或連結裡面
export function PersonTap({
  userId,
  name,
  className = '',
  label,
  already,
  onSent,
  children,
}: {
  userId: string | null | undefined;
  name: string;
  className?: string;
  // 只有頭像時給讀屏軟體的名字
  label?: string;
  // 個人小卡開啟時就已經送出邀請
  already?: 'sent';
  onSent?: () => void;
  children: ReactNode;
}) {
  const me = useSession()?.user.id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [card, setCard] = useState(false);

  if (!userId) return <span className={className}>{children}</span>;

  const open = async () => {
    if (userId === me) {
      void navigate('/me');
      return;
    }
    try {
      const friends = await queryClient.fetchQuery({ queryKey: FRIENDS_KEY, queryFn: listFriends, staleTime: 30_000 });
      if (friends.some((f) => f.friendId === userId)) void navigate(`/people/${userId}`);
      else setCard(true);
    } catch {
      toast(t('friends.actionFailed'));
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label={label}
        onClick={() => void open()}
        className={`border-0 bg-transparent p-0 text-left font-[inherit] text-[length:inherit] text-inherit ${className}`}
      >
        {children}
      </button>
      {card && <PersonCard userId={userId} name={name} already={already} onSent={onSent} onClose={() => setCard(false)} />}
    </>
  );
}
