// 字典審查的純邏輯：找字典裡的菜、複製要收的菜名。
import { normalizeTerm } from '@zhusha/core';
import type { DishOption, UnmatchedDish } from '../../data/admin.ts';
import { t } from '../../i18n/index.ts';

// 名稱或別名含有輸入的字：完全相同的在前，再來是名稱短的（比較通用）
export function searchDishes(options: readonly DishOption[], query: string, limit = 8): DishOption[] {
  const q = normalizeTerm(query);
  if (q === '') return [];
  return options
    .filter((o) => o.terms.some((term) => term.includes(q)))
    .map((o) => ({ o, exact: o.terms.includes(q) ? 0 : 1 }))
    .sort((a, b) => a.exact - b.exact || a.o.name.length - b.o.name.length || a.o.name.localeCompare(b.o.name, 'zh-Hant-TW'))
    .slice(0, limit)
    .map(({ o }) => o);
}

// 貼給 Claude 開 PR 改字典的文字；標成不收的不放
export function unmatchedText(rows: readonly UnmatchedDish[]): string {
  const names = rows.filter((r) => r.review_status !== 'skip').map((r) => `- ${r.name}`);
  return names.length === 0 ? '' : [t('admin.dict.unmatched.copyHead'), ...names].join('\n');
}
