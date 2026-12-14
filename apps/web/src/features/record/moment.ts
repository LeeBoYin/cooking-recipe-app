// 做菜的時刻（02 A〈發佈後的慶祝與做菜的時刻〉）的文字組合；畫面在 Moment.tsx
import { todayLocal } from '../uses/model.ts';
import { t } from '../../i18n/index.ts';

// publish_cook 回傳的 moment。判斷全在資料庫，前端只照著畫
export type CookMoment =
  | {
      kind: 'wish_done';
      wish_created_at: string;
      // 想做卡片的縮圖：網址的縮圖 → 朋友或自己紀錄的代表照（Storage 路徑）→ 都沒有用想做的圖示
      thumb_url: string | null;
      thumb_path: string | null;
      source:
        | { kind: 'cook'; user_id: string; name: string; title: string }
        | { kind: 'wish'; user_id: string; name: string }
        | null;
    }
  | { kind: 'first_continue'; friend_id: string | null; friend_name: string | null; thumb_path: string | null }
  | { kind: 'second_time'; cooked_on: string; thumb_path: string | null };

// 「這個月」「10 月」「2025 年 10 月」；day 是 'YYYY-MM-DD'
export function monthWhen(day: string, now = new Date()): string {
  const [year = 0, month = 1] = day.split('-').map(Number);
  if (year !== now.getFullYear()) return t('mine.monthWithYear', { year, month });
  return month === now.getMonth() + 1 ? t('record.moment.thisMonth') : t('mine.month', { month });
}

// 做的日期是今天回 null；不是今天回「12 月 3 日」，不是今年的加年份
function dayUnlessToday(day: string, now: Date): string | null {
  if (day === todayLocal(now)) return null;
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const md = t('mine.day', { month, day: date });
  return year === now.getFullYear() ? md : t('mine.dayWithYear', { year, day: md });
}

export function momentSentence(moment: CookMoment, cookedOn: string, now = new Date()): string {
  if (moment.kind === 'first_continue') {
    return t('record.moment.firstContinue', { name: moment.friend_name ?? t('record.moment.friend') });
  }
  const date = dayUnlessToday(cookedOn, now);
  if (moment.kind === 'wish_done') {
    const when = monthWhen(todayLocal(new Date(moment.wish_created_at)), now);
    return date ? t('record.moment.wishDoneOn', { when, date }) : t('record.moment.wishDone', { when });
  }
  const when = monthWhen(moment.cooked_on, now);
  return date ? t('record.moment.secondTimeOn', { when, date }) : t('record.moment.secondTime', { when });
}
