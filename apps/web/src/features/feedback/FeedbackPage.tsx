// 回報問題／給建議（02 N、17 畫面 8b）。入口只在設定頁。
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { FEEDBACK_MESSAGE_MAX, FEEDBACK_SHOTS_MAX, FeedbackRateLimited, submitFeedback, type FeedbackKind } from '../../data/feedback.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { Button } from '../../ui/Button.tsx';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { ThumbStatus } from '../record/PhotoStatusMark.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';
import { useShots } from './useShots.ts';

// 剩這麼少字才顯示還能打幾個字
const COUNT_FROM = 100;

export function FeedbackPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const session = useSession();
  const [kind, setKind] = useState<FeedbackKind>('bug');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [leave, setLeave] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const shots = useShots(session?.user.id, (error) =>
    toast(t(error === 'overflow' ? 'feedback.shots.overflow' : 'feedback.shots.failed', { max: FEEDBACK_SHOTS_MAX })),
  );

  // 直接用網址進來（沒有上一頁）就回設定
  const back = () => void ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/settings', { replace: true }));
  const dirty = message.trim() !== '' || shots.shots.length > 0;
  useUnsavedEdits(dirty);
  const allReady = shots.statuses.every((s) => s === 'ready');
  const remaining = FEEDBACK_MESSAGE_MAX - message.length;

  const send = async () => {
    setBusy(true);
    try {
      await submitFeedback({ id: shots.feedbackId, kind, message, screenshots: shots.shots.length });
      track('feedback.sent', { kind, screenshots: shots.shots.length });
      toast(t('feedback.sent'));
      back();
    } catch (e) {
      toast(t(e instanceof FeedbackRateLimited ? 'feedback.rateLimited' : 'feedback.failed'));
      setBusy(false);
    }
  };

  return (
    <section className="pb-28">
      <TopBar title={t('feedback.title')} onBack={() => (dirty && !busy ? setLeave(true) : back())} />
      <div className="flex flex-col gap-4">
        <Tabs
          variant="segmented"
          label={t('feedback.kind.label')}
          value={kind}
          onChange={setKind}
          items={(['bug', 'idea'] as const).map((id) => ({ id, label: t(`feedback.kind.${id}`) }))}
        />

        <MultilineInput
          ariaLabel={t('feedback.message.label')}
          value={message}
          onChange={setMessage}
          maxLength={FEEDBACK_MESSAGE_MAX}
          placeholder={t(`feedback.message.${kind}`)}
          minHeight={144}
          cardRadius
          corner={
            remaining <= COUNT_FROM ? (
              <span aria-live="polite" className="pointer-events-none absolute right-3 bottom-1 text-small text-ink-muted">
                {t('feedback.remaining', { count: remaining })}
              </span>
            ) : undefined
          }
        />

        <div className="flex flex-col gap-1.5">
          <h2 className="m-0 text-list font-bold">{t('feedback.shots')}</h2>
          <p className="m-0 text-small text-ink-muted">{t('feedback.shots.hint')}</p>
          <ul className="m-0 flex list-none gap-3 p-0 pt-1">
            {shots.shots.map((shot, i) => {
              const status = shots.statuses[i]!;
              return (
                <li key={shot.key} className="relative size-[72px]">
                  <span className="relative block size-full overflow-hidden rounded-card bg-surface-2">
                    <img src={shot.preview} alt={t('feedback.shots.item', { n: i + 1 })} className="size-full object-cover" />
                    <ThumbStatus status={status} />
                  </span>
                  {status === 'failed' && (
                    <button
                      type="button"
                      aria-label={t('feedback.shots.retry', { n: i + 1 })}
                      onClick={() => shots.retry(shot.key)}
                      className="absolute inset-0 border-0 bg-transparent p-0"
                    />
                  )}
                  <button
                    type="button"
                    aria-label={t('feedback.shots.remove', { n: i + 1 })}
                    disabled={busy}
                    onClick={() => shots.remove(shot.key)}
                    className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full border border-solid border-line bg-surface p-0 text-ink before:absolute before:-inset-2 before:content-['']"
                  >
                    <Icon name="close" size={14} />
                  </button>
                </li>
              );
            })}
            {shots.shots.length < FEEDBACK_SHOTS_MAX && (
              <li>
                <button
                  type="button"
                  aria-label={t('feedback.shots.add')}
                  disabled={busy}
                  onClick={() => input.current?.click()}
                  className="grid size-[72px] place-items-center rounded-card border border-dashed border-line bg-transparent text-ink-muted"
                >
                  <Icon name="plus" />
                </button>
              </li>
            )}
          </ul>
          <input
            ref={input}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length > 0) shots.add(files);
            }}
          />
        </div>

        <p className="m-0 text-small text-ink-muted">{t('feedback.autoInfo')}</p>
      </div>

      <BottomActionBar
        primary={
          <Button disabled={busy || message.trim() === '' || !allReady} onClick={() => void send()}>
            {t('feedback.send')}
          </Button>
        }
      />
      {leave && (
        <ConfirmDialog
          title={t('feedback.leave.title')}
          cancelLabel={t('feedback.leave.stay')}
          confirmLabel={t('feedback.leave.confirm')}
          onConfirm={(close) => {
            close();
            back();
          }}
          onClose={() => setLeave(false)}
        />
      )}
    </section>
  );
}
