import { useState } from 'react';
import { useIntl } from 'react-intl';
import type { ShoppingItem } from '../../data/shopping.ts';
import { SortableItem } from '../../ui/SortableList.tsx';
import { Icon } from '../shell/Icon.tsx';
import { displayName } from '../pantry/labels.ts';

// 清單的一列：把手、勾選框、可以直接改的名稱與備註、刪掉（17〈購物清單〉）
export function ShoppingRow({ item, onCheck, onRename, onNote, onDelete }: {
  item: ShoppingItem;
  onCheck: (checked: boolean) => void;
  onRename: (name: string) => void;
  onNote: (note: string | null) => void;
  onDelete: () => void;
}) {
  const intl = useIntl();
  const name = displayName(item);
  const runningLow = item.source === 'running_low';
  const struck = item.checked ? 'text-ink-muted line-through' : '';
  return (
    <SortableItem
      id={item.id}
      handleLabel={intl.formatMessage({ id: 'shopping.reorder' }, { name })}
      handleClassName="flex h-12 w-9 flex-none cursor-grab items-center justify-center border-0 bg-transparent p-0 text-ink-muted"
      className="flex items-center"
    >
      <label className="flex h-12 w-9 flex-none cursor-pointer items-center justify-center">
        <input
          type="checkbox"
          aria-label={intl.formatMessage({ id: 'shopping.check' }, { name })}
          checked={item.checked}
          onChange={(e) => onCheck(e.target.checked)}
          className="size-5 accent-ink"
        />
      </label>
      <div className="group flex min-h-12 min-w-0 flex-1 flex-col justify-center py-1">
        <InlineField
          value={name}
          label={intl.formatMessage({ id: 'shopping.name.label' }, { name })}
          maxLength={60}
          onSave={onRename}
          className={`h-8 w-full text-[16px] ${struck || 'text-ink'}`}
        />
        {/* 沒有備註、也沒有標籤時，點進名稱才出現備註那一行 */}
        <div className={`-mt-1 items-center gap-1.5 text-small text-ink-muted ${item.note || runningLow ? 'flex' : 'hidden group-focus-within:flex'}`}>
          {runningLow && <span className="flex-none px-1">{intl.formatMessage({ id: 'shopping.runningLow' })}</span>}
          {/* iPhone 對焦小於 16px 的輸入框會放大整個畫面：字級維持 16px，整個縮成 13px */}
          <div className={`h-[26px] min-w-0 flex-1 overflow-hidden ${item.note ? '' : 'hidden group-focus-within:block'}`}>
            <InlineField
              value={item.note ?? ''}
              label={intl.formatMessage({ id: 'shopping.note.label' }, { name })}
              placeholder={intl.formatMessage({ id: 'shopping.note.placeholder' })}
              maxLength={100}
              onSave={(v) => onNote(v.trim() || null)}
              className={`block h-8 w-[123.08%] origin-top-left scale-[0.8125] text-[16px] text-ink-muted ${item.checked ? 'line-through' : ''}`}
            />
          </div>
        </div>
      </div>
      <button
        type="button"
        aria-label={intl.formatMessage({ id: 'shopping.delete' }, { name })}
        onClick={onDelete}
        className="flex h-12 w-11 flex-none items-center justify-center border-0 bg-transparent p-0 text-ink-muted"
      >
        <Icon name="close" size={18} />
      </button>
    </SortableItem>
  );
}

// 直接點了就能改的一行字：失焦或按 Enter 存。沒在改的時候顯示清單現在的值（家人改了會跟著變）
function InlineField({ value, label, placeholder, maxLength, onSave, className }: {
  value: string;
  label: string;
  placeholder?: string;
  maxLength: number;
  onSave: (value: string) => void;
  className: string;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <input
      type="text"
      aria-label={label}
      value={draft ?? value}
      placeholder={placeholder}
      maxLength={maxLength}
      autoComplete="off"
      enterKeyHint="done"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === undefined) return;
        setDraft(undefined);
        if (draft !== value) onSave(draft);
      }}
      onKeyDown={(e) => {
        // 中文輸入法選字時的 Enter 不算（Safari 只給 keyCode 229）
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
      className={`rounded-tag border-0 bg-transparent px-1 py-0 font-[inherit] text-ellipsis placeholder:text-ink-muted focus:bg-bg focus-visible:outline-none ${className}`}
    />
  );
}
