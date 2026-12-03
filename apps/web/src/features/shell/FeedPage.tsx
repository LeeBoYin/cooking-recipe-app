import { Link, useNavigate } from 'react-router';
import { useSession } from '../../data/auth.ts';
import type { PublishedCook } from '../../data/cooks.ts';
import { useAvatar, useMyIdentity, usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { CookBodySummary } from '../body/CookBody.tsx';
import { startRecord } from '../record/startRecord.ts';
import { EmptyState } from './EmptyState.tsx';
import { dayLabelFromTimestamp } from '../mine/model.ts';
import { usePublishedCooks } from '../mine/PublishedCooks.tsx';
import { Icon } from './Icon.tsx';

// 動態：階段一還沒有朋友，列出自己最近發佈的紀錄，新的在前，往下捲載入更多（02 G）。
// 頂端左邊是字標，右邊是搜尋（階段二才有功能）。
export function FeedPage() {
  const navigate = useNavigate();
  const cooks = usePublishedCooks();
  const items = cooks.data?.pages.flatMap((p) => p.items) ?? [];
  const urls = usePhotoUrls(items.flatMap((i) => (i.feed_path ? [i.feed_path] : [])));
  const userId = useSession()?.user.id;
  const identity = useMyIdentity();
  const avatar = useAvatar(userId);
  const name = identity.data?.display_name ?? '';

  return (
    <section>
      <div className="flex items-center justify-between">
        <Wordmark label={t('wordmark.label')} />
        <button
          type="button"
          aria-label={t('feed.search')}
          disabled
          className="grid size-11 place-items-center border-0 bg-transparent text-ink disabled:opacity-60"
        >
          <Icon name="search" />
        </button>
      </div>
      {cooks.isError ? (
        <p role="alert" className="m-0 pt-6 text-caption text-error">{t('feed.loadError')}</p>
      ) : !cooks.data ? (
        <p className="m-0 pt-6 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : items.length === 0 ? (
        <EmptyState
          title={t('feed.empty.title')}
          action={<Button variant="secondary" onClick={() => startRecord(navigate)}>{t('add.record')}</Button>}
        />
      ) : (
        <div className="flex flex-col gap-6 pt-2">
          <ul className="m-0 flex list-none flex-col gap-6 p-0">
            {items.map((item) => (
              <li key={item.cook.id}>
                <FeedCard
                  item={item}
                  name={name}
                  avatar={avatar.data}
                  photoUrl={item.feed_path ? urls.data?.[item.feed_path] : undefined}
                />
              </li>
            ))}
          </ul>
          {cooks.hasNextPage && (
            <Button variant="secondary" disabled={cooks.isFetchingNextPage} onClick={() => void cooks.fetchNextPage()}>
              {t('feed.more')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

// 17 畫面 1 的動態卡片，只有自己的紀錄時沒有動作列與朋友的部分
function FeedCard({
  item,
  name,
  avatar,
  photoUrl,
}: {
  item: PublishedCook;
  name: string;
  avatar: Parameters<typeof Avatar>[0]['photo'];
  photoUrl: string | undefined;
}) {
  const { cook } = item;
  return (
    <article>
      <Link to={`/cook/${cook.id}`} className="flex flex-col gap-2 text-ink no-underline">
        <span className="flex items-center gap-2">
          <Avatar photo={avatar} name={name || '?'} size={30} />
          <b className="min-w-0 flex-1 truncate text-list">{name}</b>
          <span className="text-small text-ink-muted">{dayLabelFromTimestamp(cook.published_at ?? cook.created_at)}</span>
        </span>
        <span className="block aspect-square overflow-hidden rounded-card bg-surface">
          {photoUrl && <img src={photoUrl} alt="" loading="lazy" className="size-full object-cover" />}
        </span>
        <span className="break-words">
          <b className="text-card-title">{cook.title}</b>
          {cook.subtitle && <span className="text-caption text-ink-muted">{`・${cook.subtitle}`}</span>}
        </span>
        <CookBodySummary body={cook.body} className="text-caption text-ink-muted" />
      </Link>
    </article>
  );
}
