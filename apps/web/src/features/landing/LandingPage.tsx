import '../../i18n/inner.ts'; // 要在最前面：文字先補上
import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  rememberInviteToken,
  signInWithGoogle,
  type InviteError,
  type OpenedInvite,
} from '../../data/invite.ts';
import { t } from '../../i18n/index.ts';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { ErrorLine, primaryButton, secondaryButton } from '../auth/AuthLayout.tsx';
import { InAppBrowserNotice } from '../auth/InAppBrowserNotice.tsx';
import { isInAppBrowser } from '../auth/loginMethods.ts';
import { BAR_FADE } from '../shell/barFade.ts';
import { InviterAvatar, InviterPreview } from './InviterPreview.tsx';
import {
  CookTogetherArt,
  FlowingThread,
  FriendsCookArt,
  HandUnderline,
  PrepBoardArt,
  SavedNotesArt,
  SmallCircleArt,
  TableDishesArt,
} from './LandingIllustrations.tsx';
import { useActiveChapter, useScrollRevealFallback } from './useReveal.ts';
import { PrivacyLink } from '../privacy/PrivacyPage.tsx';
import './landing.css';

export type LandingInviteState =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'valid'; token: string; invite: OpenedInvite }
  | { kind: 'error'; error: InviteError };

const ERROR_KEY: Partial<Record<InviteError, 'invite.used' | 'invite.expired' | 'invite.network'>> = {
  invite_used: 'invite.used',
  invite_expired: 'invite.expired',
  network: 'invite.network',
};

