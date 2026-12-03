import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { blockUser, removeFriend, setFriendMuted } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { useToast } from '../shell/Toast.tsx';
import { BLOCKS_KEY, FRIENDS_KEY, REQUESTS_KEY } from './queries.ts';

type Step = 'menu' | 'remove' | 'block';

// 好友（或收到邀請的人）的「⋯」面板：不看動態、移除好友、封鎖。
// 移除與封鎖先換成確認畫面；封鎖要說清楚「雙方互相看不到」。
export function PersonSheet({
  userId,
  name,
  kind,
  muted = false,
  onClose,
}: {
  userId: string;
  name: string;
  // friend：已經是好友；request：收到好友邀請、還沒確認（只能封鎖）
  kind: 'friend' | 'request';
  muted?: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>(kind === 'request' ? 'block' : 'menu');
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
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => removeFriend(userId),
    onSuccess: () => {
      track('friend.removed');
      toast(t('friends.remove.done', { name }));
      refresh();
    },
    onError: fail,
  });
  const block = useMutation({
    mutationFn: () => blockUser(userId),
    onSuccess: () => {
      track('friend.blocked');
      toast(t('friends.block.done', { name }));
      refresh();
    },
    onError: fail,
  });
  const busy = mute.isPending || remove.isPending || block.isPending;

  const confirm = (title: string, warn: string, action: string, run: () => void, close: () => void) => (
    <div className="flex flex-col gap-3">
      <h2 className="m-0 text-card-title font-bold">{title}</h2>
      <p className="m-0 text-caption text-ink-muted">{warn}</p>
      <div className="flex gap-3">
        <Button variant="secondary" className="flex-1" disabled={busy} onClick={close}>{t('common.cancel')}</Button>
        <Button variant="secondary" className="flex-[2] !text-error" disabled={busy} onClick={run}>{action}</Button>
      </div>
    </div>
  );

  return (
    <Sheet label={name} onClose={onClose} locked={busy}>
      {(close) => {
        // 做完就關面板（動畫結束才卸載）
        const then = (m: { mutate: (v: void, o: { onSuccess: () => void }) => void }) => () => m.mutate(undefined, { onSuccess: close });
        if (step === 'remove') {
          return confirm(t('friends.remove.title', { name }), t('friends.remove.warn'), t('friends.remove.confirm'), then(remove), close);
        }
        if (step === 'block') {
          return confirm(t('friends.block.title', { name }), t('friends.block.warn'), t('friends.block.confirm'), then(block), close);
        }
        return (
          <div className="flex flex-col gap-2">
            <h2 className="m-0 text-card-title font-bold">{name}</h2>
            <ListGroup>
              <ListRow label={t(muted ? 'friends.menu.unmute' : 'friends.menu.mute')} onClick={then(mute)} />
              <ListRow label={t('friends.menu.remove')} onClick={() => setStep('remove')} />
              <ListRow label={t('friends.menu.block')} danger onClick={() => setStep('block')} />
            </ListGroup>
            {!muted && <p className="m-0 text-small text-ink-muted">{t('friends.menu.muteHint')}</p>}
          </div>
        );
      }}
    </Sheet>
  );
}
