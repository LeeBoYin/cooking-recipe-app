import { useEffect, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { useNavigate } from 'react-router';
import { sameItem, type ExistingItem } from '@zhusha/ingredients';
import { newId } from '@zhusha/core';
import { useApplyPantryChanges, useCurrentKitchen, useLastZones, usePantryItems } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { InlineAddRow } from '../../ui/InlineAddRow.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { asItem, draftChanges, draftLowChanges, findExisting, newDraft, zoneOf, type Draft } from './addDrafts.ts';
import { todayIn } from './dates.ts';
import { DraftCard } from './DraftCard.tsx';
import { withShopping } from './runningLow.ts';
import { useRunningLowShopping } from './useRunningLowShopping.ts';

// 資料庫一次最多收這麼多樣
const BATCH = 100;
// 下面固定的「加入 N 樣食材」那一塊的高度（px），輸入框要捲到它上面
const BOTTOM_BAR = 80;

const draftKey = (kitchenId: string) => `draft:pantry-cards:${kitchenId}`;

function loadDrafts(kitchenId: string): Draft[] {
  try {
    const raw = localStorage.getItem(draftKey(kitchenId));
    return raw ? (JSON.parse(raw) as Draft[]) : [];
  } catch {
    return [];
  }
}
function saveDrafts(kitchenId: string, drafts: Draft[]) {
  try {
    if (drafts.length === 0) localStorage.removeItem(draftKey(kitchenId));
    else localStorage.setItem(draftKey(kitchenId), JSON.stringify(drafts));
  } catch {
    // 手機不讓存就算了，只是少了暫存
  }
}

// 新增食材：食材卡清單的最後一列是輸入框，打一樣或好幾樣，加進清單變成食材卡，最後一次加入（02 新增食材、09 買菜回來）
export function AddPage() {
  const intl = useIntl();
  const navigate = useNavigate();
  const { kitchen } = useCurrentKitchen();
  const kitchenId = kitchen?.id;
  const pantry = usePantryItems(kitchenId);
  const lastZones = useLastZones(kitchenId);
  const apply = useApplyPantryChanges(kitchenId);
  const runningLow = useRunningLowShopping(kitchenId);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [openId, setOpenId] = useState<string>();
  const [loadedFor, setLoadedFor] = useState<string>();

  // 還沒送出的卡片暫存在手機，離開再回來還在
  useEffect(() => {
    if (kitchenId && loadedFor !== kitchenId) {
      setDrafts(loadDrafts(kitchenId));
      setLoadedFor(kitchenId);
    }
  }, [kitchenId, loadedFor]);
  useEffect(() => {
    if (kitchenId && loadedFor === kitchenId) saveDrafts(kitchenId, drafts);
  }, [drafts, kitchenId, loadedFor]);

  const today = todayIn(kitchen?.timezone ?? 'Asia/Taipei');
  const items = pantry.data ?? [];
  const zones = lastZones.data ?? {};
  const isHave = (item: ExistingItem) => items.some((p) => sameItem(p, item));
  const isCarded = (item: ExistingItem) => drafts.some((d) => sameItem(asItem(d), item));
  // 要先知道廚房有什麼、上次放哪裡，卡片上看到的才會是實際存的
  const ready = !!pantry.data && !lastZones.isPending;

  function addCards(added: ExistingItem[]) {
    setDrafts((all) => [...all, ...added.map((a) => newDraft(newId(), a, items.find((p) => sameItem(p, a))))]);
    setQuery('');
  }

  async function submit() {
    setSubmitting(true);
    setFailed(false);
    try {
      const low = await runningLow.plan(draftLowChanges(drafts, items));
      const batches = [];
      for (let i = 0; i < drafts.length; i += BATCH) batches.push(draftChanges(drafts.slice(i, i + BATCH), items, zones));
      for (const batch of low ? withShopping(batches, low.shopping) : batches) await apply.mutateAsync(batch);
      track('pantry.add', { method: 'typed', count: Math.min(drafts.length, BATCH) });
      setDrafts([]);
      if (kitchenId) saveDrafts(kitchenId, []);
      if (low) runningLow.notify(low);
      void navigate('/kitchen');
    } catch {
      setFailed(true); // 卡片留著，可以再按一次
      setSubmitting(false);
    }
  }

  return (
    <SubPage title={intl.formatMessage({ id: 'pantry.add' })}>
      <div className="flex flex-col gap-2 pb-24">
        {drafts.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {drafts.map((d) => (
              <DraftCard
                key={d.id}
                draft={d}
                zone={zoneOf(d, findExisting(d, items), zones)}
                today={today}
                open={openId === d.id}
                onToggle={() => setOpenId((id) => (id === d.id ? undefined : d.id))}
                onChange={(next) => setDrafts((all) => all.map((x) => (x.id === d.id ? next : x)))}
                onRemove={() => setDrafts((all) => all.filter((x) => x.id !== d.id))}
              />
            ))}
          </ul>
        )}

        <InlineAddRow
          value={query}
          onChange={setQuery}
          items={pantry.data}
          isHave={isHave}
          isCarded={isCarded}
          onAdd={addCards}
          autoFocus
          revealKey={drafts.length}
          bottomInset={BOTTOM_BAR}
        />

        {pantry.error && (
          <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="pantry.loadError" /></p>
        )}
        {failed && (
          <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="pantry.error.write" /></p>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-[560px] bg-bg px-4 pt-2 pb-[calc(12px+env(safe-area-inset-bottom))]">
        <button
          type="button"
          disabled={drafts.length === 0 || !ready || submitting}
          onClick={() => void submit()}
          className="h-12 w-full rounded-card border-0 bg-bulb text-body font-bold text-ink disabled:opacity-50"
        >
          {submitting ? (
            <FormattedMessage id="pantry.adding" />
          ) : (
            <FormattedMessage id="pantry.addN" values={{ count: drafts.length }} />
          )}
        </button>
      </div>
    </SubPage>
  );
}
