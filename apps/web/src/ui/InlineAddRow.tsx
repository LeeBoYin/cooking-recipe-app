import { useEffect, useRef } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { matchIngredientName, parseIngredientNames, searchIngredients, type ExistingItem, type ParsedName } from '@zhusha/ingredients';
import { ItemIcon } from '../icons/ItemIcon.tsx';
import { Icon } from '../features/shell/Icon.tsx';

// 清單最後一列的新增：一個輸入框打一樣或好幾樣食材，正下方接著字典的搜尋結果或「會加入」預覽（17 新增食材頁）。
// 輸入框一直是同一個元素（放在清單裡固定的位置，不要依條件換掉它），加完 iPhone 的鍵盤才不會收起來。
export function InlineAddRow({
  value, onChange, items, isHave, isCarded, onAdd, haveLabel = 'pantry.tag.have', autoFocus = false, revealKey, bottomInset = 0,
}: {
  value: string;
  onChange: (v: string) => void; // 加完要不要清空由外面決定
  items: ExistingItem[] | undefined; // 清單現有的；還沒讀到時不給搜尋結果、Enter 也不加
  isHave: (item: ExistingItem) => boolean; // 清單（廚房）已經有
  isCarded: (item: ExistingItem) => boolean; // 已經準備要加、不能再點
  onAdd: (items: ExistingItem[]) => void;
  haveLabel?: string; // 搜尋結果上「已經有」的標籤
  autoFocus?: boolean; // iPhone 不一定會自動跳出鍵盤（系統只在使用者點擊時才開），點進來的地方要先 primeKeyboard
  revealKey?: unknown; // 上面清單的長度之類：變了、而且游標還在輸入框時，捲到看得到輸入框
  bottomInset?: number; // 畫面下方被固定按鈕蓋住的高度（px）
}) {
  const row = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const intl = useIntl();
  const names = parseIngredientNames(value, items ?? []);

  useEffect(() => {
    if (document.activeElement === input.current) reveal(row.current, input.current, bottomInset);
  }, [value, revealKey, bottomInset]);

  // 鍵盤的 Enter：打好幾樣就全部加入；打一樣時只加字典裡剛好叫這個名字的，搜尋沒有結果才當自訂加入
  function onEnter() {
    const [first] = names;
    if (!first || !items) return;
    if (names.length > 1) {
      const fresh = names.filter((n) => !n.existing && !isCarded(n));
      if (fresh.length > 0) onAdd(fresh);
      return;
    }
    const decided = first.ingredient_id !== null || searchIngredients(first.raw_name).length === 0;
    if (decided && !isCarded(first)) onAdd([first]);
  }

  // 點搜尋結果或「加入 N 樣」之後，游標回到輸入框
  function pick(added: ExistingItem[]) {
    input.current?.focus({ preventScroll: true });
    onAdd(added);
  }

  return (
    <div ref={row} className="flex flex-col gap-2">
      <div className="relative">
        <Icon name="search" size={20} className="pointer-events-none absolute top-3 left-3 text-ink-muted" />
        <input
          ref={input}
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
            onEnter();
          }}
          placeholder={intl.formatMessage({ id: 'pantry.search.placeholder' })}
          className="h-11 w-full rounded-card border-0 bg-surface pr-11 pl-10 text-body text-ink"
        />
        {value && (
          <button
            type="button"
            aria-label={intl.formatMessage({ id: 'pantry.search.clear' })}
            onMouseDown={keepFocus}
            onClick={() => {
              onChange('');
              input.current?.focus({ preventScroll: true });
            }}
            className="absolute top-0 right-0 flex size-11 items-center justify-center border-0 bg-transparent text-ink-muted"
          >
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      {items && names.length > 0 && (
        // 點下面的結果時輸入框不失焦，iPhone 的鍵盤才不會收起來
        <div onMouseDown={keepFocus}>
          <NameSuggestions names={names} isHave={isHave} isCarded={isCarded} onAdd={pick} haveLabel={haveLabel} />
        </div>
      )}
    </div>
  );
}

const keepFocus = (e: React.MouseEvent) => e.preventDefault();

// 讓輸入框和下面的結果進到看得到的範圍（扣掉鍵盤與下方按鈕）；放不下時以看得到輸入框為先
function reveal(row: HTMLElement | null, input: HTMLElement | null, bottomInset: number) {
  if (!row || !input) return;
  const view = window.visualViewport;
  const top = (view?.offsetTop ?? 0) + 8;
  const bottom = (view ? view.offsetTop + view.height : window.innerHeight) - bottomInset;
  const below = row.getBoundingClientRect().bottom - bottom;
  const room = input.getBoundingClientRect().top - top;
  const delta = room < 0 ? room : Math.max(0, Math.min(below, room));
  if (delta !== 0) window.scrollBy({ top: delta });
}

const TAG = 'rounded-tag bg-line-soft px-1.5 text-small font-bold text-ink-muted';

function NameSuggestions({ names, isHave, isCarded, onAdd, haveLabel }: {
  names: ParsedName[]; // 輸入框切開、比對過的
  isHave: (item: ExistingItem) => boolean;
  isCarded: (item: ExistingItem) => boolean;
  onAdd: (items: ExistingItem[]) => void;
  haveLabel: string;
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
