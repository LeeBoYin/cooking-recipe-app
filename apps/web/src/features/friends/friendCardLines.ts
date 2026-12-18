import type { FriendCardItem, FriendCardLine } from '../../data/friends.ts';
import { calendarDaysBetween, relativeTime, t } from '../../i18n/index.ts';
import type { IconName } from '../shell/Icon.tsx';

// 朋友卡片的文字、縮圖與去處（02 I〈朋友卡片〉）
export const FRIEND_CARD_DATE_DAYS = 30;

// 關係，30 天內接上日期（「做了你想做的・昨天」）；超過 30 天不寫日期
export function lineMeta(line: FriendCardLine, now: Date = new Date()): string {
  const relation = t(`friends.card.${line.kind}`);
  const at = new Date(line.at);
  const recent = !Number.isNaN(at.getTime()) && calendarDaysBetween(at, now) <= FRIEND_CARD_DATE_DAYS;
  return recent ? t('friends.card.meta', { relation, when: relativeTime(at, now) }) : relation;
}

// 沒寫自我介紹時的那一行：「12 月加入煮啥」，往年的加上年份
export function joinedText(joinedAt: string, now: Date = new Date()): string | null {
  const date = new Date(joinedAt);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  return year === now.getFullYear() ? t('friends.card.joined', { month }) : t('friends.card.joinedYear', { year, month });
}

const hasThumb = (item: FriendCardItem): boolean => !!item.thumbPath || !!item.thumbUrl;

// 縮圖和點進去的是同一筆：放他的。他沒有縮圖才放我的；都做過時不放我的，免得看起來像他做的
export function lineThumb(line: FriendCardLine): { item: FriendCardItem; icon: IconName } {
  const { theirs, mine, kind } = line;
  const item = !hasThumb(theirs) && mine && hasThumb(mine) && kind !== 'both_cooked' ? mine : theirs;
  return { item, icon: item.cookId ? 'pot' : 'bulb' };
}

// 每一行都進他的那一筆：做過的進紀錄，想做的進那則動態；只標成做過了、沒有紀錄的也進那則想做
export function linePath({ theirs }: FriendCardLine): string {
  return theirs.cookId ? `/cook/${theirs.cookId}` : `/post/${theirs.wishId}`;
}
