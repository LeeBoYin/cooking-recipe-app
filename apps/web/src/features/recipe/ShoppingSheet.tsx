import { useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import type { ExistingItem } from '@zhusha/ingredients';
import { useAddShoppingItems, useShoppingItems } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { newShoppingItems } from '../shopping/model.ts';

export type ShoppingLine = { id: string; text: string; have: boolean; item: ExistingItem };

// 「列出要買的」：這道菜的所有食材，廚房有的標「廚房有」、先不勾，其他先勾好。
// 勾選的可以加到購物清單，或複製、分享（一行一樣）；不會改到廚房的食材清單。
export function ShoppingSheet({ kitchenId, title, lines, onClose }: {
  kitchenId: string | undefined;
  title: string;
  lines: ShoppingLine[];
  onClose: () => void;
}) {
  const intl = useIntl();
  const [checked, setChecked] = useState(() => new Set(lines.filter((l) => !l.have).map((l) => l.id)));
  const [notice, setNotice] = useState<'copied' | 'failed' | { added: number } | 'addFailed' | null>(null);
  const shopping = useShoppingItems(kitchenId);
  const add = useAddShoppingItems(kitchenId);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const text = lines.filter((l) => checked.has(l.id)).map((l) => l.text).join('\n');

  function toggle(id: string) {
    setNotice(null);
    setChecked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('copied');
    } catch {
      setNotice('failed');
    }
  }

  async function share() {
    try {
      await navigator.share({ title, text });
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return; // 使用者自己關掉分享選單
      await copy(); // 分享不成功就退回複製
    }
  }

  // 已經在清單上的不重複加
  async function addToList() {
    const items = newShoppingItems(lines.filter((l) => checked.has(l.id)).map((l) => l.item), shopping.data ?? []);
    if (items.length === 0) {
      setNotice({ added: 0 });
      return;
    }
    try {
      await add.mutateAsync(items);
      track('shopping.add', { method: 'recipe', count: items.length });
      setNotice({ added: items.length });
    } catch {
      setNotice('addFailed');
    }
  }

  const BTN = 'flex h-12 flex-1 items-center justify-center rounded-card border-0 text-body font-bold disabled:opacity-40';
  return (
    <Sheet label={intl.formatMessage({ id: 'recipe.buy.title' })} onClose={onClose}>
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 font-round text-card-title">{title}</h2>
        <span className="text-small text-ink-muted"><FormattedMessage id="recipe.buy.hint" /></span>
      </div>
      <ul className="m-0 list-none rounded-card bg-surface px-3 py-0.5">
        {lines.map((l) => (
          <li key={l.id} className="border-b border-line-soft last:border-b-0">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 py-2 text-[15px]">
              <input
                type="checkbox"
                checked={checked.has(l.id)}
                onChange={() => toggle(l.id)}
                className="size-5 flex-none accent-ink"
              />
              <span className="flex-1">{l.text}</span>
              {l.have && (
                <span className="whitespace-nowrap rounded-tag bg-line-soft px-2 py-0.5 text-small text-ink-muted">
                  <FormattedMessage id="recipe.buy.have" />
                </span>
              )}
            </label>
          </li>
        ))}
      </ul>
      <p role="status" className="m-0 min-h-5 text-small text-ink-muted">
        {notice === 'copied' && <FormattedMessage id="recipe.buy.copied" />}
        {notice === 'failed' && <FormattedMessage id="recipe.buy.copyFailed" />}
        {notice === 'addFailed' && <span className="text-error"><FormattedMessage id="shopping.error.write" /></span>}
        {typeof notice === 'object' && notice && <FormattedMessage id="recipe.buy.added" values={{ count: notice.added }} />}
      </p>
      <button
        type="button"
        disabled={checked.size === 0 || !shopping.data || add.isPending}
        onClick={() => void addToList()}
        className="h-12 flex-none rounded-card border-0 bg-bulb text-body font-bold text-ink disabled:opacity-40"
      >
        <FormattedMessage id="recipe.buy.add" />
      </button>
      <div className="flex gap-2.5">
        <button type="button" disabled={checked.size === 0} onClick={() => void copy()} className={`${BTN} bg-surface text-ink`}>
          <FormattedMessage id="recipe.buy.copy" />
        </button>
        {canShare && (
          <button type="button" disabled={checked.size === 0} onClick={() => void share()} className={`${BTN} bg-surface text-ink`}>
            <FormattedMessage id="recipe.buy.share" />
          </button>
        )}
      </div>
    </Sheet>
  );
}
