import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { WishForm, type WishInitial } from './WishForm.tsx';

// 收進想做的面板（17 畫面 3）：從下方滑出，裡面是 WishForm
// adding：從「＋」新增（文案用「新增」）；initial：從朋友的紀錄的「我也想做」進來時帶菜名與來源紀錄
// collectionIds：從清單的頁面新增時，預先勾好那個清單
export function WishSheet({
  initial,
  adding = false,
  collectionIds,
  onClose,
}: {
  initial?: WishInitial;
  adding?: boolean;
  collectionIds?: string[];
  onClose: () => void;
}) {
  const title = t(adding ? 'wish.add.sheet.title' : 'wish.sheet.title');
  return (
    <Sheet label={title} onClose={onClose} size="tall">
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{title}</h2>
          <WishForm initial={initial} adding={adding} collectionIds={collectionIds} onSaved={close} />
        </div>
      )}
    </Sheet>
  );
}
