import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { loadFeedRecap, type FeedRecap } from '../../data/feed.ts';
import type { Friend } from '../../data/friends.ts';
import { useAvatar, usePhotoUrls } from '../../data/hooks.ts';
import { rememberPhotoHint } from '../../data/photoHints.ts';
import { track } from '../../data/track.ts';
import { usePrefetchCookOnPress } from '../../data/usePrefetchCookOnPress.ts';
import { t } from '../../i18n/index.ts';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { Avatar } from '../me/Avatar.tsx';

// 這段時間內回到動態沿用同一份：重抓一次就算看過，卡片會跟著不見
const KEEP_MS = 30 * 60_000;

// 不放在 'published-cooks' 底下：按「我也想做」、改紀錄等 invalidate 不能讓卡片不見
export const RECAP_KEY = ['feed-recap'] as const;

// 近況卡片要放什麼（02 G〈近況卡片〉）。讀不到就當作沒有，不影響動態。
// 會重抓的時機：下拉或再點一次分頁、「有新的分享」、超過 KEEP_MS 後回到動態、重新打開 App
export function useFeedRecap() {
  const userId = useSession()?.user.id;
  const query = useQuery({
    queryKey: [...RECAP_KEY, userId],
    enabled: !!userId,
    staleTime: KEEP_MS,
    gcTime: Infinity,
    queryFn: async () => {
      try {
        const recap = await loadFeedRecap();
        if (recap) track('feed_recap.shown');
        return recap;
      } catch {
        return null;
      }
    },
  });
  // 放太久的舊卡片在重抓時先不畫，免得先出現又不見
  const expired = query.isStale && query.isFetching;
  return { pending: query.isPending, recap: expired ? null : (query.data ?? null) };
}

// 抓回來之後才「不看動態」、移除或封鎖的人，手上這一份裡的照片不再畫出來
export function visibleRecap(recap: FeedRecap | null, friends: Friend[]): FeedRecap | null {
  if (!recap) return null;
  const shown = new Set(friends.filter((f) => !f.muted).map((f) => f.friendId));
  const cooks = recap.cooks.filter((c) => shown.has(c.authorId));
  return cooks.length > 0 ? { authors: recap.authors.filter((a) => shown.has(a.id)), cooks } : null;
}

// 只放人名、照片和人臉：不寫數字、不提多久沒來（產品原則 6）
function title({ authors }: FeedRecap): string {
  const [first = '', second = ''] = authors.map((a) => a.name);
  if (authors.length === 1) return t('feed.recap.one', { first });
  if (authors.length === 2) return t('feed.recap.two', { first, second });
  return t('feed.recap.many', { first, second });
}

export function RecapCard({ recap }: { recap: FeedRecap }) {
  const urls = usePhotoUrls(recap.cooks.flatMap((c) => (c.photos[0] ? [c.photos[0].thumb_path] : [])));
  const heading = title(recap);
  return (
    <aside aria-label={heading} className="rounded-2xl bg-surface p-4">
      <p className="m-0 mb-3 break-words text-body font-bold text-ink">{heading}</p>
      <ul className="m-0 grid list-none grid-cols-3 gap-1 p-0">
        {recap.cooks.map((c) => {
          const thumb = c.photos[0]?.thumb_path;
          return <RecapTile key={c.cookId} cook={c} url={thumb ? urls.data?.[thumb] : undefined} />;
        })}
      </ul>
    </aside>
  );
}

function RecapTile({ cook: c, url }: { cook: FeedRecap['cooks'][number]; url: string | undefined }) {
  const prefetch = usePrefetchCookOnPress(c.cookId, c.authorId);
  return (
    <li>
      <Link
        to={`/cook/${c.cookId}`}
        aria-label={t('feed.recap.photo', { name: c.authorName, dish: c.title })}
        onClick={() => {
          track('feed_recap.opened');
          rememberPhotoHint(c.cookId, { title: c.title, photos: c.photos });
        }}
        {...prefetch}
        className="relative block aspect-square overflow-hidden rounded-lg bg-surface-2"
      >
        {url && <SeenImg lazy={false} src={url} alt="" className="size-full object-cover" />}
        <span className="absolute bottom-1 left-1 flex rounded-full ring-2 ring-surface">
          <Face userId={c.authorId} name={c.authorName} />
        </span>
      </Link>
    </li>
  );
}

function Face({ userId, name }: { userId: string; name: string }) {
  const avatar = useAvatar(userId);
  return <Avatar photo={avatar.data} name={name || '?'} size={24} />;
}
