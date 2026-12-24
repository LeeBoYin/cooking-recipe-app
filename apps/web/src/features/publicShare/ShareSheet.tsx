// 2d 分享連結（02 L〈公開分享頁〉、17 畫面 2d）：自己那一筆的分享面板。
// 沒公開時三個選項：做成圖卡、建立公開連結、分享連結給煮啥的朋友；公開中只剩前兩個（一條連結傳給誰都可以）。第一次選公開連結時同一個面板換成確認，成功後換成連結與「分享」「複製」。
import { useEffect, useState } from 'react';
import { sharePreviewText } from '@zhusha/core';
import { enablePublicShare, publicShareUrl, uploadSharePreview, type ShareLink } from '../../data/publicShare.ts';
import { publicOrigin } from '../../data/publicOrigin.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { drawSharePreview } from '../../share/previewImage.ts';
import { shareOrCopy } from '../../share/shareLink.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Icon, type IconName } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';

// 預覽圖還沒好或做不出來時，貼出去的是全站預設的分享圖
const DEFAULT_IMAGE = '/og-v4.png';

// 傳公開連結：只傳網址，菜名與照片在預覽卡片上。要在點按鈕的當下呼叫（系統分享選單的限制）
export function useSharePublicLink() {
  const toast = useToast();
  return async (token: string) => {
    const r = await shareOrCopy(publicShareUrl(publicOrigin(), token));
    if (r === 'shared') track('public_share.shared', { channel: 'share' });
    else if (r === 'copied') {
      track('public_share.shared', { channel: 'copy' });
      toast(t('cook.share.copied'));
    } else if (r === 'failed') toast(t('cook.share.failed'));
  };
}

// 只複製公開連結，不打開系統分享選單
export function useCopyPublicLink() {
  const toast = useToast();
  return (token: string) =>
    navigator.clipboard.writeText(publicShareUrl(publicOrigin(), token)).then(
      () => {
        track('public_share.shared', { channel: 'copy' });
        toast(t('cook.share.copied'));
      },
      () => toast(t('cook.share.failed')),
    );
}

export interface ShareCook {
  id: string;
  title: string;
  subtitle: string | null;
  body: string | null;
  visibility: string;
}

type View = { step: 'choose' } | { step: 'confirm' } | { step: 'done'; token: string };