export function LandingPage({
  inviteState = { kind: 'none' },
  onRetryInvite,
}: {
  inviteState?: LandingInviteState;
  onRetryInvite?: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useScrollRevealFallback(rootRef);

  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const inApp = isInAppBrowser(navigator.userAgent);
  const validInvite = inviteState.kind === 'valid' ? inviteState : null;
  const inviterName = validInvite?.invite.inviterName ?? null;
  const inviterAvatarUrl = validInvite?.invite.inviterAvatarUrl ?? null;
  const previewCooks = validInvite?.invite.previewCooks ?? [];
  const hasPreview = Boolean(validInvite && previewCooks.length > 0);
  const chapterCount = hasPreview ? 8 : 7;
  const activeChapter = useActiveChapter(rootRef, chapterCount);

  async function onJoinWithGoogle() {
    if (!validInvite || pending) return;
    setPending(true);
    setFailed(false);
    rememberInviteToken(validInvite.token);
    const result = await signInWithGoogle();
    if (result) {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <div ref={rootRef} className="min-h-dvh bg-bg text-ink">
      {/* 左側章節閱讀進度小圓點：避開右側捲動條，純視覺不擋單手滑動 */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-1/2 left-2 z-10 flex -translate-y-1/2 flex-col items-center gap-2.5 sm:left-5"
      >
        {Array.from({ length: chapterCount }, (_, i) => (
          <span key={i} className="landing-dot" data-active={i === activeChapter ? 'true' : undefined} />
        ))}
      </div>

      {/* 貼頂導覽列：左邊字標、右邊既有使用者的登入入口 */}
      <header className={`sticky top-0 z-20 pt-[env(safe-area-inset-top)] ${BAR_FADE}`}>
        <div className="mx-auto flex h-16 max-w-[560px] items-center justify-between px-5">
          <Wordmark label={t('app.name')} height={24} />
          <Link
            to="/login"
            className="inline-flex min-h-11 items-center rounded-full px-3 text-list text-ink-muted no-underline transition-colors hover:text-ink"
          >
            {t('landing.header.signIn')}
          </Link>
        </div>
      </header>

      <main className="mx-auto flex max-w-[560px] flex-col px-5 pb-[calc(64px+env(safe-area-inset-bottom))]">
        {/* 邀請連結失效／過期／網路失敗的柔和提示：不擋住下方介紹 */}
        {inviteState.kind === 'error' && (
          <InviteErrorBanner error={inviteState.error} onRetry={onRetryInvite} />
        )}

        {/* 首屏：邀請者名片（有受邀時）＋ 圖卡 1 ＋ 餐桌插畫 ＋ 向下滑動引導 */}
        <section data-chapter="" className="flex min-h-[calc(100dvh-76px)] flex-col items-center gap-7 py-8 text-center">
          {inviteState.kind === 'loading' && (
            <div
              role="status"
              aria-label={t('common.loading')}
              className="skeleton h-11 w-56 rounded-full"
            />
          )}

          {validInvite && (
            <div className="landing-hero-in inline-flex max-w-full items-center gap-2.5 rounded-full bg-surface py-1.5 pr-4 pl-2">
              {inviterName && <InviterAvatar name={inviterName} url={inviterAvatarUrl} size={34} />}
              <span className="truncate text-caption text-ink">
                {inviterName
                  ? t('landing.invitedBy', { name: inviterName })
                  : t('landing.invitedGeneric')}
              </span>
            </div>
          )}

          {/* 名稱要是頁面上看得到的文字、也是 h1：Google 的品牌驗證拿它和同意畫面的名稱比對 */}
          <div className="landing-hero-in flex flex-col items-center">
            <h1 className="landing-title m-0 text-[32px] text-ink">{t('app.name')}</h1>
            <p className="landing-title mt-1 mb-0 text-[19px] text-ink-muted">{t('landing.hero.tagline')}</p>
          </div>

          {/* 大標、內文、插圖（受邀時再加按鈕）一組，放在名稱和向下提示的正中間 */}
          <div className="flex w-full flex-1 flex-col items-center justify-center gap-7">
            <div className="landing-hero-in flex flex-col items-center">
              <h2 className="landing-title m-0 whitespace-pre-line text-[34px] text-ink sm:text-[40px]">
                {t('landing.card1.title')}
              </h2>
              <HandUnderline hero className="mt-3 w-44 sm:w-52" />
              <p className="mt-6 mb-0 whitespace-pre-line text-[16px] leading-[1.85] text-ink-muted">
                {t('landing.card1.body')}
              </p>
            </div>

            <div className="landing-hero-in-delay pt-1">
              <TableDishesArt className="w-44 sm:w-48" />
            </div>

            {/* 受邀者如果聽朋友講完就想直接加入，首屏就有捷徑，不必被迫滑到底 */}
            {validInvite && !inApp && (
              <div className="landing-hero-in-delay flex w-full max-w-[320px] flex-col items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void onJoinWithGoogle()}
                  className={`${primaryButton} w-full`}
                >
                  {t('landing.cta.joinGoogle')}
                </button>
                {failed && <ErrorLine id="signIn.error.googleOther" />}
              </div>
            )}

            {validInvite && inApp && (
              <div className="landing-hero-in-delay w-full max-w-[360px] text-left">
                <InAppBrowserNotice />
              </div>
            )}
          </div>

          <div className="flex flex-col items-center gap-1 pt-4 text-small text-ink-muted">
            <span>{t(validInvite ? 'landing.scrollHint.invited' : 'landing.scrollHint')}</span>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="landing-nudge"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </div>
        </section>

        <FlowingThread />

        {/* 章節 2：圖卡 2 ＋ 圖卡 3 */}
        <div data-chapter="">
          <StoryChapter
            title={t('landing.card2.title')}
            body={t('landing.card2.body')}
          />

          <StoryChapter
            art={<FriendsCookArt className="w-44 sm:w-48" />}
            title={t('landing.card3.title')}
            body={t('landing.card3.body')}
            compactTop
          />
        </div>

        <FlowingThread flip />

        {/* 章節 3：圖卡 4 */}
        <div data-chapter="">
          <StoryChapter
            art={<SmallCircleArt className="w-44 sm:w-48" />}
            title={t('landing.card4.title')}
            body={t('landing.card4.body')}
          />
        </div>

        {/* ★ 受邀限定・精簡預覽：邀請者最近煮了什麼（無紀錄或無受邀時自動省略） */}
        {hasPreview && (
          <div data-chapter="">
            <InviterPreview
              inviterName={inviterName}
              inviterAvatarUrl={inviterAvatarUrl}
              cooks={previewCooks}
            />
          </div>
        )}

        <FlowingThread />

        {/* 章節 4：圖卡 5 */}
        <div data-chapter="">
          <StoryChapter
            art={<PrepBoardArt className="w-48 sm:w-52" />}
            title={t('landing.card5.title')}
            body={t('landing.card5.body')}
          />
        </div>

        <FlowingThread flip />

        {/* 章節 5：圖卡 6 */}
        <div data-chapter="">
          <StoryChapter
            art={<SavedNotesArt className="w-44 sm:w-48" />}
            title={t('landing.card6.title')}
            body={t('landing.card6.body')}
          />
        </div>

        <FlowingThread />

        {/* 章節 6：圖卡 7 */}
        <div data-chapter="">
          <StoryChapter
            art={<CookTogetherArt className="w-48 sm:w-52" />}
            title={t('landing.card7.title')}
            body={t('landing.card7.body')}
          />
        </div>

        <FlowingThread flip />

        {/* 結尾幕：圖卡 8 ＋ 字標 ＋ 行動區 */}
        <section
          data-chapter=""
          data-reveal=""
          className="landing-reveal flex flex-col items-center gap-6 pt-8 pb-6 text-center"
        >
          <div className="flex flex-col items-center">
            <h2 className="landing-title m-0 whitespace-pre-line text-[34px] text-ink sm:text-[40px]">
              {t('landing.card8.title')}
            </h2>
            <HandUnderline className="mt-3 w-44 sm:w-52" />
            <p className="mt-6 mb-0 whitespace-pre-line text-[16px] leading-[1.85] text-ink-muted">
              {t('landing.card8.body')}
            </p>
          </div>

          <div className="py-2">
            <Wordmark label={t('app.name')} height={32} />
          </div>

          {validInvite ? (
            <div className="flex w-full max-w-[360px] flex-col gap-3 pt-2">
              {inApp ? (
                <div className="text-left">
                  <InAppBrowserNotice />
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void onJoinWithGoogle()}
                    className={`${primaryButton} w-full`}
                  >
                    {t('landing.cta.joinGoogle')}
                  </button>
                  {failed && <ErrorLine id="signIn.error.googleOther" />}
                </>
              )}
              <p className="m-0 text-left text-small leading-relaxed text-ink-muted">
                {t('signup.googleHint')}
              </p>
              {inviterName && (
                <p className="m-0 text-left text-small leading-relaxed text-ink-muted">
                  {t('signup.welcomeNote', { name: inviterName })}
                </p>
              )}
            </div>
          ) : (
            <div className="flex w-full max-w-[360px] flex-col gap-3 pt-2">
              <div className="flex flex-col gap-1.5 rounded-card bg-surface px-5 py-4 text-center">
                <b className="text-list text-ink">{t('landing.inviteOnly.title')}</b>
                <p className="m-0 text-left text-caption leading-relaxed text-ink-muted">
                  {t('landing.inviteOnly.body')}
                </p>
              </div>
              <Link
                to="/login"
                className={`${secondaryButton} flex w-full items-center justify-center no-underline`}
              >
                {t('landing.cta.existingSignIn')}
              </Link>
            </div>
          )}
        </section>
        <footer className="flex justify-center pt-12">
          <PrivacyLink />
        </footer>
      </main>
    </div>
  );
}

function StoryChapter({
  art,
  title,
  body,
  compactTop = false,
}: {
  art?: ReactNode;
  title: string;
  body: string;
  compactTop?: boolean;
}) {
  return (
    <section
      data-reveal=""
      className={`landing-reveal flex flex-col items-center text-center ${compactTop ? 'pt-4 pb-9' : 'py-9'}`}
    >
      {art && <div className="mb-6 flex justify-center">{art}</div>}
      <h2 className="landing-title m-0 whitespace-pre-line text-[30px] text-ink sm:text-[34px]">
        {title}
      </h2>
      <HandUnderline className="mt-2.5 w-36 sm:w-44" />
      <p className="mt-5 mb-0 whitespace-pre-line text-[15px] leading-[1.85] text-ink-muted sm:text-[16px]">
        {body}
      </p>
    </section>
  );
}

function InviteErrorBanner({ error, onRetry }: { error: InviteError; onRetry?: () => void }) {
  const id = ERROR_KEY[error] ?? 'invite.invalid';
  return (
    <section
      role="status"
      className="mt-3 mb-2 flex flex-col gap-2.5 rounded-card bg-surface p-4 text-left"
    >
      <b className="text-list text-ink">{t(`${id}.title`)}</b>
      <p className="m-0 text-caption leading-relaxed text-ink-muted">{t(`${id}.body`)}</p>
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {error === 'network' && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="h-10 rounded-full border-0 bg-brand px-4 font-[inherit] text-caption font-bold text-on-brand"
          >
            {t('googleGate.retry')}
          </button>
        )}
        {error === 'invite_used' && (
          <Link
            to="/login"
            className="inline-flex h-10 items-center rounded-full bg-surface-2 px-4 text-caption font-bold text-ink no-underline"
          >
            {t('landing.cta.existingSignIn')}
          </Link>
        )}
      </div>
    </section>
  );
}
