import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { blockUser, removeFriend, respondFriendRequest, setFriendLookMuted, setFriendMuted } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { useToast } from '../shell/Toast.tsx';
import { BLOCKS_KEY, FRIENDS_KEY, REQUESTS_KEY } from './queries.ts';

type Step = 'menu' | 'remove' | 'block';

// 好友（或收到邀請的人）的「選項」面板：好友有不看動態、不收他的「請你來看」、移除好友、封鎖；
// 收到邀請的人有刪除邀請、封鎖。移除與封鎖先跳確認對話框，封鎖要說清楚「雙方互相看不到」；刪除邀請不確認（不通知對方、對方可以再送）。
export function PersonSheet({
  userId,
  name,
  kind,
  friendshipId,
  muted = false,
  lookMuted = false,
  onChanged,
  onClose,
}: {
  userId: string;
  name: string;
  // friend：已經是好友；request：收到好友邀請、還沒確認（刪除邀請、封鎖；要帶 friendshipId）
  kind: 'friend' | 'request';
  friendshipId?: string;
  muted?: boolean;
  lookMuted?: boolean;
  // 做完之後通知外面（朋友的頁面移除或封鎖完要離開）
  onChanged?: (action: 'mute' | 'remove' | 'block') => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>('menu');
  const toast = useToast();
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: FRIENDS_KEY });
    void queryClient.invalidateQueries({ queryKey: REQUESTS_KEY });
    void queryClient.invalidateQueries({ queryKey: BLOCKS_KEY });
  };
  const fail = () => {
    toast(t('friends.actionFailed'));
    refresh();
  };

  const mute = useMutation({
    mutationFn: () => setFriendMuted(userId, !muted),
    onSuccess: () => {
      if (!muted) track('friend.muted');
      toast(t(muted ? 'friends.mute.off' : 'friends.mute.on', { name }));
      refresh();
      onChanged?.('mute');
    },
    onError: fail,
  });
  const lookMute = useMutation({
    mutationFn: () => setFriendLookMuted(userId, !lookMuted),
    onSuccess: () => {
      toast(t(lookMuted ? 'friends.lookMute.off' : 'friends.lookMute.on', { name }));
      refresh();
      onChanged?.('mute');
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => removeFriend(userId),
    onSuccess: () => {
      track('friend.removed');
      toast(t('friends.remove.done', { name }));
      refresh();
      onChanged?.('remove');
    },
    onError: fail,
  });
  const block = useMutation({
    mutationFn: () => blockUser(userId),
    onSuccess: () => {
      track('friend.blocked');
      toast(t('friends.block.done', { name }));
      refresh();
      onChanged?.('block');
    },
    onError: fail,
  });
  const decline = useMutation({
    mutationFn: () => respondFriendRequest(friendshipId ?? '', false),
    onSuccess: (result) => {
      toast(t(result === 'gone' ? 'friends.requests.gone' : 'friends.requests.declined'));
      refresh();
      onChanged?.('remove');
    },
    onError: fail,
  });
  const busy = decline.isPending || mute.isPending || lookMute.isPending || remove.isPending || block.isPending;

  // 移除與封鎖的確認是畫面中間的對話框，不是面板裡的下一步
  if (step !== 'menu') {
    const action = step === 'remove' ? remove : block;
    return (
      <ConfirmDialog
        title={t(`friends.${step}.title`, { name })}
        body={t(`friends.${step}.warn`)}
        cancelLabel={t('common.cancel')}
        confirmLabel={t(`friends.${step}.confirm`)}
        busy={busy}
        onConfirm={(close) => action.mutate(undefined, { onSuccess: close })}
        onClose={onClose}
      />
    );
  }

  return (
    <Sheet label={name} onClose={onClose} locked={busy}>
      {(close) => {
        // 做完就關面板（動畫結束才卸載）
        const then = (m: { mutate: (v: void, o: { onSuccess: () => void }) => void }) => () => m.mutate(undefined, { onSuccess: close });
        return (
          <div className="flex flex-col gap-2">
            <h2 className="m-0 text-card-title font-bold">{name}</h2>
            {kind === 'request' ? (
              <ListGroup>
                <ListRow label={t('friends.menu.decline')} onClick={then(decline)} />
                <ListRow label={t('friends.menu.block')} danger onClick={() => setStep('block')} />
              </ListGroup>
            ) : (
              <ListGroup>
                <ListRow label={t(muted ? 'friends.menu.unmute' : 'friends.menu.mute')} onClick={then(mute)} />
                <ListRow label={t(lookMuted ? 'friends.menu.lookUnmute' : 'friends.menu.lookMute')} onClick={then(lookMute)} />
                <ListRow label={t('friends.menu.remove')} onClick={() => setStep('remove')} />
                <ListRow label={t('friends.menu.block')} danger onClick={() => setStep('block')} />
              </ListGroup>
            )}
            {kind === 'friend' && !muted && <p className="m-0 text-small text-ink-muted">{t('friends.menu.muteHint')}</p>}
          </div>
        );
      }}
    </Sheet>
  );
}
