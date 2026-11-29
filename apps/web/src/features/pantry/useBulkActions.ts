// 批次動作：送出、記事件、提示（帶「復原」）。做完呼叫 done 離開選取模式。
import { useIntl } from 'react-intl';
import { usePantryBulk } from '../../data/hooks.ts';
import { applyPantryChanges, restorePantryItems, type PantryChanges, type PantryItem } from '../../data/pantry.ts';
import { deleteShoppingItems, listShoppingItems } from '../../data/shopping.ts';
import { track } from '../../data/track.ts';
import { useToast } from '../shell/Toast.tsx';
import { chunks } from '../shopping/model.ts';
import { flagPlan, removePlan, shoppingPlan, type BulkFlag } from './bulk.ts';

const UNDO_MS = 6000;

export function useBulkActions(kitchenId: string | undefined, done: () => void) {
  const intl = useIntl();
  const toast = useToast();
  const bulk = usePantryBulk(kitchenId, () => toast(intl.formatMessage({ id: 'pantry.error.write' })));

  const apply = async (id: string, batches: PantryChanges[]) => {
    for (const batch of batches) await applyPantryChanges(id, batch);
  };
  const undoable = (message: string, undo: () => Promise<void>) =>
    toast(message, {
      action: { label: intl.formatMessage({ id: 'pantry.restore' }), onClick: () => bulk.mutate(undo) },
      durationMs: UNDO_MS,
    });
  const tracked = (action: Parameters<typeof track<'pantry.bulk'>>[1]['action'], count: number) =>
    track('pantry.bulk', { action, count: Math.min(count, 100) });

  // 一次只做一個動作
  const run = (work: (id: string) => Promise<() => void>) => {
    if (!kitchenId || bulk.isPending) return;
    let report = () => {};
    bulk.mutate(
      async () => {
        report = await work(kitchenId);
      },
      {
        onSuccess: () => {
          done();
          report();
        },
      },
    );
  };

  return {
    pending: bulk.isPending,
    addToShopping: (selected: PantryItem[]) =>
      run(async (id) => {
        // 用現在的清單比對：家人可能剛加過
        const plan = shoppingPlan(selected, await listShoppingItems(id));
        await apply(id, plan.apply);
        const added = plan.added.length;
        return () => {
          tracked('shopping', selected.length);
          const message = intl.formatMessage({ id: 'pantry.bulk.shopping.done' }, { added, skipped: plan.skipped });
          if (added === 0) toast(message);
          else
            undoable(message, async () => {
              for (const ids of chunks(plan.added)) await deleteShoppingItems(ids);
            });
        };
      }),
    flag: (selected: PantryItem[], flag: BulkFlag) =>
      run(async (id) => {
        const plan = flagPlan(selected, flag);
        await apply(id, plan.apply);
        return () => {
          tracked(plan.action, selected.length);
          undoable(
            intl.formatMessage({ id: `pantry.bulk.${plan.action}.done` }, { count: plan.count }),
            () => apply(id, plan.undo),
          );
        };
      }),
    remove: (selected: PantryItem[]) =>
      run(async (id) => {
        const plan = removePlan(selected);
        await apply(id, plan.apply);
        return () => {
          tracked('remove', selected.length);
          undoable(intl.formatMessage({ id: 'pantry.bulk.remove.done' }, { count: selected.length }), async () => {
            for (const ids of plan.undo) await restorePantryItems(ids);
          });
        };
      }),
  };
}
