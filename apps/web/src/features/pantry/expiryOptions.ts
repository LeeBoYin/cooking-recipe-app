import type { StorageZone } from '@zhusha/ingredients';
import { addDays, addMonths } from './dates.ts';

export type QuickExpiry = { id: string; apply: (today: string) => string };

const days = (id: string, n: number): QuickExpiry => ({ id, apply: (t) => addDays(t, n) });
const months = (id: string, n: number): QuickExpiry => ({ id, apply: (t) => addMonths(t, n) });

const D3 = days('threeDays', 3);
const W1 = days('week', 7);
const W2 = days('twoWeeks', 14);
const M1 = months('month', 1);
const M3 = months('threeMonths', 3);
const M6 = months('halfYear', 6);
const Y1 = months('year', 12);

// 期限的快捷按鈕依放哪裡給（02 期限）。id 對到語系檔的 pantry.expiry.<id>
export const QUICK_EXPIRY: Record<StorageZone, QuickExpiry[]> = {
  fridge: [D3, W1, W2, M1],
  freezer: [M1, M3, M6],
  seasoning: [M1, M3, M6, Y1],
  pantry: [M1, M3, M6, Y1],
};
