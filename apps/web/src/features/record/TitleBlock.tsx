import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { normalizeTerm } from '@zhusha/core';
import type { MyDish } from '../../data/cooks.ts';
import { usePhotoUrls, useTextLimit } from '../../data/hooks.ts';
import { suggestDishNames } from '../../data/dishes.ts';
import { t } from '../../i18n/index.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import { DishThumb, lastDoneLabel } from './DishThumb.tsx';
import { overLimit } from './draftSync.ts';
import { findDishGroup } from './model.ts';

const MAX_SUGGESTIONS = 5;

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

// 菜名與副標題合成一塊：上下兩行、中間一條 divider，不放標籤；菜名打字時跳出建議清單（17 第四節 5b、2b）。
// 發紀錄的「寫內容」（WriteStage）與編輯紀錄（CookPage 的 EditView）共用。
// 字數上限讀系統設定：可以打超過，下方寫超過幾個字（用 maxLength 硬擋會截斷貼上的字，也看不出為什麼打不進去）。
export function TitleBlock({
  title,
  onTitle,
  subtitle,
  onSubtitle,
  myDishes,
  onPickDish,
  onChooseMine,
}: {
  title: string;
  onTitle: (v: string) => void;
  subtitle: string;
  onSubtitle: (v: string) => void;
  // 發紀錄才有：自己做過的菜（建議清單的「你做過的」）、選了其中一道、右邊的「從我的菜選」按鈕（沒有就不顯示）
  myDishes?: readonly MyDish[];
  onPickDish?: (dish: MyDish) => void;
  onChooseMine?: () => void;
}) {
  const titleId = useId();
  const subtitleId = useId();
  const errorId = useId();
  const titleOver = overLimit(title, useTextLimit('title'));
  const subtitleOver = overLimit(subtitle, useTextLimit('subtitle'));
  const [focused, setFocused] = useState(false);
  const debounced = useDebounced(title.trim(), 250);
  const suggestions = useQuery({
    queryKey: ['dish-suggest', debounced],
    queryFn: () => suggestDishNames(debounced, 10),
    enabled: debounced !== '',
    staleTime: 5 * 60 * 1000,
  });
  const dishes = myDishes ?? [];
  // 「你做過的」：一道菜一列，在手機上用已讀進來的「我的菜」過濾；菜名已經一樣的不列（已經自動接上了）
  const q = normalizeTerm(title);
  const mine = onPickDish && q !== ''
    ? dishes
        .filter((d) => {
          const names = [d.dish_name ?? '', d.last_title].map(normalizeTerm);
          return names.some((n) => n.includes(q)) && !names.includes(q);
        })
        .slice(0, MAX_SUGGESTIONS)
    : [];
  // 「其他菜名」：字典的名稱與別名；和自己做過的菜一樣的、和輸入一樣的不重複
  const others = (suggestions.data ?? [])
    .filter((n) => n !== title.trim() && !findDishGroup(dishes, n))
    .slice(0, MAX_SUGGESTIONS - mine.length);
  const paths = mine.flatMap((d) => (d.cover_thumb_path ? [d.cover_thumb_path] : []));
  const urls = usePhotoUrls(paths);
  const showHeads = mine.length > 0;

  return (
    <div className="relative">
      {/* 菜名與副標題合成一塊：focus 時整個外框一起畫（和其他輸入框同一種 2px 外框）。輸入框自己的外框會被 overflow-hidden 裁掉，只剩分隔線那一邊，所以關掉 */}
      <div className="overflow-hidden rounded-card border border-solid border-line bg-surface has-[input:focus-visible]:[outline:2px_solid_var(--color-ink)] has-[input:focus-visible]:outline-offset-2">
        <div className="flex items-center">
          <input
            id={titleId}
            aria-label={t('record.write.dishName')}
            className="block h-12 min-w-0 flex-1 border-0 bg-transparent px-3 font-[inherit] text-card-title font-bold text-ink outline-none placeholder:font-normal placeholder:text-ink-muted"
            value={title}
            aria-invalid={titleOver > 0}
            aria-describedby={titleOver > 0 ? errorId : undefined}
            placeholder={t('record.write.dishNamePlaceholder')}
            autoComplete="off"
            enterKeyHint="next"
            onChange={(e) => onTitle(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
          {onChooseMine && dishes.length > 0 && (
            <span className="flex items-center self-stretch border-0 border-l border-solid border-divider">
              <IconButton icon="recipes" label={t('record.mine.button')} className="!text-brand-text" onClick={onChooseMine} />
            </span>
          )}
        </div>
        <div className="border-t border-solid border-divider" />
        <input
          id={subtitleId}
          aria-label={t('record.write.subtitle')}
          className="block h-11 w-full border-0 bg-transparent px-3 font-[inherit] text-body text-ink outline-none placeholder:text-ink-muted"
          value={subtitle}
          aria-invalid={subtitleOver > 0}
          aria-describedby={subtitleOver > 0 ? errorId : undefined}
          placeholder={t('record.write.subtitlePlaceholder')}
          autoComplete="off"
          enterKeyHint="next"
          onChange={(e) => onSubtitle(e.target.value.replace(/[\r\n]+/g, ' '))}
        />
      </div>
      <div id={errorId} role="status" className="text-small text-error">
        {titleOver > 0 && <p className="m-0 mt-1">{t('record.write.tooLong', { field: t('record.write.field.title'), over: titleOver })}</p>}
        {subtitleOver > 0 && <p className="m-0 mt-1">{t('record.write.tooLong', { field: t('record.write.field.subtitle'), over: subtitleOver })}</p>}
      </div>
      {focused && (mine.length > 0 || others.length > 0) && (
        <ul className="absolute inset-x-0 top-full z-10 m-0 mt-1 list-none overflow-hidden rounded-card border border-solid border-line bg-surface p-0 shadow-lg">
          {mine.length > 0 && showHeads && (
            <li className="px-3 pb-1 pt-2 text-small text-ink-muted">{t('record.suggest.mine')}</li>
          )}
          {mine.map((d) => (
            <li key={d.group_key}>
              <button
                type="button"
                // 先於輸入框失焦，點的才算數
                onPointerDown={(e) => { e.preventDefault(); onPickDish?.(d); }}
                className="flex min-h-11 w-full items-center gap-2 border-0 bg-transparent px-3 text-left font-[inherit] text-list text-ink"
              >
                <DishThumb url={d.cover_thumb_path ? urls.data?.[d.cover_thumb_path] : undefined} size={28} />
                <span className="min-w-0 flex-1 truncate">{d.last_title}</span>
                <span className="shrink-0 text-small text-ink-muted">{lastDoneLabel(d.last_cooked_on)}</span>
              </button>
            </li>
          ))}
          {others.length > 0 && showHeads && (
            <li className={`px-3 pb-1 pt-2 text-small text-ink-muted ${mine.length > 0 ? 'border-t border-solid border-divider' : ''}`}>{t('record.suggest.others')}</li>
          )}
          {others.map((name) => (
            <li key={name} className={showHeads ? '' : '[&+&]:border-t [&+&]:border-solid [&+&]:border-divider'}>
              <button
                type="button"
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
