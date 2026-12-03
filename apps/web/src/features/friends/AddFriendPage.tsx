import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { acceptFriendLink, previewFriendLink, type AcceptFriendLinkResult, type FriendLinkPreview } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { AuthLayout } from '../auth/AuthLayout.tsx';
import { FRIENDS_KEY, REQUESTS_KEY } from './queries.ts';

// 已經登入的人打開別人的好友連結（`/friend/:token`，02 I）：先看對方是誰，按了才送出好友邀請。
// 對方確認後才成為好友；對方之前已經邀請過你時，直接成為好友。
export function AddFriendPage() {
  const { token = '' } = useParams();
  const [search] = useSearchParams();
  const via = search.get('via') === 'qr' ? 'qr' : 'friend_link';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const preview = useQuery({ queryKey: ['friend-link-preview', token], queryFn: () => previewFriendLink(token), retry: false, staleTime: 0, gcTime: 0 });
  const accept = useMutation({
    mutationFn: () => acceptFriendLink(token),
    onSuccess: (result) => {
      if (result === 'requested' || result === 'befriended') track('friend.added', { via });
      void queryClient.invalidateQueries({ queryKey: FRIENDS_KEY });
      void queryClient.invalidateQueries({ queryKey: REQUESTS_KEY });
    },
  });
  const home = () => void navigate('/', { replace: true });

  if (preview.isError || accept.isError) {
    return (
      <AuthLayout title={t('addFriend.network.title')}>
        <p className="m-0 text-center text-list leading-relaxed text-ink-muted">{t('addFriend.network.body')}</p>
        <Button onClick={home}>{t('addFriend.home')}</Button>
      </AuthLayout>
    );
  }
  if (!preview.data) return <AuthLayout title={t('common.loading')}>{null}</AuthLayout>;

  const name = preview.data.displayName ?? '';
  // 送出之後換成結果畫面
  if (accept.data) return <Done result={accept.data} name={name} onHome={home} />;
  return <Choice preview={preview.data} name={name} busy={accept.isPending} onAccept={() => accept.mutate()} onHome={home} onMine={() => void navigate('/friend-link', { replace: true })} />;
}

function Choice({
  preview,
  name,
  busy,
  onAccept,
  onHome,
  onMine,
}: {
  preview: FriendLinkPreview;
  name: string;
  busy: boolean;
  onAccept: () => void;
  onHome: () => void;
  onMine: () => void;
}) {
  switch (preview.result) {
    case 'ok':
      return (
        <AuthLayout title={t('addFriend.ok.title', { name })}>
          <p className="m-0 text-center text-list leading-relaxed text-ink-muted">{t('addFriend.ok.body')}</p>
          <Button disabled={busy} onClick={onAccept}>{t('addFriend.ok.action')}</Button>
          <Button variant="text" onClick={onHome}>{t('addFriend.later')}</Button>
        </AuthLayout>
      );
    case 'pending_received':
      return (
        <AuthLayout title={t('addFriend.pendingReceived.title', { name })}>
          <p className="m-0 text-center text-list leading-relaxed text-ink-muted">{t('addFriend.pendingReceived.body')}</p>
          <Button disabled={busy} onClick={onAccept}>{t('addFriend.pendingReceived.action')}</Button>
          <Button variant="text" onClick={onHome}>{t('addFriend.later')}</Button>
        </AuthLayout>
      );
    case 'pending_sent':
      return (
        <Message title={t('addFriend.pendingSent.title')} body={t('addFriend.pendingSent.body', { name })} onHome={onHome} />
      );
    case 'friends':
      return <Message title={t('addFriend.friends.title')} body={t('addFriend.friends.body')} onHome={onHome} />;
    case 'self':
      return (
        <Message title={t('addFriend.self.title')} body={t('addFriend.self.body')} onHome={onHome}>
          <Button variant="secondary" onClick={onMine}>{t('addFriend.self.action')}</Button>
        </Message>
      );
    default:
      return <Message title={t('addFriend.invalid.title')} body={t('addFriend.invalid.body')} onHome={onHome} />;
  }
}

function Done({ result, name, onHome }: { result: AcceptFriendLinkResult; name: string; onHome: () => void }) {
  if (result === 'requested') {
    return <Message title={t('addFriend.requested.title')} body={t('addFriend.requested.body', { name })} onHome={onHome} />;
  }
  if (result === 'befriended') {
    return <Message title={t('addFriend.befriended.title')} body={t('addFriend.befriended.body', { name })} onHome={onHome} />;
  }
  if (result === 'already_requested') {
    return <Message title={t('addFriend.pendingSent.title')} body={t('addFriend.pendingSent.body', { name })} onHome={onHome} />;
  }
  if (result === 'already_friends') {
    return <Message title={t('addFriend.friends.title')} body={t('addFriend.friends.body')} onHome={onHome} />;
  }
  return <Message title={t('addFriend.invalid.title')} body={t('addFriend.invalid.body')} onHome={onHome} />;
}

function Message({ title, body, onHome, children }: { title: string; body: string; onHome: () => void; children?: React.ReactNode }) {
  return (
    <AuthLayout title={title}>
      <p className="m-0 text-center text-list leading-relaxed text-ink-muted">{body}</p>
      {children}
      <Button onClick={onHome}>{t('addFriend.home')}</Button>
    </AuthLayout>
  );
}
