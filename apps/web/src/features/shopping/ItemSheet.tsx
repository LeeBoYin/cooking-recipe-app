import { useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { useDeleteShoppingItem, useUpdateShoppingNote } from '../../data/hooks.ts';
import type { ShoppingItem } from '../../data/shopping.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { displayName } from '../pantry/labels.ts';

// 點清單的一列打開：改備註，或從清單拿掉
export function ItemSheet({ kitchenId, item, onClose }: { kitchenId: string | undefined; item: ShoppingItem; onClose: () => void }) {
  const intl = useIntl();
  const update = useUpdateShoppingNote(kitchenId);
  const remove = useDeleteShoppingItem(kitchenId);
  const [note, setNote] = useState(item.note ?? '');
  const name = displayName(item);
  const busy = update.isPending || remove.isPending;

  return (
    <Sheet label={intl.formatMessage({ id: 'shopping.edit' }, { name })} onClose={onClose}>
      {(requestClose) => (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate({ id: item.id, note: note.trim() || null }, { onSuccess: requestClose });
          }}
        >
          <h2 className="m-0 font-round text-card-title">{name}</h2>
          <label className="flex flex-col gap-1 text-caption font-bold">
            <FormattedMessage id="shopping.note.label" />
            <input
              type="text"
              value={note}
              maxLength={100}
              enterKeyHint="done"
              onChange={(e) => setNote(e.target.value)}
              placeholder={intl.formatMessage({ id: 'shopping.note.placeholder' })}
              className="h-11 rounded-card border border-line bg-surface px-3 text-body font-normal text-ink"
            />
          </label>
          {(update.isError || remove.isError) && (
            <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="shopping.error.write" /></p>
          )}
          <button type="submit" disabled={busy} className="h-12 rounded-card border-0 bg-bulb text-body font-bold text-ink disabled:opacity-50">
            <FormattedMessage id="common.save" />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => remove.mutate(item.id, { onSuccess: requestClose })}
            className="h-11 rounded-card border-0 bg-transparent text-body font-bold text-error disabled:opacity-50"
          >
            <FormattedMessage id="shopping.delete" />
          </button>
        </form>
      )}
    </Sheet>
  );
}
