import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAvatar } from '../../data/hooks.ts';
import { listFriends } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { createMyInvite, getMyInvites, revokeMyInvite, type CreateInviteError, type InviteSlot } from '../../data/invite.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { shareOrCopy } from '../../share/shareLink.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { FRIENDS_KEY } from '../friends/queries.ts';
import { PersonCard } from '../friends/PersonCard.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';

const QUERY_KEY = ['my-invites'];
const shortDate = (v: string) => formatDate(v, { month: 'long', day: 'numeric' });

// 「加好友」頁的下半段（02 M〈邀請連結〉）：朋友還沒加入。「我發出的邀請」：有幾個名額就排幾格，依產生的順序編號。
// 已經有人用的格子顯示對方的名字與頭像（之後移除好友或封鎖了也一樣；封鎖時不能點開）；
// 還沒有人用的格子點了展開連結（隨時能再傳）；空格子產生新的連結。名額少，大家才會只邀真的一起做菜的人，所以顯示數字。
export function InviteSection() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const invites = useQuery({ queryKey: QUERY_KEY, queryFn: getMyInvites });
  const [openId, setOpenId] = useState<string | null>(null);
  const [createError, setCreateError] = useState<CreateInviteError | null>(null);

  const create = useMutation({
    mutationFn: createMyInvite,
    onSuccess: async (r) => {
      if (r.ok) {
        track('invite.created');
        setCreateError(null);
        await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
        setOpenId(r.id); // 產生之後那一格直接展開
      } else {
        setCreateError(r.error);
        void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      }
    },
  });
  const revoke = useMutation({
    mutationFn: revokeMyInvite,
    onSuccess: () => {
      toast(t('inviteFriends.revoked'));
      setOpenId(null);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: () => {
      toast(t('inviteFriends.revokeFailed'));
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  const data = invites.data;
  if (invites.isError) {
    return <p role="alert" className="m-0 text-caption text-error">{t('inviteFriends.loadError')}</p>;
  }
  if (!data) return <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>;

  const emptyCount = Math.max(data.quota - data.slots.length, 0);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <p className="m-0 text-caption text-ink-muted">
          {data.siteFull
            ? t('inviteFriends.siteFull')
            : data.remaining > 0
              ? t('inviteFriends.remaining', { count: data.remaining })
              : t('inviteFriends.quotaUsed')}
        </p>
      </div>

      <ListGroup>
        {data.slots.map((slot, i) =>
          slot.status === 'accepted' ? (
            <AcceptedRow key={slot.id} index={i + 1} slot={slot} />
          ) : (
            <PendingRow
              key={slot.id}
              index={i + 1}
              slot={slot}
              open={openId === slot.id}
              onToggle={() => setOpenId(openId === slot.id ? null : slot.id)}
              revoking={revoke.isPending}
              onRevoke={() => window.confirm(t('inviteFriends.revokeConfirm')) && revoke.mutate(slot.id)}
            />
          ),
        )}
        {Array.from({ length: emptyCount }, (_, k) => (
          <div key={`empty-${k}`} className="flex min-h-12 items-center gap-3 px-3 py-2">
            <Number n={data.slots.length + k + 1} />
            <button
              type="button"
              disabled={data.siteFull || create.isPending}
              onClick={() => create.mutate()}
              className="flex-1 border-0 bg-transparent p-0 text-left font-[inherit] text-list font-bold text-brand-text disabled:opacity-50"
            >
              {t(create.isPending ? 'inviteFriends.creating' : 'inviteFriends.create')}
            </button>
          </div>
        ))}
      </ListGroup>

      {createError && (
        <p role="alert" className="m-0 text-caption text-error">{t(`inviteFriends.error.${createError}`)}</p>
      )}
      {data.siteFull && emptyCount > 0 && (
        <p className="m-0 text-small text-ink-muted">{t('inviteFriends.siteFullHint')}</p>
      )}
      <p className="m-0 text-small text-ink-muted">{t('inviteFriends.hint')}</p>
    </div>
  );
}

function Number({ n }: { n: number }) {
  return (
    <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center text-caption text-ink-muted">{n}</span>
  );
}

// 已經有人用的格子：頭像、暱稱、「已加入・12月3日」；沒有封鎖時點了開個人小卡
function AcceptedRow({ index, slot }: { index: number; slot: Extract<InviteSlot, { status: 'accepted' }> }) {
  const avatar = useAvatar(slot.userId ?? undefined);
  const friends = useQuery({ queryKey: FRIENDS_KEY, queryFn: listFriends });
  const [card, setCard] = useState(false);
  const name = slot.displayName ?? t('inviteFriends.joined.unknown');
  const clickable = !slot.blocked && slot.userId !== null;
  const body = (
    <>
      <Avatar photo={avatar.data} name={name} size={36} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="break-words text-list">{name}</span>
        <span className="text-small text-ink-muted">{t('inviteFriends.joined', { date: shortDate(slot.acceptedAt) })}</span>
      </span>
    </>
  );
  return (
    <div>
      <div className="flex min-h-12 items-center gap-3 px-3 py-2">
        <Number n={index} />
        {clickable ? (
          <button
            type="button"
            onClick={() => setCard(true)}
            className="flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 text-left font-[inherit] text-ink"
          >
            {body}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
        )}
      </div>
      {card && slot.userId && (
        <PersonCard
          userId={slot.userId}
          name={name}
          already={friends.data?.some((f) => f.friendId === slot.userId) ? 'friend' : undefined}
          onClose={() => setCard(false)}
        />
      )}
    </div>
  );
}

// 還沒有人用的格子：「還沒有人用」與到期日；展開後是一行唯讀的連結、分享、複製、撤銷
function PendingRow({
  index,
  slot,
  open,
  onToggle,
  revoking,
  onRevoke,
}: {
  index: number;
  slot: Extract<InviteSlot, { status: 'pending' }>;
  open: boolean;
  onToggle: () => void;
  revoking: boolean;
  onRevoke: () => void;
}) {
  const toast = useToast();
  // 分享帶一句邀請的話加連結；複製只複製連結
  const share = async () => {
    const r = await shareOrCopy(t('inviteFriends.message', { url: slot.url }));
    if (r === 'copied') {
      track('invite.shared', { channel: 'copy' });
      toast(t('inviteFriends.copied'));
    } else if (r === 'shared') track('invite.shared', { channel: 'share' });
    else if (r === 'failed') toast(t('inviteFriends.copyFailed'));
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(slot.url);
      track('invite.shared', { channel: 'copy' });
      toast(t('inviteFriends.copied'));
    } catch {
      toast(t('inviteFriends.copyFailed'));
    }
  };
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-12 w-full items-center gap-3 border-0 bg-transparent px-3 py-2 text-left font-[inherit] text-ink"
      >
        <Number n={index} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-list">{t('inviteFriends.pending.title')}</span>
          <span className="text-small text-ink-muted">{t('inviteFriends.pending.expires', { date: shortDate(slot.expiresAt) })}</span>
        </span>
        <Icon name={open ? 'down' : 'right'} size={18} className="text-ink-muted" />
      </button>
      {open && (
        <div className="flex flex-col gap-3 px-3 pb-3">
          <input
            readOnly
            value={slot.url}
            aria-label={t('inviteFriends.linkLabel')}
            onFocus={(e) => e.currentTarget.select()}
            className="h-12 w-full rounded-full border border-solid border-line bg-bg px-4 text-body text-ink"
          />
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => void share()}>{t('inviteFriends.share')}</Button>
            <Button variant="secondary" className="flex-1" onClick={() => void copy()}>{t('inviteFriends.copy')}</Button>
          </div>
          <Button variant="text" className="self-center !text-error" disabled={revoking} onClick={onRevoke}>
            {t('inviteFriends.revoke')}
          </Button>
        </div>
      )}
    </div>
  );
}
