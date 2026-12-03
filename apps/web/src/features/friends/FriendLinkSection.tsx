import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { friendLinkUrl, getMyFriendLinkToken, regenerateFriendLink } from '../../data/friends.ts';
import { publicOrigin } from '../../data/publicOrigin.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { QrImage } from '../../ui/QrImage.tsx';
import { useToast } from '../shell/Toast.tsx';

const LINK_KEY = ['friend-link'] as const;

// 「加好友」頁的上半段（02 I）：朋友已經在用煮啥，給好友連結與 QR Code。
// 連結固定（任何裝置看到的都一樣）；重新產生時舊的立刻失效。QR Code 聚餐時讓朋友直接掃。
export function FriendLinkSection() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const link = useQuery({ queryKey: LINK_KEY, queryFn: getMyFriendLinkToken });
  const regenerate = useMutation({
    mutationFn: regenerateFriendLink,
    onSuccess: (token) => {
      queryClient.setQueryData(LINK_KEY, token);
      toast(t('friendLink.regenerated'));
    },
    onError: () => toast(t('friendLink.regenerateFailed')),
  });

  const origin = publicOrigin();
  const token = link.data;
  const url = token ? friendLinkUrl(origin, token) : '';
  const message = url ? t('friendLink.message', { url }) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast(t('friendLink.copied'));
    } catch {
      toast(t('friendLink.copyFailed'));
    }
  };
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const share = () => void navigator.share({ text: message }).catch(() => undefined);

  return (
    <>
      {link.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('friendLink.loadError')}</p>
      ) : !token ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col items-center gap-2 rounded-card bg-surface p-4">
            <QrImage text={friendLinkUrl(origin, token, 'qr')} label={t('friendLink.qr')} size={224} />
            <p className="m-0 text-small text-ink-muted">{t('friendLink.qrHint')}</p>
          </div>

          <textarea
            readOnly
            rows={4}
            value={message}
            aria-label={t('friendLink.title')}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full resize-none rounded-[24px] border border-line bg-surface px-4 py-3 text-body leading-relaxed text-ink"
          />
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => void copy()}>{t('friendLink.copy')}</Button>
            {canShare && <Button variant="secondary" className="flex-1" onClick={share}>{t('friendLink.share')}</Button>}
          </div>

          <Button
            variant="text"
            className="self-center"
            disabled={regenerate.isPending}
            onClick={() => window.confirm(t('friendLink.regenerateConfirm')) && regenerate.mutate()}
          >
            {t('friendLink.regenerate')}
          </Button>
        </div>
      )}
    </>
  );
}
