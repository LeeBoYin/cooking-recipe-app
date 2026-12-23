import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { track } from '../data/track.ts';
import { useMarkRead } from '../features/notifications/queries.ts';
import { screenOf } from '../features/shell/ScreenTracker.tsx';
import { t } from '../i18n/index.ts';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { useRefetchActive } from '../ui/PullToRefresh.tsx';
import { notePushOpened } from './appUpdate.ts';
import { listenPushOpen, pushOpenAction, takeColdPushOpen, type PushOpen } from './pushOpen.ts';
import { hasUnsavedEdits } from './unsaved.ts';

// 點推播打開對的那一頁（02 K〈點推播〉）：App 開著時由路由換頁，不重載；有還沒儲存的內容先問。
// 登入後掛在路由裡；還沒掛上時收不到訊息，Service Worker 會改成重新打開 App
export function PushOpenHost() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  const refetchActive = useRefetchActive();
  const markRead = useMarkRead();
  const [asking, setAsking] = useState<PushOpen | null>(null);

  const opened = (path: string, id: string | null, start: 'cold' | 'warm') => {
    const screen = screenOf(path);
    track('push.open', { screen, start });
    if (screen === 'seasonal') track('seasonal.opened', { entry: 'push' });
    if (id) markRead.mutate([id]);
  };

  const go = (open: PushOpen) => {
    if (open.pathname === pathname) {
      // 取代同一筆：不多一頁要返回，而畫面知道又打開了一次（關掉面板、捲到留言）
      void navigate(open.path, { replace: true });
      refetchActive().catch(() => undefined);
    } else {
      // 剛看過那一頁的話，手上的資料還沒有這次通知的內容：標成舊的，打開時會重讀
      const target = open.pathname.split('/').at(-1);
      if (target) void queryClient.invalidateQueries({ predicate: (q) => q.queryKey.includes(target), refetchType: 'none' });
      void navigate(open.path);
    }
    opened(open.pathname, open.id, 'warm');
  };

  const latest = useRef({ go, opened, pathname });
  latest.current = { go, opened, pathname };

  const onOpen = useCallback((open: PushOpen) => {
    notePushOpened();
    if (pushOpenAction(open, latest.current.pathname, hasUnsavedEdits) === 'ask') {
      setAsking(open);
      return;
    }
    setAsking(null);
    latest.current.go(open);
  }, []);

  useEffect(() => listenPushOpen(navigator.serviceWorker, window.location.origin, onOpen), [onOpen]);

  useEffect(() => {
    const cold = takeColdPushOpen();
    if (cold) latest.current.opened(cold.pathname, cold.id, 'cold');
  }, []);

  if (!asking) return null;
  return (
    <ConfirmDialog
      title={t('push.leave.title')}
      body={t('push.leave.body')}
      cancelLabel={t('push.leave.stay')}
      confirmLabel={t('push.leave.confirm')}
      // 換頁時對話框會自己關掉
      onConfirm={() => go(asking)}
      onClose={() => setAsking(null)}
    />
  );
}
