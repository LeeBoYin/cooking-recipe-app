import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import { listDrafts, listMyDishes } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Block, DishGridSkeleton, WallSkeleton } from '../../ui/Skeleton.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { preloadCardPages } from '../card/cardPages.ts';
import { startRecord } from '../record/startRecord.ts';
import { TabHeader, TabHeaderButton } from '../shell/TabHeader.tsx';
import { Updating } from '../shell/Updating.tsx';
import { CookWall } from './CookWall.tsx';
import { MyDishes } from './MyDishes.tsx';
import { usePublishedCooks } from './PublishedCooks.tsx';

type View = 'cooks' | 'dishes';

// 「我的菜」分頁：最上面是草稿列（有草稿才出現），接著分段切換「每一次｜每道菜」，預設「每一次」（02 資訊架構）
// 目前切到哪一邊記在網址的 ?view=（取代目前這一筆歷史），從內頁返回才會回到原本那一邊
export function MinePage() {
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'dishes' ? 'dishes' : 'cooks';
  const setView = (v: View) => setParams(v === 'cooks' ? {} : { view: v }, { replace: true });
  const navigate = useNavigate();
  const drafts = useQuery({ queryKey: ['drafts'], queryFn: listDrafts });
  // 有發佈的紀錄才有「拼一張」
  const dishes = useQuery({ queryKey: ['my-dishes'], queryFn: listMyDishes });
  // 照片牆的資料和草稿同時開始讀（照片牆要等草稿才掛上，不然讀取會排在草稿後面）
  const cooks = usePublishedCooks();
  // 「拼一張」的程式先在背景下載，點下去時才不用等
  useEffect(preloadCardPages, []);
  // 草稿列讀到之前整頁先是骨架：讀到才出現的一列會把切換列和照片牆往下推。草稿列和照片牆一起畫；讀失敗就當沒有草稿
  const draftsPending = drafts.isPending;
  const shown = view === 'cooks' ? cooks : dishes;
  useScreenReady('mine', !draftsPending && !!shown.data, drafts.dataUpdatedAt, shown.dataUpdatedAt);
  return (
    <section className="flex flex-col gap-3.5">
      <TabHeader title={t('tab.mine')}>
        {(dishes.data?.length ?? 0) > 0 && (
          <TabHeaderButton label={t('card.footprint.pageTitle')} icon="collage" onClick={() => void navigate('/mine/footprint')} />
        )}
        <TabHeaderButton label={t('add.record')} icon="plus" onClick={() => startRecord(navigate)} />
      </TabHeader>
      {/* 比這次打開 App 還早讀到的，就是上次的內容 */}
      <Updating on={!draftsPending && !!shown.data && shown.isFetching && shown.dataUpdatedAt < performance.timeOrigin} />
      {/* 有草稿時才出現的一列，右邊寫有幾篇，兩種切換都看得到；沒有就不出現 */}
      {!draftsPending && (drafts.data?.length ?? 0) > 0 && (
        <ListGroup>
          <ListRow
            chevron
            icon="edit"
            label={t('mine.drafts')}
            value={t('mine.drafts.count', { count: drafts.data?.length ?? 0 })}
            onClick={() => void navigate('/drafts')}
          />
        </ListGroup>
      )}
      {draftsPending ? (
        <>
          {/* 切換列同高（p-1 加 40px 的按鈕） */}
          <Block className="h-12 rounded-full" />
          {view === 'cooks' ? <WallSkeleton /> : <DishGridSkeleton />}
        </>
      ) : (
        <>
          <Tabs
            variant="segmented"
            label={t('mine.view.label')}
            value={view}
            onChange={setView}
            items={[
              { id: 'cooks', label: t('mine.view.cooks'), icon: 'grid3' },
              { id: 'dishes', label: t('mine.view.dishes'), icon: 'grid2' },
            ]}
          />
          {view === 'cooks' ? <CookWall /> : <MyDishes />}
        </>
      )}
    </section>
  );
}
