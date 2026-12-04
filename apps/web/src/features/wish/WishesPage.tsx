import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { TabHeader, TabHeaderButton } from '../shell/TabHeader.tsx';
import { WishList } from './WishList.tsx';
import { WishSheet } from './WishSheet.tsx';

// 「想做」分頁：自己收進來的想做（階段二起也收藏朋友分享的想做）；頂端右上「＋」直接開新增想做的面板
export function WishesPage() {
  const [adding, setAdding] = useState(false);
  return (
    <section className="flex flex-col gap-3.5">
      <TabHeader title={t('tab.wish')}>
        <TabHeaderButton label={t('add.wish')} icon="plus" onClick={() => setAdding(true)} />
      </TabHeader>
      <WishList />
      {adding && <WishSheet adding onClose={() => setAdding(false)} />}
    </section>
  );
}
