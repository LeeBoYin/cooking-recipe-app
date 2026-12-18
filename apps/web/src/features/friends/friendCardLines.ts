import type { FriendCardItem, FriendCardLine } from '../../data/friends.ts';
import { calendarDaysBetween, relativeTime, t } from '../../i18n/index.ts';
import type { IconName } from '../shell/Icon.tsx';

// 朋友卡片摘要的小字（02 I〈朋友卡片〉）：關係，30 天內再接上日期（「做了你想做的・昨天」），超過 30 天不寫日期
export const FRIEND_CARD_DATE_DAYS = 30;

export function lineMeta(line: FriendCardLine, now: Date = new Date()): { relation: string; text: string } {
  const relation = t(`friends.card.${line.kind}`);
  const at = new Date(line.at);
  const recent = !Number.isNaN(at.getTime()) && calendarDaysBetween(at, now) <= FRIEND_CARD_DATE_DAYS;
  return { relation, text: recent ? t('friends.card.meta', { relation, when: relativeTime(at, now) }) : relation };
}

const hasThumb = (item: FriendCardItem | null): item is FriendCardItem => !!item && (!!item.thumbPath || !!item.thumbUrl);

export interface LineThumb {
  item: FriendCardItem;
  icon: IconName;
}

const iconOf = (item: FriendCardItem): IconName => (item.cookId ? 'pot' : 'bulb');

// 要放的縮圖：都做過放兩張（他的在左、我的在右）；其他放做過的那一邊；都沒做過放他的；沒有照片再放我的
export function lineThumbs(line: FriendCardLine): LineThumb[] {
  const { theirs, mine } = line;
  if (line.kind === 'both_cooked' && mine) {
    return [
      { item: theirs, icon: iconOf(theirs) },
      { item: mine, icon: iconOf(mine) },
    ];
  }
  const cookedSide = line.kind === 'i_cooked_they_want' ? mine : line.kind === 'they_cooked_i_want' || line.kind === 'cooked' ? theirs : null;
  const first = cookedSide ?? (hasThumb(theirs) ? theirs : hasThumb(mine) ? mine : theirs);
  return [{ item: first, icon: iconOf(first) }];
}

// 近況那行進他的那一筆；你們之間進「我們之間」
export function linePath(friendId: string, line: FriendCardLine): string {
  if (line.kind === 'cooked' || line.kind === 'wants') {
    return line.theirs.cookId ? `/cook/${line.theirs.cookId}` : `/post/${line.theirs.wishId}`;
  }
  return `/people/${friendId}?tab=us`;
}
