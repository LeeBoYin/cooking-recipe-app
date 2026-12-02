import { t } from '../../i18n/index.ts';
import { WishList } from './WishList.tsx';

// 「想做」分頁：自己收進來的想做（階段二起也收藏朋友分享的想做）
export function WishesPage() {
  return (
    <section className="flex flex-col gap-3.5">
      <h1 className="sr-only">{t('tab.wish')}</h1>
      <WishList />
    </section>
  );
}
