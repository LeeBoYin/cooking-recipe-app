// 2e 公開頁 /s/:token（02 L〈公開分享頁〉、17 畫面 2e）：不用登入。獨立打包，不進啟動檔與預先快取（04 ADR-07、vite.config.ts）。
// 內容只有 share 函式給的白名單欄位；登入的人只多查自己是不是會員。看得到這筆的朋友直接進 App 裡那一筆。
// 頁尾：沒加入的人是「我也想加入」，作者是「在煮啥打開」，看不到這筆的會員沒有頁尾。
import '../../i18n/inner.ts'; // 要在最前面：文字先補上
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { parseLink, sharePreviewText } from '@zhusha/core';
import { getMySettings, settingsExist } from '../../data/account.ts';
import { useSession } from '../../data/auth.ts';
import { photoFrameRatio } from '../../data/photoHints.ts';
import { fetchPublicCook, openShareLink, shareLinkQueryOptions, type PublicCook } from '../../data/publicShare.ts';
import { rememberShareReturn } from '../../data/shareReturn.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { PhotoDots } from '../../ui/PhotoDots.tsx';
import { scrollToPhoto } from '../../ui/photoDots.ts';
import { PinchZoomImage } from '../../ui/PinchZoomImage.tsx';
import { CookSkeleton } from '../../ui/Skeleton.tsx';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { dayLabel } from '../mine/model.ts';
import { JoinButton } from './JoinButton.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { ClocheIllustration } from '../shell/illustrations/index.tsx';

// 回首頁（沒登入是介紹頁）與回 App 都整頁重新載入：公開頁和登入後的 App 是兩套路由
const HOME = '/';
const TEXT_LINK = 'inline-flex min-h-11 items-center justify-center text-caption text-ink-muted underline underline-offset-2';

// 不收錄、點外部連結不帶出網址（裡面有 token）。Netlify 的回應標頭也會帶；Service Worker 給的快取頁面沒有，所以頁面自己再寫
function usePrivatePageMeta() {
  useEffect(() => {
    const metas = [
      ['robots', 'noindex'],
      ['referrer', 'no-referrer'],
    ].map(([name, content]) => {
      const meta = document.createElement('meta');
      meta.name = name!;
      meta.content = content!;
      document.head.appendChild(meta);
      return meta;
    });
    return () => metas.forEach((m) => m.remove());
  }, []);
}

