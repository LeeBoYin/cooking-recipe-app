import type { SharedKind } from '../../data/person.ts';
import type { PlainTextKey } from '../../i18n/index.ts';

// 「我們之間」的四組，照這個順序出現
export const SHARED_GROUPS: { kind: SharedKind; title: PlainTextKey; hint: PlainTextKey }[] = [
  { kind: 'both_cooked', title: 'person.us.bothCooked', hint: 'person.us.bothCooked.hint' },
  { kind: 'i_cooked_they_want', title: 'person.us.iCooked', hint: 'person.us.iCooked.hint' },
  { kind: 'they_cooked_i_want', title: 'person.us.theyCooked', hint: 'person.us.theyCooked.hint' },
  { kind: 'both_want', title: 'person.us.bothWant', hint: 'person.us.bothWant.hint' },
];
