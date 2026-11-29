import { useEffect, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { useNavigate } from 'react-router';
import { parseIngredientNames, sameItem, searchIngredients, type ExistingItem } from '@zhusha/ingredients';
import { newId } from '@zhusha/core';
import { useApplyPantryChanges, useCurrentKitchen, useLastZones, usePantryItems } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { SubPage } from '../shell/SubPage.tsx';
import { asItem, draftChanges, findExisting, newDraft, zoneOf, type Draft } from './addDrafts.ts';
import { todayIn } from './dates.ts';
import { DraftCard } from './DraftCard.tsx';
import { NameInput, NameSuggestions } from './NameEntry.tsx';

// 資料庫一次最多收這麼多樣
const BATCH = 100;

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

// 新增食材：一個輸入框打一樣或好幾樣，下方多幾張食材卡，最後一次加入（02 新增食材、09 買菜回來）
export function AddPage() {
  const intl = useIntl();
  const navigate = useNavigate();
  const { kitchen } = useCurrentKitchen();
  const kitchenId = kitchen?.id;
  const pantry = usePantryItems(kitchenId);
  const lastZones = useLastZones(kitchenId);
  const apply = useApplyPantryChanges(kitchenId);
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
  const names = parseIngredientNames(query, items);
  const isHave = (item: ExistingItem) => items.some((p) => sameItem(p, item));
  const isCarded = (item: ExistingItem) => drafts.some((d) => sameItem(asItem(d), item));
  // 要先知道廚房有什麼、上次放哪裡，卡片上看到的才會是實際存的
  const ready = !!pantry.data && !lastZones.isPending;

  function addCards(added: ExistingItem[]) {
    setDrafts((all) => [...all, ...added.map((a) => newDraft(newId(), a, items.find((p) => sameItem(p, a))))]);
    setQuery('');
  }

  // 鍵盤的 Enter：打好幾樣就全部加入；打一樣時只加字典裡剛好叫這個名字的，搜尋沒有結果才當自訂加入
  function onEnter() {
    const [first] = names;
    if (!first || !pantry.data) return;
    if (names.length > 1) {
      const fresh = names.filter((n) => !n.existing && !isCarded(n));
      if (fresh.length > 0) addCards(fresh);
      return;
    }
    const decided = first.ingredient_id !== null || searchIngredients(first.raw_name).length === 0;
    if (decided && !isCarded(first)) addCards([first]);
  }

  async function submit() {
    try {
      for (let i = 0; i < drafts.length; i += BATCH) {
        await apply.mutateAsync(draftChanges(drafts.slice(i, i + BATCH), items, zones));
      }
      track('pantry.add', { method: 'typed', count: Math.min(drafts.length, BATCH) });
      setDrafts([]);
      if (kitchenId) saveDrafts(kitchenId, []);
      void navigate('/kitchen');
    } catch {
      // 錯誤訊息由下方 apply.isError 顯示；卡片留著，可以再按一次
    }
  }

  return (
    <SubPage
      srTitle={intl.formatMessage({ id: 'pantry.add' })}
      rightFill
      right={<NameInput value={query} onChange={setQuery} onSubmit={onEnter} autoFocus />}
    >
      <div className="flex flex-col gap-3 pb-24">
        {pantry.data && <NameSuggestions names={names} isHave={isHave} isCarded={isCarded} onAdd={addCards} />}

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

        {pantry.error && (
          <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="pantry.loadError" /></p>
        )}
        {apply.isError && (
          <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="pantry.error.write" /></p>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-[560px] bg-bg px-4 pt-2 pb-[calc(12px+env(safe-area-inset-bottom))]">
        <button
          type="button"
          disabled={drafts.length === 0 || !ready || apply.isPending}
          onClick={() => void submit()}
          className="h-12 w-full rounded-card border-0 bg-bulb text-body font-bold text-ink disabled:opacity-50"
        >
          {apply.isPending ? (
            <FormattedMessage id="pantry.adding" />
          ) : (
            <FormattedMessage id="pantry.addN" values={{ count: drafts.length }} />
          )}
        </button>
      </div>
    </SubPage>
  );
}
