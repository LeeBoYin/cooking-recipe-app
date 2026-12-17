import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSession } from '../../data/auth.ts';
import { closePromptCard, loadPromptCard, showPromptCard, type PromptKind } from '../../data/promptCard.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { installMode, isAndroid, isIos, isStandalone, promptInstall, wasInstalled } from '../../pwa/install.ts';
import { InstallSheet } from '../../pwa/InstallSheet.tsx';
import { enablePush, getPushState } from '../../pwa/push.ts';
import { markPushAsked, pushAsked } from '../../pwa/pushAsk.ts';
import { promptKind } from '../../pwa/promptKind.ts';
import { Button } from '../../ui/Button.tsx';
import { PushDone } from '../notifications/PushDone.tsx';
import { BOOT_STALE_MS } from './useFeed.ts';

const COLLAPSE_MS = 200;

interface PromptCardState {
  kind: PromptKind | null;
  show: boolean;
}

const promptCardKey = (userId: string | undefined) => ['prompt-card', userId] as const;

async function load(): Promise<PromptCardState> {
  const standalone = isStandalone();
  const kind = promptKind({
    phone: isIos() || isAndroid(),
    standalone,
    installedBefore: wasInstalled(),
    // 還沒安裝時用不到推播狀態：少等一下，比較趕得上動態畫出來
    push: standalone ? await getPushState() : 'unsupported',
    granted: 'Notification' in window && Notification.permission === 'granted',
  });
  if (!kind) return { kind, show: false };
  const card = await loadPromptCard(kind, kind === 'push' && pushAsked());
  if (card.expired) track('prompt_card.closed', { kind, action: 'expired' });
  return { kind, show: card.show };
}

// 和邀請朋友卡片一樣：開 App 時先讀（prefetchPromptCard），每次回到動態再問一次
let bootRead = false;

function promptCardQueryOptions(userId: string | undefined) {
  return queryOptions({
    queryKey: promptCardKey(userId),
    refetchOnMount: (query) => (bootRead && Date.now() - query.state.dataUpdatedAt < BOOT_STALE_MS ? false : 'always'),
    // 系統的權限視窗關掉時不重讀，否則開好之後的分類清單會馬上消失
    refetchOnWindowFocus: false,
    queryFn: load,
  });
}

export function prefetchPromptCard(queryClient: QueryClient, userId: string) {
  bootRead = true;
  return queryClient.prefetchQuery(promptCardQueryOptions(userId));
}

export function usePromptCard() {
  const userId = useSession()?.user.id;
  const query = useQuery({ ...promptCardQueryOptions(userId), enabled: !!userId });
  useEffect(() => {
    if (userId) bootRead = false;
  }, [userId]);
  return query;
}

// 動態最上面只有自己看得到的提醒小卡（17 畫面 1）
export function PromptCard({ kind }: { kind: PromptKind }) {
  const queryClient = useQueryClient();
  const userId = useSession()?.user.id;
  const [closing, setClosing] = useState(false);
  const [done, setDone] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // 畫出來才算出現一次；通知的卡片出現過，這支手機就不再跳說明面板
  useEffect(() => {
    showPromptCard(kind).then(
      (started) => {
        if (started) track('prompt_card.shown', { kind });
        if (kind === 'push') markPushAsked();
      },
      () => {},
    );
  }, [kind]);

  // 沒記成功的話，下次打開動態還在，不另外提示
  const record = (action: 'open' | 'dismiss', finished = false) => {
    track('prompt_card.closed', { kind, action });
    closePromptCard(kind, finished).catch(() => {});
  };

  const remove = () =>
    queryClient.setQueryData<PromptCardState>(promptCardKey(userId), (c) => c && { ...c, show: false });

  const collapse = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return void remove();
    setClosing(true);
    setTimeout(remove, COLLAPSE_MS);
  };

  const install = async () => {
    record('open');
    if (installMode() !== 'prompt') return setSheet(true);
    await promptInstall();
    collapse();
  };

  // enablePush 裡的第一個 await 就是系統的權限視窗（iPhone 要求從點按直接叫）
  const enable = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const state = await enablePush();
      if (state === 'on') {
        record('open', true);
        setDone(true);
      } else if (state === 'blocked') {
        record('open');
        collapse();
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const title = t(`feed.promptCard.${kind}.title`);
  return (
    <div
      className={`grid transition-[grid-template-rows,opacity,margin] duration-200 ${closing ? '-mb-6 grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]'}`}
    >
      <div className="min-h-0 overflow-hidden">
        <aside aria-label={title} className="rounded-2xl bg-surface p-4">
          {done ? (
            <PushDone onCollapse={collapse} />
          ) : (
            <>
              <p className="m-0 text-body font-bold text-ink">{title}</p>
              <p className="m-0 text-caption text-ink-muted">{t(`feed.promptCard.${kind}.body`)}</p>
              {failed && <p role="alert" className="m-0 text-caption text-error">{t('push.error')}</p>}
              <div className="mt-3 flex justify-end gap-2">
                <Button
                  variant="muted"
                  disabled={busy || closing}
                  onClick={() => {
                    if (kind === 'push') markPushAsked();
                    record('dismiss');
                    collapse();
                  }}
                >
                  {t(`feed.promptCard.${kind}.dismiss`)}
                </Button>
                <Button
                  className='relative h-8! px-3.5! text-caption! before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[""]'
                  disabled={busy || closing}
                  onClick={() => void (kind === 'install' ? install() : enable())}
                >
                  {t(kind === 'install' ? 'feed.promptCard.install.how' : 'feed.promptCard.push.enable')}
                </Button>
              </div>
            </>
          )}
        </aside>
      </div>
      {sheet && (
        <InstallSheet
          onClose={() => {
            setSheet(false);
            collapse();
          }}
        />
      )}
    </div>
  );
}
