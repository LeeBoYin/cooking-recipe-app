// 「標成快用完了時，順便加到購物清單」打開時：算出這次要一起加的，寫完用提示讓人看到、可以復原。
import { useIntl } from 'react-intl';
import { useMySettings, usePantryBulk } from '../../data/hooks.ts';
import { deleteShoppingItems, listShoppingItems } from '../../data/shopping.ts';
import { useToast } from '../shell/Toast.tsx';
import { chunks } from '../shopping/model.ts';
import { displayName } from './labels.ts';
import { lowShopping, type LowChange, type LowShopping } from './runningLow.ts';

const UNDO_MS = 6000;

export function useRunningLowShopping(kitchenId: string | undefined) {
  const intl = useIntl();
  const toast = useToast();
  const enabled = useMySettings().data?.running_low_to_shopping === true;
  // 復原掛在清單的寫入佇列裡；離開這一頁之後按也有效
  const bulk = usePantryBulk(kitchenId, () => toast(intl.formatMessage({ id: 'pantry.error.write' })));

  // 設定關閉、或沒有剛變成快用完了的：null。用現在的清單比對：家人可能剛加過
  const plan = async (changes: readonly LowChange[]): Promise<LowShopping | null> => {
    if (!kitchenId || !enabled || !changes.some((c) => !c.was && c.now)) return null;
    return lowShopping(changes, await listShoppingItems(kitchenId));
  };

  const message = ({ added }: LowShopping): string =>
    intl.formatMessage(
      { id: 'pantry.low.shopping' },
      { count: added.length, name: added[0] ? displayName(added[0]) : '' },
    );

  // 從清單拿掉剛加的
  const removeAdded = async ({ shopping }: LowShopping) => {
    for (const ids of chunks(shopping.map((s) => s.id))) await deleteShoppingItems(ids);
  };

  // 編輯頁、新增頁的提示：復原只從清單拿掉剛加的，快用完了的標記留著
  const notify = (result: LowShopping) =>
    toast(
      message(result),
      result.added.length > 0
        ? {
            action: { label: intl.formatMessage({ id: 'pantry.restore' }), onClick: () => bulk.mutate(() => removeAdded(result)) },
            durationMs: UNDO_MS,
          }
        : undefined,
    );

  return { plan, message, removeAdded, notify };
}
