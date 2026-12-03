import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { track } from '../../data/track.ts';
import { createMyInvite, getMyInvites, revokeMyInvite, type CreateInviteError } from '../../data/invite.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { shareOrCopy } from '../../share/shareLink.ts';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';

const QUERY_KEY = ['my-invites'];

// 「我 → 好友 → 邀請朋友」（02 M）：還剩幾個名額、產生連結（只顯示這一次）、還沒用的連結與撤銷。
// 名額少，大家才會只邀真的一起做菜的人，所以這裡刻意顯示數字；全站的人數上限不顯示。
export function InviteFriendsPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const invites = useQuery({ queryKey: QUERY_KEY, queryFn: getMyInvites });
  const [fresh, setFresh] = useState<string | null>(null);
  const [createError, setCreateError] = useState<CreateInviteError | null>(null);

  const create = useMutation({
    mutationFn: createMyInvite,
    onSuccess: (r) => {
      if (r.ok) {
        setFresh(r.url);
        setCreateError(null);
      } else setCreateError(r.error);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const revoke = useMutation({
    mutationFn: revokeMyInvite,
    onSuccess: () => {
      toast(t('inviteFriends.revoked'));
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: () => {
      toast(t('inviteFriends.revokeFailed'));
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  const message = fresh ? t('inviteFriends.message', { url: fresh }) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      track('invite.created', { channel: 'copy' });
      toast(t('inviteFriends.copied'));
    } catch {
      toast(t('inviteFriends.copyFailed'));
    }
  };
  // 系統分享選單；不支援時退回複製
  const share = async () => {
    const r = await shareOrCopy(message);
    if (r === 'copied') {
      track('invite.created', { channel: 'copy' });
      toast(t('inviteFriends.copied'));
    } else if (r === 'shared') track('invite.created', { channel: 'share' });
    else if (r === 'failed') toast(t('inviteFriends.copyFailed'));
  };

  const data = invites.data;
  const blocked = data ? data.siteFull || data.remaining <= 0 : true;

  return (
    <SubPage title={t('inviteFriends.title')}>
      {invites.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('inviteFriends.loadError')}</p>
      ) : !data ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <p className="m-0 text-bar font-bold">
              {data.siteFull
                ? t('inviteFriends.siteFull')
                : data.remaining > 0
                  ? t('inviteFriends.remaining', { count: data.remaining })
                  : t('inviteFriends.quotaUsed')}
            </p>
            <p className="m-0 text-caption text-ink-muted">{t('inviteFriends.hint')}</p>
          </div>

          <Button disabled={blocked || create.isPending} onClick={() => create.mutate()}>
            {t(create.isPending ? 'inviteFriends.creating' : 'inviteFriends.create')}
          </Button>
          {createError && (
            <p role="alert" className="m-0 text-caption text-error">{t(`inviteFriends.error.${createError}`)}</p>
          )}

          {fresh && (
            <section aria-label={t('inviteFriends.fresh.title')} className="flex flex-col gap-2 rounded-card bg-surface p-4">
              <b className="text-list">{t('inviteFriends.fresh.title')}</b>
              <p className="m-0 text-small text-ink-muted">{t('inviteFriends.fresh.hint')}</p>
              <textarea
                readOnly
                rows={5}
                value={message}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full resize-none rounded-[24px] border border-line bg-bg px-4 py-3 text-body leading-relaxed text-ink"
              />
              <div className="flex gap-2">
                <Button className="flex-1" onClick={() => void share()}>{t('inviteFriends.share')}</Button>
                <Button variant="secondary" className="flex-1" onClick={() => void copy()}>{t('inviteFriends.copy')}</Button>
              </div>
            </section>
          )}

          {data.invites.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-caption font-bold text-ink-muted">{t('inviteFriends.pending.title')}</h2>
              <ListGroup>
                {data.invites.map((i) => (
                  <div key={i.id} className="flex min-h-12 items-center gap-3 px-3 py-2">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="text-list">{t('inviteFriends.pending.created', { date: formatDate(i.createdAt, { dateStyle: 'medium' }) })}</span>
                      <span className="text-small text-ink-muted">{t('inviteFriends.pending.expires', { date: formatDate(i.expiresAt, { dateStyle: 'medium' }) })}</span>
                    </div>
                    <Button
                      variant="text"
                      disabled={revoke.isPending}
                      onClick={() => window.confirm(t('inviteFriends.revokeConfirm')) && revoke.mutate(i.id)}
                    >
                      {t('inviteFriends.revoke')}
                    </Button>
                  </div>
                ))}
              </ListGroup>
              <p className="m-0 text-small text-ink-muted">{t('inviteFriends.pending.hint')}</p>
            </section>
          )}
        </div>
      )}
    </SubPage>
  );
}
