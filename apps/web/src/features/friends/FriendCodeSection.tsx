import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useAvatar } from '../../data/hooks.ts';
import {
  findByFriendCode,
  getMyFriendCode,
  regenerateFriendCode,
  sendFriendRequestByCode,
  type FriendCodeLookup,
  type SendFriendRequestByCodeResult,
} from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { FriendCodeLineSkeleton } from '../../ui/Skeleton.tsx';
import { preloadCardPages } from '../card/cardPages.ts';
import { Avatar } from '../me/Avatar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { FRIENDS_KEY, FRIEND_CODE_KEY, REQUESTS_KEY } from './queries.ts';

const CODE_LENGTH = 6;
// 輸入時去掉空白、轉大寫、最多 6 個字（不分大小寫；後端另外再整理一次）
const normalize = (v: string) => v.replace(/\s/g, '').toUpperCase().slice(0, CODE_LENGTH);

// 「加好友」頁的上半段（02 I〈好友代號〉）：朋友已經在用煮啥，輸入朋友的 6 碼代號、看到頭像和暱稱、送出好友邀請；
// 下面是自己的代號（複製、重新產生），最右邊是「個人圖卡」。找不到或有封鎖都只說「找不到」。
export function FriendCodeSection() {
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  useEffect(preloadCardPages, []);
  const [input, setInput] = useState('');
  const [found, setFound] = useState<{ code: string; lookup: FriendCodeLookup } | null>(null);
  const [sent, setSent] = useState<SendFriendRequestByCodeResult | null>(null);

  const mine = useQuery({ queryKey: FRIEND_CODE_KEY, queryFn: getMyFriendCode });
  const find = useMutation({
    mutationFn: (code: string) => findByFriendCode(code),
    onSuccess: (lookup, code) => {
      setSent(null);
      setFound({ code, lookup });
    },
    onError: () => toast(t('friendCode.networkError')),
  });
  const send = useMutation({
    mutationFn: (code: string) => sendFriendRequestByCode(code),
    onSuccess: (result) => {
      if (result === 'requested' || result === 'befriended') track('friend.added', { via: 'friend_code' });
      // 包含送出的邀請
      void queryClient.invalidateQueries({ queryKey: REQUESTS_KEY });
      if (result === 'befriended') {
        void queryClient.invalidateQueries({ queryKey: FRIENDS_KEY });
        toast(t('friendCode.befriended', { name: found?.lookup.displayName ?? '' }));
      }
      setSent(result);
    },
    onError: () => toast(t('friendCode.networkError')),
  });
  const regenerate = useMutation({
    mutationFn: regenerateFriendCode,
    onSuccess: (code) => {
      queryClient.setQueryData(FRIEND_CODE_KEY, code);
      toast(t('friendCode.regenerated'));
    },
    onError: () => toast(t('friendCode.regenerateFailed')),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (input.length === CODE_LENGTH && !find.isPending) find.mutate(input);
  };
  const copy = async () => {
    if (!mine.data) return;
    try {
      await navigator.clipboard.writeText(mine.data);
      toast(t('friendCode.copied'));
    } catch {
      toast(t('friendCode.copyFailed'));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={submit} className="relative">
        <label htmlFor="friend-code-input" className="sr-only">{t('friendCode.input.label')}</label>
        <input
          id="friend-code-input"
          value={input}
          inputMode="text"
          enterKeyHint="search"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={CODE_LENGTH + 4}
          placeholder={t('friendCode.input.placeholder')}
          onChange={(e) => {
            setInput(normalize(e.target.value));
            setFound(null);
            setSent(null);
          }}
          className="h-12 w-full rounded-full border border-solid border-line bg-surface pl-4 pr-14 font-mono text-body uppercase tracking-widest text-ink placeholder:font-[inherit] placeholder:normal-case placeholder:tracking-normal placeholder:text-ink-muted"
        />
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2">
          <IconButton
            type="submit"
            icon="search"
            label={t('friendCode.find')}
            filled
            small
            disabled={input.length !== CODE_LENGTH || find.isPending}
          />
        </div>
      </form>

      {found && (
        <Result
          code={found.code}
          lookup={found.lookup}
          sent={sent}
          busy={send.isPending}
          onSend={() => send.mutate(found.code)}
        />
      )}

      <div className="flex min-h-11 items-center gap-1 text-caption text-ink-muted">
        {mine.isError ? (
          <span role="alert" className="text-error">{t('friendCode.loadError')}</span>
        ) : !mine.data ? (
          <FriendCodeLineSkeleton />
        ) : (
          <>
            <span>{t('friendCode.mine')}</span>
            <button
              type="button"
              onClick={() => void copy()}
              className="cursor-pointer border-0 bg-transparent p-0 font-mono text-caption font-bold tracking-wider text-ink"
            >
              {mine.data}
            </button>
            <Button variant="text" className="!text-brand-text" onClick={() => void copy()}>{t('friendCode.copy')}</Button>
            <Button
              variant="text"
              disabled={regenerate.isPending}
              onClick={() => window.confirm(t('friendCode.regenerateConfirm')) && regenerate.mutate()}
            >
              {t('friendCode.regenerate')}
            </Button>
          </>
        )}
        {/* 代號還在讀時就先放著。很窄的螢幕只留文字，一行才放得下 */}
        {!mine.isError && (
          <button
            type="button"
            onClick={() => void navigate('/me/card')}
            className="ml-auto flex min-h-11 shrink-0 items-center gap-1 border-0 bg-transparent p-0 text-caption font-bold text-brand-text"
          >
            <span className="flex max-[359px]:hidden"><Icon name="idCard" size={18} /></span>
            {t('card.profile.pageTitle')}
          </button>
        )}
      </div>
    </div>
  );
}

function Result({
  lookup,
  sent,
  busy,
  onSend,
}: {
  code: string;
  lookup: FriendCodeLookup;
  sent: SendFriendRequestByCodeResult | null;
  busy: boolean;
  onSend: () => void;
}) {
  if (lookup.result === 'not_found') {
    return <p role="alert" className="m-0 text-caption text-error">{t('friendCode.notFound')}</p>;
  }
  if (lookup.result === 'rate_limited') {
    return <p role="alert" className="m-0 text-caption text-error">{t('friendCode.rateLimited')}</p>;
  }
  return <Card lookup={lookup} sent={sent} busy={busy} onSend={onSend} />;
}

// 找到的人：頭像、暱稱、依和自己的關係換成對應的按鈕或說明
function Card({
  lookup,
  sent,
  busy,
  onSend,
}: {
  lookup: FriendCodeLookup;
  sent: SendFriendRequestByCodeResult | null;
  busy: boolean;
  onSend: () => void;
}) {
  const avatar = useAvatar(lookup.userId ?? undefined);
  const name = lookup.displayName ?? '';
  // 送出之後的結果優先；沒送出時看查到的狀態
  const state =
    sent === 'requested' || sent === 'already_requested'
      ? 'pending_sent'
      : sent === 'befriended' || sent === 'already_friends'
        ? 'friends'
        : sent === 'not_found' || sent === 'rate_limited'
          ? sent
          : lookup.result;
  return (
    <section aria-label={name} className="flex flex-col gap-3 rounded-card bg-surface p-4">
      <div className="flex items-center gap-3">
        <Avatar photo={avatar.data} name={name || '?'} size={48} />
        <b className="min-w-0 flex-1 break-words text-list">{name}</b>
      </div>
      {state === 'ok' && <Button disabled={busy} onClick={onSend}>{t('friendCode.send')}</Button>}
      {state === 'pending_received' && <Button disabled={busy} onClick={onSend}>{t('friendCode.accept')}</Button>}
      {state === 'pending_sent' && <p className="m-0 text-caption text-ink-muted">{t('friendCode.pendingSent', { name })}</p>}
      {state === 'friends' && <p className="m-0 text-caption text-ink-muted">{t('friendCode.friends')}</p>}
      {state === 'self' && <p className="m-0 text-caption text-ink-muted">{t('friendCode.self')}</p>}
      {state === 'not_found' && <p role="alert" className="m-0 text-caption text-error">{t('friendCode.notFound')}</p>}
      {state === 'rate_limited' && <p role="alert" className="m-0 text-caption text-error">{t('friendCode.rateLimited')}</p>}
    </section>
  );
}
