import { t } from '../../i18n/index.ts';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { Icon } from './Icon.tsx';

// 動態：階段一先放空畫面。頂端左邊是字標，右邊是搜尋（階段二才有功能）。
export function FeedPage() {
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
      <div className="px-6 pt-24 text-center">
        <p className="m-0 text-card-title font-bold">{t('feed.empty.title')}</p>
        <p className="m-0 mt-2 text-caption text-ink-muted">{t('feed.empty.body')}</p>
      </div>
    </section>
  );
}
