import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import type { FeedSeasonalItem } from '../../data/feed.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { MonthIllustration } from '../shell/illustrations/MonthIllustration.tsx';

const SHOWN_KEY = 'seasonal-shown';

// 卡片出現在畫面上：同一張一天記一次（手機上只記哪一張、哪一天）
function useTrackShown(postId: string) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        const mark = `${postId}:${new Date().toDateString()}`;
        try {
          if (localStorage.getItem(SHOWN_KEY) === mark) return;
          localStorage.setItem(SHOWN_KEY, mark);
        } catch {
          // 存不了就照記
        }
        track('seasonal.shown');
      },
      { threshold: 0.5 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [postId]);
  return ref;
}

// 卡片上看到的東西：動態與後台的預覽共用
export function SeasonalCardFace({ month, title, body }: { month: number; title: string; body: string }) {
  return (
    <>
      <MonthIllustration month={month} />
      <h2 className="m-0 break-words text-title font-bold">{title}</h2>
      <p className="m-0 whitespace-pre-line break-words text-body">{body}</p>
      <span className="flex min-h-11 items-center justify-end gap-1 text-caption text-ink-muted">
        {t('seasonal.readMore')}
        <Icon name="right" size={16} />
      </span>
    </>
  );
}

// 動態裡的時節卡（02 G）：插圖、標題、短文、靠右的「繼續閱讀 ›」。沒有作者、反應列和留言
export function SeasonalCard({ item }: { item: FeedSeasonalItem }) {
  const ref = useTrackShown(item.postId);
  return (
    <article>
      <Link
        ref={ref}
        data-press="none"
        to={`/seasonal/${item.year}/${item.month}`}
        onClick={() => track('seasonal.opened', { entry: 'feed' })}
        className="flex flex-col gap-2 text-ink no-underline"
      >
        <SeasonalCardFace month={item.month} title={item.title} body={item.body} />
      </Link>
    </article>
  );
}
