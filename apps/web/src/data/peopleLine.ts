import { t } from '../i18n/index.ts';

// 「你、阿美和其他 3 位朋友」這一段（02 C）。you：看的人自己也在；names：最近的幾位朋友的名字（最多兩個，超過的不用給）；
// others：名單裡朋友的總人數（含沒有名字的）。
// 前兩個位置先放「你」、再放朋友的名字；其餘的合成「其他 n 位朋友」。沒有人、或沒有任何名字可以寫就回 null
export function peopleText({ you, names, others }: { you: boolean; names: string[]; others: number }): string | null {
  const shown = [...(you ? [t('people.you')] : []), ...names].slice(0, 2);
  const total = others + (you ? 1 : 0);
  if (total <= 0 || shown.length === 0) return null;
  const extra = total - shown.length;
  const a = shown[0] ?? '';
  const b = shown[1];
  if (extra <= 0) return b === undefined ? a : t('people.pair', { a, b });
  return b === undefined ? t('people.more1', { a, n: extra }) : t('people.more2', { a, b, n: extra });
}
