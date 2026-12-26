import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { getMyFriendCode } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import { FriendCodeLineSkeleton } from '../../ui/Skeleton.tsx';
import { preloadCardPages } from '../card/cardPages.ts';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { FRIEND_CODE_KEY } from './queries.ts';

// 「我和朋友」頁頭像下面的一行小字：好友代號加複製與「個人圖卡」（02 I〈好友代號〉、17 的「8 我」）。讀取中占一樣高的位置，讀不到就不顯示
export function FriendCodeLine() {
  const toast = useToast();
  const navigate = useNavigate();
  useEffect(preloadCardPages, []);
  const code = useQuery({ queryKey: FRIEND_CODE_KEY, queryFn: getMyFriendCode });
  if (code.isPending) return <FriendCodeLineSkeleton />;
  if (!code.data) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code.data);
      toast(t('friendCode.copied'));
    } catch {
      toast(t('friendCode.copyFailed'));
    }
  };
  return (
    <div className="flex items-center gap-1 text-caption text-ink-muted">
      <span>{t('friendCode.mine')}</span>
      <b className="font-mono tracking-wider text-ink">{code.data}</b>
      <IconButton icon="copy" label={t('friendCode.copy')} small size={18} onClick={() => void copy()} />
      <button
        type="button"
        onClick={() => void navigate('/me/card')}
        className="ml-auto flex min-h-11 -my-1 items-center gap-1 border-0 bg-transparent p-0 text-caption font-bold text-brand-text"
      >
        <Icon name="idCard" size={18} />
        {t('card.profile.pageTitle')}
      </button>
    </div>
  );
}
