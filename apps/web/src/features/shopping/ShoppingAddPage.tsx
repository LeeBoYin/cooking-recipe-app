import { useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { parseIngredientNames, sameItem, type ExistingItem } from '@zhusha/ingredients';
import { useAddShoppingItems, useCurrentKitchen, useShoppingItems } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { InlineAddRow } from '../../ui/InlineAddRow.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';
import { newShoppingItems } from './model.ts';

// 購物清單的「＋ 新增」：和新增食材同一個輸入框，打一樣或好幾樣，直接加進清單。非食材也可以加
export function ShoppingAddPage() {
  const intl = useIntl();
  const { kitchen } = useCurrentKitchen();
  const shopping = useShoppingItems(kitchen?.id);
  const add = useAddShoppingItems(kitchen?.id);
  const toast = useToast();
  const [query, setQuery] = useState('');
  const list = shopping.data ?? [];
  const onList = (item: ExistingItem) => list.some((i) => sameItem(i, item));
  const single = parseIngredientNames(query, list).length === 1;

  function addItems(wanted: ExistingItem[]) {
    const items = newShoppingItems(wanted, list);
    if (items.length === 0 || !shopping.data || add.isPending) return;
    const typed = query;
    add.mutate(items, {
      onSuccess: () => {
        track('shopping.add', { method: 'typed', count: items.length });
        toast(intl.formatMessage({ id: 'shopping.add.done' }, { count: items.length }));
        setQuery((q) => (q === typed ? '' : q)); // 等待時又打了字就留著
      },
    });
  }

  return (
    <SubPage title={intl.formatMessage({ id: 'shopping.add.title' })}>
      <div className="flex flex-col gap-3">
        <InlineAddRow
          value={query}
          onChange={setQuery}
          items={shopping.data}
          haveLabel="shopping.tag.onList"
          isHave={onList}
          // 打好幾樣時，清單上有的要留在預覽裡標「已有」；打一樣時不能再點
          isCarded={single ? onList : () => false}
          onAdd={addItems}
          autoFocus
        />
        {shopping.error && (
          <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="shopping.loadError" /></p>
        )}
        {add.isError && (
          <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="shopping.error.write" /></p>
        )}
      </div>
    </SubPage>
  );
}
