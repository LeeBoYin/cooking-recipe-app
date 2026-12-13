import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import { listDrafts, listMyDishes } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { startRecord } from '../record/startRecord.ts';
import { TabHeader, TabHeaderButton } from '../shell/TabHeader.tsx';
import { CookWall } from './CookWall.tsx';
import { MyDishes } from './MyDishes.tsx';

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
  return (
    <section className="flex flex-col gap-3.5">
      <TabHeader title={t('tab.mine')}>
        {(dishes.data?.length ?? 0) > 0 && (
          <TabHeaderButton label={t('card.footprint.pageTitle')} icon="collage" onClick={() => void navigate('/mine/footprint')} />
        )}
        <TabHeaderButton label={t('add.record')} icon="plus" onClick={() => startRecord(navigate)} />
      </TabHeader>
      {/* 有草稿時才出現的一列，兩種切換都看得到；沒有就不出現，也不顯示數量 */}
      {(drafts.data?.length ?? 0) > 0 && (
        <ListGroup>
          <ListRow chevron icon="edit" label={t('mine.drafts')} onClick={() => void navigate('/drafts')} />
        </ListGroup>
      )}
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
    </section>
  );
}
