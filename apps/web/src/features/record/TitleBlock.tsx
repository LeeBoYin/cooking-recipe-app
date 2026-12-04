import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { suggestDishNames } from '../../data/dishes.ts';
import { t } from '../../i18n/index.ts';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

// 菜名與副標題合成一塊：上下兩行、中間一條 divider，不放標籤；菜名打字時跳出建議清單（17 第四節 5b、2b）。
// 發紀錄的「寫內容」（WriteStage）與編輯紀錄（CookPage 的 EditView）共用，長度上限也一樣（菜名 60 字、副標題 40 字的輸入框上限，資料庫再檢查一次）。
export function TitleBlock({
  title,
  onTitle,
  subtitle,
  onSubtitle,
}: {
  title: string;
  onTitle: (v: string) => void;
  subtitle: string;
  onSubtitle: (v: string) => void;
}) {
  const titleId = useId();
  const subtitleId = useId();
  const [focused, setFocused] = useState(false);
  const debounced = useDebounced(title.trim(), 250);
  const suggestions = useQuery({
    queryKey: ['dish-suggest', debounced],
    queryFn: () => suggestDishNames(debounced),
    enabled: debounced !== '',
    staleTime: 5 * 60 * 1000,
  });
  const list = (suggestions.data ?? []).filter((n) => n !== title.trim());

  return (
    <div className="relative">
      <div className="overflow-hidden rounded-card border border-solid border-line bg-surface">
        <input
          id={titleId}
          aria-label={t('record.write.dishName')}
          className="block h-12 w-full border-0 bg-transparent px-3 font-[inherit] text-card-title font-bold text-ink placeholder:font-normal placeholder:text-ink-muted"
          value={title}
          maxLength={60}
          placeholder={t('record.write.dishNamePlaceholder')}
          autoComplete="off"
          enterKeyHint="next"
          onChange={(e) => onTitle(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        <div className="border-t border-solid border-divider" />
        <input
          id={subtitleId}
          aria-label={t('record.write.subtitle')}
          className="block h-11 w-full border-0 bg-transparent px-3 font-[inherit] text-body text-ink placeholder:text-ink-muted"
          value={subtitle}
          maxLength={40}
          placeholder={t('record.write.subtitlePlaceholder')}
          autoComplete="off"
          enterKeyHint="next"
          onChange={(e) => onSubtitle(e.target.value.replace(/[\r\n]+/g, ' '))}
        />
      </div>
      {focused && list.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-10 m-0 mt-1 list-none overflow-hidden rounded-card border border-solid border-line bg-surface p-0 shadow-lg">
          {list.map((name) => (
            <li key={name} className="[&+&]:border-t [&+&]:border-solid [&+&]:border-divider">
              <button
                type="button"
                // 先於輸入框失焦，點的才算數
                onPointerDown={(e) => { e.preventDefault(); onTitle(name); }}
                className="min-h-11 w-full border-0 bg-transparent px-3 text-left font-[inherit] text-list text-ink"
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
