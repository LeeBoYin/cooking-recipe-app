import { FormattedMessage, useIntl } from 'react-intl';
import { matchIngredientName, searchIngredients, type ExistingItem, type ParsedName } from '@zhusha/ingredients';
import { ItemIcon } from '../../icons/ItemIcon.tsx';
import { Icon } from '../shell/Icon.tsx';

// 一個輸入框打一樣或好幾樣食材：上面的框（NameInput）和下面的搜尋結果或「會加入」預覽（NameSuggestions）

// 進新增頁時直接對焦（autoFocus），iPhone 不一定會自動跳出鍵盤（系統只在使用者點擊時才開）
export function NameInput({ value, onChange, onSubmit, autoFocus = false }: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  autoFocus?: boolean;
}) {
  const intl = useIntl();
  return (
    <div className="relative min-w-0 flex-1">
      <Icon name="search" size={20} className="pointer-events-none absolute top-3 left-3 text-ink-muted" />
      <input
        type="text"
        autoFocus={autoFocus}
        aria-label={intl.formatMessage({ id: 'pantry.search' })}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        enterKeyHint="done"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // 中文輸入法選字時的 Enter 不算（Safari 只給 keyCode 229）
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          onSubmit();
        }}
        placeholder={intl.formatMessage({ id: 'pantry.search.placeholder' })}
        className="h-11 w-full rounded-card border-0 bg-surface pr-11 pl-10 text-body text-ink"
      />
      {value && (
        <button
          type="button"
          aria-label={intl.formatMessage({ id: 'pantry.search.clear' })}
          onClick={(e) => {
            onChange('');
            e.currentTarget.parentElement?.querySelector('input')?.focus();
          }}
          className="absolute top-0 right-0 flex size-11 items-center justify-center border-0 bg-transparent text-ink-muted"
        >
          <Icon name="close" size={18} />
        </button>
      )}
    </div>
  );
}

const TAG = 'rounded-tag bg-line-soft px-1.5 text-small font-bold text-ink-muted';

export function NameSuggestions({ names, isHave, isCarded, onAdd, haveLabel = 'pantry.tag.have' }: {
  names: ParsedName[]; // 輸入框切開、比對過的
  isHave: (item: ExistingItem) => boolean; // 廚房已經有
  isCarded: (item: ExistingItem) => boolean; // 下面已經有卡片
  onAdd: (items: ExistingItem[]) => void;
  haveLabel?: string; // 搜尋結果上「已經有」的標籤
}) {
  const [first] = names;
  if (!first) return null;

  if (names.length > 1) {
    const pending = names.filter((n) => !isCarded(n));
    const fresh = pending.filter((n) => !n.existing);
    return (
      <section aria-labelledby="add-preview" className="flex flex-col gap-2">
        <h2 id="add-preview" className="m-0 text-card-title font-bold"><FormattedMessage id="pantry.preview" /></h2>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {pending.map((n) => (
            <li key={n.raw_name} className="flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-caption">
              <ItemIcon kind="ingredient" id={n.ingredient_id} size={24} />
              <span className={n.existing ? 'text-ink-muted' : ''}>{n.raw_name}</span>
              {n.existing && <span className={TAG}><FormattedMessage id="pantry.preview.have" /></span>}
              {!n.existing && !n.ingredient_id && <span className={TAG}><FormattedMessage id="pantry.preview.custom" /></span>}
            </li>
          ))}
        </ul>
        <button
          type="button"
          disabled={fresh.length === 0}
          onClick={() => onAdd(fresh)}
          className="h-12 rounded-card border-0 bg-bulb-soft text-body font-bold text-ink disabled:opacity-50"
        >
          <FormattedMessage id="pantry.preview.add" values={{ count: fresh.length }} />
        </button>
      </section>
    );
  }

  const results = searchIngredients(first.raw_name);
  return (
    <ul className="m-0 list-none rounded-card bg-surface px-3 py-0">
      {results.map((r) => {
        const item = { ingredient_id: r.id, raw_name: r.name['zh-TW'] };
        const used = isCarded(item);
        return (
          <li key={r.id} className="border-b border-line-soft last:border-b-0">
            <button
              type="button"
              disabled={used}
              onClick={() => onAdd([item])}
              className="flex min-h-12 w-full items-center gap-3 border-0 bg-transparent py-1 text-left text-body text-ink disabled:text-ink-muted"
            >
              <ItemIcon kind="ingredient" id={r.id} size={32} />
              <span className="flex-1">{r.name['zh-TW']}</span>
              {isHave(item) && (
                <span className="rounded-tag bg-green-soft px-1.5 text-small font-bold text-green">
                  <FormattedMessage id={haveLabel} />
                </span>
              )}
            </button>
          </li>
        );
      })}
      {!matchIngredientName(first.raw_name) && (
        <li>
          <button
            type="button"
            disabled={isCarded(first)}
            onClick={() => onAdd([first])}
            className="min-h-12 w-full border-0 bg-transparent py-1 text-left text-body font-bold text-ink disabled:text-ink-muted"
          >
            <FormattedMessage id="pantry.addCustom" values={{ name: first.raw_name }} />
          </button>
        </li>
      )}
    </ul>
  );
}
