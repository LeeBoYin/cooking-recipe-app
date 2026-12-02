import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { Tabs } from '../../ui/Tabs.tsx';
import { CookWall } from './CookWall.tsx';
import { MyDishes } from './MyDishes.tsx';

type View = 'cooks' | 'dishes';

// 「我的菜」分頁：上方分段切換「每一次｜每道菜」，預設「每一次」（02 資訊架構）
export function MinePage() {
  const [view, setView] = useState<View>('cooks');
  return (
    <section className="flex flex-col gap-3.5">
      <h1 className="sr-only">{t('tab.mine')}</h1>
      <Tabs
        variant="segmented"
        label={t('mine.view.label')}
        value={view}
        onChange={setView}
        items={[
          { id: 'cooks', label: t('mine.view.cooks') },
          { id: 'dishes', label: t('mine.view.dishes') },
        ]}
      />
      {view === 'cooks' ? <CookWall /> : <MyDishes />}
    </section>
  );
}
