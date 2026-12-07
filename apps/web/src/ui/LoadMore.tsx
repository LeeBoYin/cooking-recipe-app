import { useEffect, useRef } from 'react';
import { t } from '../i18n/index.ts';
import { Button } from './Button.tsx';
import { LOAD_MORE_MARGIN_PX, shouldLoadMore } from './loadMore.ts';

interface PagedQuery {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => Promise<unknown>;
}

// 分頁清單的最下面：捲到快到底時自動載入下一頁，不放「載入更多」按鈕（無限捲動）。
// 載入中顯示一行小字；載入失敗時才出現「再試一次」。放在清單後面，抽屜或捲動區塊裡也一樣能用（看的是有沒有捲進可見範圍）。
export function LoadMore({ query }: { query: PagedQuery }) {
  const ref = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;
  const load = shouldLoadMore({ hasNextPage, isFetchingNextPage, isFetchNextPageError });

  // 每次狀態變了就重新看一次：載完一頁後底部還在可見範圍內（頁面短、或抽屜很高）時，會接著載下一頁
  useEffect(() => {
    const el = ref.current;
    if (!el || !load) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void fetchNextPage();
      },
      { rootMargin: `0px 0px ${LOAD_MORE_MARGIN_PX}px 0px` },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [load, fetchNextPage]);

  if (!hasNextPage) return null;
  return (
    <div ref={ref} className="flex min-h-12 items-center justify-center">
      {isFetchNextPageError ? (
        <Button variant="secondary" onClick={() => void fetchNextPage()}>
          {t('common.loadMoreRetry')}
        </Button>
      ) : (
        <span role="status" className="text-caption text-ink-muted">{isFetchingNextPage ? t('common.loadingMore') : ''}</span>
      )}
    </div>
  );
}
