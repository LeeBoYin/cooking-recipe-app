import { useEffect, useState } from 'react';
import { closePromptCard } from '../data/promptCard.ts';
import { track } from '../data/track.ts';
import { t } from '../i18n/index.ts';
import { PushDone } from '../features/notifications/PushDone.tsx';
import { Icon } from '../features/shell/Icon.tsx';
import { Button } from '../ui/Button.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { isIos } from './install.ts';
import { InstallSheet } from './InstallSheet.tsx';
import { enablePush, getPushState, type PushState } from './push.ts';
import { dismissPushCard, isPushCardDismissed, pushCardKind } from './pushCard.ts';

// 通知中心最上面的推播提示卡（17 第四節；規則見 02 K）
export function PushCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [dismissed, setDismissed] = useState(isPushCardDismissed);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [install, setInstall] = useState(false);
  // 在這張卡上開好了：換成分類清單，按「收起」才不見
  const [done, setDone] = useState(false);

  useEffect(() => {
    void getPushState().then(setState);
  }, []);

  if (done) {
    return (
      <section aria-label={t('push.done.title')} className="mb-3 rounded-card bg-surface p-3">
        <PushDone onCollapse={() => setDone(false)} />
      </section>
    );
  }
  const kind = pushCardKind(state, dismissed);
  if (!kind) return null;

  async function enable() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const next = await enablePush();
      setState(next);
      if (next === 'on') {
        track('push.toggled', { enabled: true });
        setDone(true);
        closePromptCard('push', true).catch(() => {});
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const how = isIos() ? 'settings.push.blocked.ios' : /Android/i.test(navigator.userAgent) ? 'settings.push.blocked.android' : 'settings.push.blocked.desktop';
  const title = kind === 'off' ? 'push.card.title' : kind === 'needs_install' ? 'push.card.installTitle' : 'push.card.blockedTitle';
  const body = kind === 'off' ? 'push.card.off' : kind === 'needs_install' ? 'push.card.install' : how;

  return (
    <section aria-label={t(title)} className="relative mb-3 flex gap-3 rounded-card bg-surface p-3 pr-12">
      <span className="mt-0.5 text-ink-muted"><Icon name="bell" size={22} /></span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <b className="text-body text-ink">{t(title)}</b>
        <p className="m-0 text-caption text-ink-muted">{t(body)}</p>
        {kind === 'off' && (
          <Button variant="outline" size="md" disabled={busy} onClick={() => void enable()} className="mt-1">
            {t('push.card.enable')}
          </Button>
        )}
        {kind === 'needs_install' && (
          <Button variant="outline" size="md" onClick={() => setInstall(true)} className="mt-1">
            {t('push.card.howInstall')}
          </Button>
        )}
        {failed && <p role="alert" className="m-0 text-caption text-error">{t('push.error')}</p>}
      </div>
      <IconButton
        icon="close"
        label={t('push.card.dismiss')}
        small
        className="absolute top-1 right-1"
        onClick={() => {
          dismissPushCard();
          setDismissed(true);
          // 關掉也算提過一次（動態的提醒小卡 30 天後朋友回應時才再提）
          if (kind !== 'blocked') closePromptCard(kind === 'needs_install' ? 'install' : 'push').catch(() => {});
        }}
      />
      {install && <InstallSheet onClose={() => setInstall(false)} />}
    </section>
  );
}
