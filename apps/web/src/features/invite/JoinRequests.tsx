// 「朋友還沒加入」段最上面（02 L〈想加入〉、17 畫面 11b）：看公開頁的人留下的名字。
// 產生邀請連結走一般的邀請（占一個名額），這一列移到下面「我發出的邀請」並展開；略過對方不會知道。
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { spaceBetween } from '@zhusha/core';
import { useState } from 'react';
import { acceptJoinRequest, dismissJoinRequest, type CreateInviteError, type JoinRequest } from '../../data/invite.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { RelativeTime } from '../../i18n/RelativeTime.tsx';
import { Button } from '../../ui/Button.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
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
        onInvited(r.inviteId); // 下面那一列直接展開，按「分享」傳給對方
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
      <ListGroup>
        {requests.data.map((r) => (
          <Row key={r.id} request={r} busy={busy} onAccept={() => accept.mutate(r.id)} onDismiss={() => dismiss.mutate(r.id)} />
        ))}
      </ListGroup>
      {error && <p role="alert" className="m-0 text-caption text-error">{t(`inviteFriends.error.${error}`)}</p>}
    </div>
  );
}

function Row({ request, busy, onAccept, onDismiss }: { request: JoinRequest; busy: boolean; onAccept: () => void; onDismiss: () => void }) {
  return (
    <div className="flex min-h-14 flex-wrap items-center justify-end gap-x-2 gap-y-1 px-3 py-2">
      {/* 名字是陌生人填的，可能很長又沒有空格 */}
      <span className="flex min-w-32 flex-1 flex-col">
        <span className="break-words text-list [overflow-wrap:anywhere]">
          <b>{request.name}</b>
          {spaceBetween(request.name, t('addFriends.join.wants'))}
          {t('addFriends.join.wants')}
        </span>
        <span className="break-words text-small text-ink-muted">
          {request.cookTitle && `${t('addFriends.join.from', { dish: request.cookTitle })}・`}
          <RelativeTime value={request.createdAt} />
        </span>
      </span>
      <Button variant="text" disabled={busy} onClick={onDismiss}>{t('addFriends.join.dismiss')}</Button>
      <Button variant="outline" size="md" disabled={busy} onClick={onAccept}>{t('addFriends.join.invite')}</Button>
    </div>
  );
}
