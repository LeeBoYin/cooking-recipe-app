import { useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { useNavigate, useParams } from 'react-router';
import type { StorageZone } from '@zhusha/ingredients';
import { useApplyPantryChanges, useCurrentKitchen, usePantryItems, useRemovePantryItem, useUpdatePantryItem } from '../../data/hooks.ts';
import type { PantryItem } from '../../data/pantry.ts';
import { setBackState } from '../shell/backState.ts';
import { SubPage } from '../shell/SubPage.tsx';
import { todayIn } from './dates.ts';
import { ItemOptions } from './ItemOptions.tsx';
import { useRunningLowShopping } from './useRunningLowShopping.ts';
import { displayName } from './labels.ts';
import { ZoneSelect } from './ZoneSelect.tsx';
import { ItemIcon } from '../../icons/ItemIcon.tsx';

function Form({ item, today, kitchenId }: { item: PantryItem; today: string; kitchenId: string }) {
  const intl = useIntl();
  const navigate = useNavigate();
  const update = useUpdatePantryItem(kitchenId);
  const remove = useRemovePantryItem(kitchenId);
  const apply = useApplyPantryChanges(kitchenId);
  const lowShopping = useRunningLowShopping(kitchenId);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [zone, setZone] = useState(item.zone);
  const [soon, setSoon] = useState(item.want_to_use_soon);
  const [runningLow, setRunningLow] = useState(item.running_low);
  const [expiresAt, setExpiresAt] = useState(item.expires_at);
  const [note, setNote] = useState(item.note ?? '');
  const name = displayName(item);

  async function save() {
    setSaving(true);
    setFailed(false);
    try {
      const low = await lowShopping.plan([{ ...item, was: item.running_low, now: runningLow }]);
      const withList = !!low && low.shopping.length > 0;
      await update.mutateAsync({
        id: item.id,
        // 要一起加進清單時，快用完了留到下一步和清單同一次寫入
        patch: { zone, want_to_use_soon: soon, ...(withList ? {} : { running_low: runningLow }), expires_at: expiresAt, note: note.trim() || null },
      });
      if (withList) await apply.mutateAsync({ add: [], update: [{ id: item.id, running_low: true }], shopping: low.shopping });
      if (low) lowShopping.notify(low);
      // 回到清單時讓這張卡片閃一下
      setBackState({ flash: item.id });
      void navigate(-1);
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h2 className="m-0 flex items-center gap-2 font-round text-heading font-bold">
        <ItemIcon kind="ingredient" id={item.ingredient_id} size={36} /> {name}
      </h2>
      <ZoneSelect value={zone} onChange={setZone} />
      <ItemOptions
        zone={zone as StorageZone}
        soon={soon}
        onSoon={setSoon}
        runningLow={runningLow}
        onRunningLow={setRunningLow}
        expiresAt={expiresAt}
        today={today}
        onExpiresAt={setExpiresAt}
      />
      <label className="flex flex-col gap-1">
        <span className="text-caption font-bold"><FormattedMessage id="pantry.note" /></span>
        <input
          type="text"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="h-12 rounded-card border border-line bg-surface px-3 text-body text-ink"
        />
      </label>
      <button
        type="button"
        disabled={remove.isPending}
        onClick={() => remove.mutate(item.id, { onSuccess: () => void navigate(-1) })}
        className="min-h-11 self-start border-0 bg-transparent px-0 text-caption font-bold text-ink underline underline-offset-4"
      >
        <FormattedMessage id="pantry.remove" />
      </button>
      {(failed || remove.isError) && (
        <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="pantry.error.write" /></p>
      )}
      <div className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-[560px] bg-bg px-4 pt-2 pb-[calc(12px+env(safe-area-inset-bottom))]">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="h-12 w-full rounded-card border-0 bg-bulb text-body font-bold text-ink disabled:opacity-50"
        >
          {intl.formatMessage({ id: saving ? 'pantry.saving' : 'pantry.save' })}
        </button>
      </div>
    </div>
  );
}

// 編輯一樣食材：放哪裡、想先用掉、快用完了、期限、備註，或移除
export function EditPage() {
  const intl = useIntl();
  const { id } = useParams();
  const { kitchen } = useCurrentKitchen();
  const pantry = usePantryItems(kitchen?.id);
  const item = pantry.data?.find((i) => i.id === id);
  return (
    <SubPage srTitle={intl.formatMessage({ id: 'pantry.edit' })}>
      {pantry.isPending ? (
        <p className="m-0 text-caption text-ink-muted"><FormattedMessage id="common.loading" /></p>
      ) : !item || !kitchen ? (
        <p className="m-0 text-caption text-ink-muted"><FormattedMessage id="pantry.notFound" /></p>
      ) : (
        <Form item={item} kitchenId={kitchen.id} today={todayIn(kitchen.timezone)} />
      )}
    </SubPage>
  );
}
