import type { SharedKind } from '../../data/person.ts';
import type { PlainTextKey } from '../../i18n/index.ts';

// 「我們之間」的四組，照這個順序出現。title 是朋友頁面上的小標題；pageTitle 是一組的頁面的標題（要帶朋友的暱稱）
export const SHARED_GROUPS = [
  { kind: 'both_cooked', title: 'person.us.bothCooked', hint: 'person.us.bothCooked.hint', pageTitle: 'person.us.bothCooked.page' },
  { kind: 'i_cooked_they_want', title: 'person.us.iCooked', hint: 'person.us.iCooked.hint', pageTitle: 'person.us.iCooked.page' },
  { kind: 'they_cooked_i_want', title: 'person.us.theyCooked', hint: 'person.us.theyCooked.hint', pageTitle: 'person.us.theyCooked.page' },
  { kind: 'both_want', title: 'person.us.bothWant', hint: 'person.us.bothWant.hint', pageTitle: 'person.us.bothWant.page' },
] as const satisfies readonly { kind: SharedKind; title: PlainTextKey; hint: PlainTextKey; pageTitle: string }[];
