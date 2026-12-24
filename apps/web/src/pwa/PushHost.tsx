import { useCallback, useEffect, useRef, useState } from 'react';
import { useMySettings, useUpdateSettings } from '../data/hooks.ts';
import { closePromptCard } from '../data/promptCard.ts';
import { track } from '../data/track.ts';
import { t } from '../i18n/index.ts';
import { NotifyKinds, type NotifyMap } from '../features/notifications/NotifyKinds.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { InstallGuide } from './InstallGuide.tsx';
import { installMode, promptInstall } from './install.ts';
import { enablePush, getPushState, syncPush, type PushState } from './push.ts';
import { closePushAsk, markPushAsked, usePushAsk, type PushAskReason } from './pushAsk.ts';

// 登入後掛在 App 裡：同步這支手機的訂閱，並在時機到時顯示說明面板
export function PushHost() {
  const reason = usePushAsk();
  useEffect(() => {
    void syncPush();
  }, []);
  return reason ? <PushAskSheet reason={reason} /> : null;
}

// 12 第三節：先說明、再問系統。按「好」才叫系統的權限視窗；「先不要」不會用掉系統的詢問。
// 要通知哪些事直接在面板上勾，等系統的權限結果回來才存。
// 還沒加到主畫面的 iPhone：改成引導先加到主畫面。
function PushAskSheet({ reason }: { reason: PushAskReason }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const settings = useMySettings();
  const update = useUpdateSettings();
  // 面板上改過的分類（按「好」之前不存）
  const [picked, setPicked] = useState<NotifyMap | null>(null);
  const notify = picked ?? (settings.data?.notify as NotifyMap | undefined);

  // 產品事件：面板出現一次只記一筆 push.ask（按了什麼；沒回答就關掉是 dismissed）
  const asked = useRef(false);
  const trackAsk = useCallback(
    (answer: 'accepted' | 'declined' | 'needs_install' | 'dismissed') => {
      if (asked.current) return;
      asked.current = true;
      track('push.ask', { reason, answer });
    },
    [reason],
  );

  useEffect(() => {
    void getPushState().then((s) => {
      setState(s);
      markPushAsked();
      if (s === 'needs_install') trackAsk('needs_install');
    });
  }, [trackAsk]);

  if (!state) return null;
  const needsInstall = state === 'needs_install';
  const mode = installMode();

  const accept = async (requestClose: () => void) => {
    setBusy(true);
    setFailed(false);
    trackAsk('accepted');
    try {
      const result = await enablePush();
      if (picked) {
        update.mutate({ notify: picked });
        track('settings.changed', { key: 'notify' });
      }
      if (result === 'on') {
        track('push.toggled', { enabled: true });
        closePromptCard('push', true).catch(() => {});
      }
      requestClose();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const decline = (requestClose: () => void) => {
    trackAsk('declined');
    // 算提過一次：30 天後朋友又回應時，動態的通知小卡才再問一次
    closePromptCard('push').catch(() => {});
    requestClose();
  };

  // 不管怎麼關的（往下滑、點背景、返回、換頁）都走這裡
  const close = () => {
    trackAsk('dismissed');
    closePushAsk();
  };

  return (
    <Sheet label={t('push.ask.title')} onClose={close} locked={busy}>
      {(requestClose) => (
        <>
          <h2 className="m-0 text-card-title">{t(needsInstall ? 'push.install.title' : 'push.ask.title')}</h2>
          <p className="m-0 text-list leading-relaxed">{t(needsInstall ? 'push.install.body' : `push.ask.reason.${reason}`)}</p>
          {needsInstall ? (
            <InstallGuide />
          ) : (
            <>
              <p className="m-0 text-caption leading-relaxed text-ink-muted">{t('push.ask.what')}</p>
              {notify && (
                <div className="-my-2 flex max-h-[40vh] flex-col overflow-y-auto">
                  <NotifyKinds notify={notify} onChange={setPicked} />
                </div>
              )}
              <p className="m-0 text-caption leading-relaxed text-ink-muted">{t('push.ask.later')}</p>
            </>
          )}
          {failed && <p role="alert" className="m-0 text-caption text-error">{t('push.error')}</p>}
          <div className="flex gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => (needsInstall ? requestClose() : decline(requestClose))}
              className="flex h-12 flex-1 items-center justify-center rounded-full border-0 bg-surface text-body text-ink disabled:opacity-50"
            >
              {t(needsInstall ? 'push.install.ok' : 'push.ask.no')}
            </button>
            {!needsInstall && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void accept(requestClose)}
                className="flex h-12 flex-1 items-center justify-center rounded-full border-0 bg-brand text-body font-bold text-on-brand disabled:opacity-50"
              >
                {t('push.ask.yes')}
              </button>
            )}
            {needsInstall && mode === 'prompt' && (
              <button type="button" onClick={() => void promptInstall().then(requestClose)} className="flex h-12 flex-1 items-center justify-center rounded-full border-0 bg-brand text-body font-bold text-on-brand">
                {t('onboarding.install.button')}
              </button>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}