export function ShareSheet({
  cook,
  userId,
  authorName,
  link,
  onMakeCard,
  onShareFriends,
  onChanged,
  onClose,
}: {
  cook: ShareCook;
  userId: string;
  authorName: string;
  /** 公開中的連結；null 是沒公開，undefined 是還在讀 */
  link: ShareLink | null | undefined;
  onMakeCard: () => void;
  onShareFriends: () => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const sharePublic = useSharePublicLink();
  const copyPublicLink = useCopyPublicLink();
  const [view, setView] = useState<View>({ step: 'choose' });
  const [busy, setBusy] = useState(false);
  // 確認畫面上的預覽圖；按「公開」時上傳的就是這一張
  const [preview, setPreview] = useState<{ blob: Blob | null; url: string } | null>(null);
  const confirming = view.step === 'confirm';

  useEffect(() => {
    if (!confirming) return;
    let stale = false;
    let url = '';
    drawSharePreview(cook.id).then(
      (blob) => {
        if (stale) return;
        url = URL.createObjectURL(blob);
        setPreview({ blob, url });
      },
      () => {
        if (!stale) setPreview({ blob: null, url: DEFAULT_IMAGE });
      },
    );
    return () => {
      stale = true;
      if (url) URL.revokeObjectURL(url);
      setPreview(null);
    };
  }, [confirming, cook.id]);

  const publish = async () => {
    setBusy(true);
    try {
      const made = await enablePublicShare(cook.id);
      // 預覽圖傳不上去不擋公開：先用預設的分享圖，之後打開這一筆時再做
      if (preview?.blob) await uploadSharePreview(cook.id, userId, preview.blob).catch(() => undefined);
      track('public_share.enabled');
      setView({ step: 'done', token: made.token });
      onChanged();
    } catch {
      toast(t('publicShare.failed'));
    }
    setBusy(false);
  };

  const card = sharePreviewText({ title: cook.title, subtitle: cook.subtitle, body: cook.body, authorName });
  const title = view.step === 'confirm' ? t('publicShare.confirm.title') : view.step === 'done' ? t('publicShare.done.title') : t('publicShare.title');
  const friendsOnly = cook.visibility !== 'friends';

  return (
    <Sheet
      label={title}
      onClose={onClose}
      locked={busy}
      header={() => <h2 className="m-0 px-5 pb-3 text-card-title font-bold">{title}</h2>}
      footer={
        view.step === 'confirm'
          ? (close) => (
              <div className="flex gap-3">
                <Button variant="secondary" className="flex-1" disabled={busy} onClick={close}>
                  {t('common.cancel')}
                </Button>
                <Button className="flex-[2]" disabled={busy || !preview} onClick={() => void publish()}>
                  {t('publicShare.confirm.publish')}
                </Button>
              </div>
            )
          : view.step === 'done'
            ? () => (
                <Button className="w-full" onClick={() => void sharePublic(view.token)}>
                  {t('publicShare.share')}
                </Button>
              )
            : undefined
      }
    >
      {(close) => {
        if (view.step === 'done') {
          const url = publicShareUrl(publicOrigin(), view.token);
          return (
            <div className="relative mb-1 shrink-0">
              <input
                readOnly
                aria-label={t('publicShare.done.url')}
                value={url}
                onFocus={(e) => e.currentTarget.select()}
                className="h-12 w-full rounded-full border border-solid border-line bg-bg pr-12 pl-4 font-[inherit] text-caption text-ink"
              />
              <button
                type="button"
                aria-label={t('publicShare.copy')}
                onClick={() => void copyPublicLink(view.token)}
                className="absolute top-1 right-1 grid size-10 place-items-center rounded-full border-0 bg-surface-2 p-0 text-ink"
              >
                <Icon name="copy" size={20} />
              </button>
            </div>
          );
        }
        if (view.step === 'confirm') {
          return (
            <>
              <figure className="m-0 shrink-0 overflow-hidden rounded-card border border-solid border-line">
                {preview ? (
                  <img src={preview.url} alt={cook.title} className="block aspect-[1200/630] w-full bg-surface-2 object-cover" />
                ) : (
                  <span aria-hidden className="skeleton block aspect-[1200/630] w-full" />
                )}
                <figcaption className="flex flex-col gap-0.5 bg-surface-2 p-3">
                  <b className="line-clamp-1 text-list">{card.title}</b>
                  <span className="line-clamp-2 text-small text-ink-muted">{card.description}</span>
                </figcaption>
              </figure>
              <Visibility heading={t('publicShare.confirm.visible')} items={t('publicShare.confirm.visibleItems')} />
              <Visibility heading={t('publicShare.confirm.hidden')} items={t('publicShare.confirm.hiddenItems')} />
            </>
          );
        }
        return (
          <ListGroup>
            {/* 換頁時面板會自己關掉（Sheet） */}
            <Choice icon="collage" label={t('card.cook.title')} description={t('publicShare.cardDescription')} onClick={onMakeCard} />
            <Choice
              icon="link"
              label={t(link ? 'publicShare.copyLink' : 'publicShare.public')}
              description={friendsOnly ? t('publicShare.publicPrivateCook') : t('publicShare.publicDescription')}
              badge={link ? t('publicShare.on') : undefined}
              disabled={friendsOnly || link === undefined}
              onClick={() => {
                // 已經公開的直接複製同一條，不再問
                if (link) {
                  void copyPublicLink(link.token);
                  close();
                } else setView({ step: 'confirm' });
              }}
            />
            {!link && (
              <Choice
                icon="people"
                label={t('publicShare.friends')}
                description={t('publicShare.friendsDescription')}
                onClick={() => {
                  onShareFriends();
                  close();
                }}
              />
            )}
          </ListGroup>
        );
      }}
    </Sheet>
  );
}

function Choice({ icon, label, description, badge, disabled, onClick }: { icon: IconName; label: string; description: string; badge?: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      data-press="fill"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-14 w-full items-center gap-3 border-0 bg-transparent px-3 py-2 text-left font-[inherit] text-ink disabled:opacity-50"
    >
      <Icon name={icon} size={22} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-list">{label}</span>
        <span className="text-small text-ink-muted">{description}</span>
      </span>
      {badge && <span className="text-small text-ink-muted">{badge}</span>}
    </button>
  );
}

// 文字一行一項
function Visibility({ heading, items }: { heading: string; items: string }) {
  return (
    <section className="flex shrink-0 flex-col gap-1">
      <h3 className="m-0 text-caption font-normal text-ink-muted">{heading}</h3>
      <p className="m-0 whitespace-pre-line text-small leading-relaxed text-ink">{items}</p>
    </section>
  );
}