export function PublicSharePage() {
  const { token = '' } = useParams();
  usePrivatePageMeta();
  const session = useSession();
  const userId = session?.user.id;
  // 照片網址一小時失效：半小時後回到畫面就重新讀（停止公開的也在這時變成看不到）
  const page = useQuery({ queryKey: ['public-cook', token], queryFn: () => fetchPublicCook(token), staleTime: 30 * 60_000 });
  const own = useQuery({
    queryKey: ['open-share', token, userId],
    queryFn: () => openShareLink(token),
    enabled: !!userId && !!page.data,
  });
  // 登入了不一定是會員：沒有邀請就用 Google 登入的人沒有註冊資料，照沒加入的人看待
  const member = useQuery({
    queryKey: ['is-member', userId],
    queryFn: () => settingsExist(getMySettings),
    enabled: !!userId && own.data === null,
  });
  const cook = page.data;
  // 分出作者和朋友：公開中的連結只有作者讀得到
  const mine = useQuery(shareLinkQueryOptions(own.data ?? ''));
  const redirectTo = own.data && mine.data === null ? own.data : null;
  // 公開頁和 App 是兩套路由，整頁換過去
  useEffect(() => {
    if (redirectTo) window.location.replace(`/cook/${redirectTo}`);
  }, [redirectTo]);

  useEffect(() => {
    if (cook) document.title = sharePreviewText({ title: cook.title, subtitle: cook.subtitle, body: cook.body, authorName: cook.authorName }).title;
  }, [cook]);

  // 還沒確定（或查不到）時不畫頁尾：按鈕不會換來換去，也不會叫會員再加入一次
  const footer = own.data ? 'open' : session === null || member.data === false ? 'join' : null;

  // 登入狀態、看不看得到、是不是作者都確定了才畫內容：要進 App 的人不會先閃過訪客版
  const deciding =
    !!cook &&
    (session === undefined ||
      (!!userId && own.isPending && own.fetchStatus === 'fetching') ||
      (!!own.data && mine.isPending && mine.fetchStatus === 'fetching') ||
      !!redirectTo);

  return (
    <div className="min-h-dvh bg-bg">
      <header className="mx-auto flex h-16 max-w-[560px] items-center px-4 pt-[env(safe-area-inset-top)]">
        <a href={HOME} aria-label={t('app.name')} className="inline-flex text-ink no-underline">
          <Wordmark label={t('app.name')} height={24} />
        </a>
      </header>
      <main className="mx-auto max-w-[560px] px-4 pb-[calc(32px+env(safe-area-inset-bottom))]">
        {page.isPending || deciding ? (
          <CookSkeleton />
        ) : cook === null ? (
          <EmptyState
            illustration={<ClocheIllustration />}
            body={t('publicPage.gone')}
            action={<a href={HOME} className={TEXT_LINK}>{t('publicPage.about')}</a>}
          />
        ) : !cook ? (
          <EmptyState body={t('publicPage.loadError')} action={<Button variant="secondary" onClick={() => void page.refetch()}>{t('common.loadMoreRetry')}</Button>} />
        ) : (
          <>
            <Content cook={cook} />
            {/* 只有一顆「在煮啥打開」時不套灰底 */}
            {footer && (
              <footer className={`mt-6 flex flex-col items-center gap-3 text-center ${footer === 'open' ? '' : 'rounded-card bg-surface p-4'}`}>
                {footer === 'open' ? (
                  <a href={`/cook/${own.data}`} className="inline-flex h-12 w-full items-center justify-center rounded-full bg-brand px-4 text-body font-bold text-on-brand no-underline">
                    {t('publicPage.openInApp')}
                  </a>
                ) : (
                  <>
                    <p className="m-0 w-full text-left text-caption leading-relaxed text-ink-muted">{t('publicPage.invite')}</p>
                    <JoinButton token={token} authorName={cook.authorName} onGone={() => void page.refetch()} />
                    {!userId && (
                      <a href="/login" onClick={() => rememberShareReturn(token)} className={TEXT_LINK}>{t('publicPage.login')}</a>
                    )}
                    <a href={HOME} className={TEXT_LINK}>{t('publicPage.about')}</a>
                  </>
                )}
              </footer>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Content({ cook }: { cook: PublicCook }) {
  const counts = [
    cook.reactorCount > 0 ? t('publicPage.reactors', { n: cook.reactorCount }) : null,
    cook.commentCount > 0 ? t('publicPage.comments', { n: cook.commentCount }) : null,
  ].filter(Boolean);
  return (
    <>
      <Photos photos={cook.photos} />
      <div className="mt-3 flex h-9 items-center gap-2.5">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-surface-2 text-list font-bold text-ink">
          {cook.authorAvatarUrl ? <img src={cook.authorAvatarUrl} alt="" className="size-full object-cover" /> : Array.from(cook.authorName)[0]}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <b className="truncate text-list">{cook.authorName}</b>
          <span className="text-small text-ink-muted">{dayLabel(cook.cookedOn)}</span>
        </div>
      </div>
      <h1 className="mt-3 mb-0 min-w-0 break-words text-[22px] leading-tight font-bold">{cook.title}</h1>
      {cook.subtitle && <p className="mt-1 mb-0 text-small text-ink-muted break-words">{cook.subtitle}</p>}
      {cook.continuesFriend && <p className="mt-1 mb-0 text-small text-ink-muted">{t('publicPage.continuesFriend')}</p>}
      <CookBody body={cook.body} className="mt-3 text-body" />
      {cook.references.length > 0 && (
        <div className="mt-4 flex flex-col gap-2">
          {cook.references.map((r) => {
            const parsed = parseLink(r.url);
            return (
              <AncestorCard
                key={r.url}
                reference
                ancestor={{
                  url: r.url,
                  kind: r.kind,
                  key: parsed.status === 'ok' ? parsed.key : '',
                  title: r.title,
                  thumbnail_url: r.thumbnailUrl,
                  site_name: r.siteName,
                  domain: r.domain,
                  embeddable: r.embeddable,
                }}
              />
            );
          })}
        </div>
      )}
      {counts.length > 0 && <p className="mt-4 mb-0 text-small text-ink-muted">{counts.join('・')}</p>}
    </>
  );
}

// 滿版照片輪播（和一筆紀錄頁同一套比例：照第一張，限制在 4:5～1.91:1）；網址是 share 函式簽好的
function Photos({ photos }: { photos: PublicCook['photos'] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const first = photos[0];
  if (!first) return null;
  return (
    <div className="-mx-4">
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth > 0) setIndex(Math.round(el.scrollLeft / el.clientWidth));
        }}
        style={{ aspectRatio: photoFrameRatio(first.width / first.height), touchAction: 'pan-x pan-y' }}
        className="flex snap-x snap-mandatory overflow-x-auto bg-surface [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {photos.map((p, i) => (
          <div key={i} className="relative size-full min-w-full snap-center overflow-hidden">
            <PinchZoomImage src={p.url} alt={t('cook.photoOf', { index: i + 1, total: photos.length })} className="size-full object-cover" />
          </div>
        ))}
      </div>
      <PhotoDots count={photos.length} index={index} onSelect={(i) => scrollToPhoto(scroller.current, i)} />
    </div>
  );
}
