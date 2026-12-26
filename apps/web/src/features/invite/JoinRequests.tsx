// 有人想加入煮啥（02 L〈想加入〉）：看公開頁的人留下的名字。「我和朋友」頁和「加好友」頁的「朋友還沒加入」段共用（17 畫面 11、11b）。
// 產生邀請連結走一般的邀請（占一個名額），移到「加好友」頁「我發出的邀請」並展開；略過對方不會知道。
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { acceptJoinRequest, dismissJoinRequest, type CreateInviteError, type JoinRequest } from '../../data/invite.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { RelativeTime } from '../../i18n/RelativeTime.tsx';
import { Button } from '../../ui/Button.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { useToast } from '../shell/Toast.tsx';
import { JOIN_REQUESTS_KEY, useJoinRequests } from './useJoinRequests.ts';

export function JoinRequests({ onInvited }: { onInvited: (inviteId: string) => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  // 別人隨時可能送進來，每次打開都重讀
  const requests = useJoinRequests({ fresh: true });
  const [error, setError] = useState<CreateInviteError | null>(null);
  const refresh = () =>
    Promise.all([queryClient.invalidateQueries({ queryKey: JOIN_REQUESTS_KEY }), queryClient.invalidateQueries({ queryKey: ['my-invites'] })]);

  const accept = useMutation({
    mutationFn: acceptJoinRequest,
    onSuccess: async (r) => {
      if (r.ok) {
        track('invite.created');
        track('join_request.handled', { action: 'invite' });
        setError(null);
        await refresh();
        onInvited(r.inviteId); // 那一格直接展開，按「分享」傳給對方
      } else {
        if (r.error === 'gone') toast(t('addFriends.join.gone'));
        else setError(r.error);
        void refresh();
      }
    },
  });
  const dismiss = useMutation({
    mutationFn: dismissJoinRequest,
    onSuccess: async () => {
      track('join_request.handled', { action: 'dismiss' });
      setError(null);
      await refresh();
    },
    onError: () => toast(t('addFriends.join.dismissFailed')),
  });

  if (requests.isError) return <p role="alert" className="m-0 text-caption text-error">{t('addFriends.join.loadError')}</p>;
  if (!requests.data || requests.data.length === 0) return null;
  const busy = accept.isPending || dismiss.isPending;
  return (
    <div className="flex flex-col gap-2">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {requests.data.map((r) => (
          <li key={r.id}>
            <JoinCard request={r} busy={busy} onAccept={() => accept.mutate(r.id)} onDismiss={() => dismiss.mutate(r.id)} />
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="m-0 text-caption text-error">{t(`inviteFriends.error.${error}`)}</p>}
    </div>
  );
}

// 樣子同好友邀請的卡片（AskCard）；對方還沒有帳號，所以沒有大頭貼、點不開
function JoinCard({ request, busy, onAccept, onDismiss }: { request: JoinRequest; busy: boolean; onAccept: () => void; onDismiss: () => void }) {
  return (
    <div className="flex flex-col rounded-card bg-surface pb-3">
      <div className="flex items-center gap-3 px-3 pb-2 pt-3">
        <Avatar name={request.name} size={56} />
        {/* 名字是陌生人填的，可能很長又沒有空格 */}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="line-clamp-2 text-body [overflow-wrap:anywhere]">{request.name}</b>
          <span className="break-words text-small text-ink-muted">
            {t('addFriends.join.wants')}
            {request.cookTitle && `・${t('addFriends.join.from', { dish: request.cookTitle })}`}
            {'・'}
            <RelativeTime value={request.createdAt} />
          </span>
        </span>
      </div>
      <div className="flex min-h-8 items-center justify-end gap-2 px-3">
        <Button variant="muted" disabled={busy} onClick={onDismiss}>{t('addFriends.join.dismiss')}</Button>
        <Button variant="outline" disabled={busy} onClick={onAccept}>{t('addFriends.join.invite')}</Button>
      </div>
    </div>
  );
}
