// 字典審查的純邏輯：找字典裡的菜、複製要收的菜名。
import { normalizeTerm } from '@zhusha/core';
import type { DishOption, DishSuggestion, UnmatchedDish } from '../../data/admin.ts';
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

function suggestionTarget(s: DishSuggestion): string {
  if (s.kind === 'alias') return s.dish_name ? t('admin.dict.suggest.alias', { name: s.dish_name }) : t('admin.dict.suggest.aliasNone');
  if (s.kind === 'new_dish') return s.new_name ? t('admin.dict.suggest.newDish', { name: s.new_name }) : t('admin.dict.suggest.newDishNone');
  return t(`admin.dict.suggest.${s.kind}`);
}

// 清單上的一行：建議、沒通過檢查的原因、理由
export function suggestionText(s: DishSuggestion): string {
  const issue = s.issue && t(`admin.dict.suggest.issue.${s.issue}`, { name: s.issue_dish_name ?? '' });
  return [suggestionTarget(s), issue, s.reason].filter(Boolean).join('｜');
}

// 貼給 Claude 開 PR 改字典的文字，照建議分段；標成不收的、AI 認為不收的不放
export function unmatchedText(rows: readonly UnmatchedDish[]): string {
  const sections = { alias: [] as string[], new_dish: [] as string[], check: [] as string[], none: [] as string[] };
  for (const { name, review_status, suggestion: s } of rows) {
    if (review_status === 'skip') continue;
    const because = s?.reason ? `：${s.reason}` : '';
    if (!s) sections.none.push(`- ${name}`);
    else if (s.issue) sections.check.push(`- ${name}：${suggestionText(s)}`);
    else if (s.kind === 'alias') sections.alias.push(`- ${name} → ${s.dish_name}（${s.dish_id}）${because}`);
    else if (s.kind === 'new_dish') sections.new_dish.push(`- ${name} → ${s.new_name}${because}`);
  }
  const blocks = (['alias', 'new_dish', 'check', 'none'] as const)
    .filter((k) => sections[k].length > 0)
    .map((k) => [t(`admin.dict.unmatched.copy.${k}`), ...sections[k]].join('\n'));
  return blocks.length === 0 ? '' : [t('admin.dict.unmatched.copyHead'), ...blocks].join('\n\n');
}
