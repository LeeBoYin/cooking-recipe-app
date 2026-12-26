// 同一個人同一天的分享收成一張（02 G〈同一天的分享收成一張〉）。只在前端分組：純函式，方便測試。
import type { FeedCookItem, FeedCursor, FeedItem, FeedWishItem } from '../../data/feed.ts';
import { newer } from './feedSeen.ts';

export const GROUP_MIN = 3;
// 清晨 5 點換日：凌晨分享的算前一天
const DAY_START_HOUR = 5;

/** 發佈時間算哪一天：照看的人手機的時區 */
export function feedDay(publishedAt: string): string {
  const d = new Date(publishedAt);
  if (d.getHours() < DAY_START_HOUR) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

interface GroupBase {
  key: string;
  // 最新那一則的時間
  publishedAt: string;
  // 比「看到哪裡」新的
  newIds: Set<string>;
}

export type FeedGroup = GroupBase &
  ({ type: 'cooks'; items: FeedCookItem[] } | { type: 'wishes'; items: FeedWishItem[] });

export type FeedEntry = { type: 'single'; key: string; item: FeedItem } | FeedGroup;

// 會收在一起的那一組；null＝一定獨立一張（歡迎卡片、時節卡、特地請你來看的紀錄）
function groupKey(item: FeedItem): string | null {
  const groupable = item.kind === 'wish' || (item.kind === 'cook' && !item.invitedMe);
  return groupable ? `${item.authorId}|${item.kind}|${feedDay(item.publishedAt)}` : null;
}

export interface GroupOptions {
  me: string | undefined;
  // 還沒有朋友時不收
  enabled: boolean;
  // 載入這一次動態時「看到哪裡」；null 是還沒記過：都不標新的
  seen: FeedCursor | null;
  // 還有下一頁時的游標（目前載到最舊的一則）
  next: FeedCursor | null;
}

/**
 * 動態的一則一則排成卡片：3 則以上的那一組放在排最前面那一則的位置。
 * 還有下一頁時，最舊那一天可能還沒載完：從那一天第一張可能收合的卡片起先不畫，
 * 下一頁到了才一起出現，已經看得到的卡片不會換樣子
 */
export function groupFeed(items: FeedItem[], { me, enabled, seen, next }: GroupOptions): FeedEntry[] {
  const single = (item: FeedItem): FeedEntry => ({ type: 'single', key: item.postId, item });
  if (!enabled) return items.map(single);

  const groups = new Map<string, FeedItem[]>();
  for (const item of items) {
    const key = groupKey(item);
    if (key) groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  const openDay = next ? feedDay(next.publishedAt) : null;
  const isNew = (i: FeedItem) => !!seen && i.authorId !== me && newer(i, seen.publishedAt, seen.id);
  const entries: FeedEntry[] = [];
  const placed = new Set<string>();
  for (const item of items) {
    const key = groupKey(item);
    if (key && openDay === feedDay(item.publishedAt)) break;
    const members = key ? groups.get(key)! : null;
    if (!key || !members || members.length < GROUP_MIN) {
      entries.push(single(item));
      continue;
    }
    if (placed.has(key)) continue;
    placed.add(key);
    // 新的在前，兩段各自都是新的時間在前
    const sorted = [...members].sort(
      (a, b) => Number(isNew(b)) - Number(isNew(a)) || (newer(a, b.publishedAt, b.postId) ? -1 : 1),
    );
    const base = {
      key: `group:${key}`,
      publishedAt: members.reduce((m, i) => (i.publishedAt > m ? i.publishedAt : m), item.publishedAt),
      newIds: new Set(members.filter(isNew).map((i) => i.postId)),
    };
    // 同一組的 key 裡有 kind，成員一定是同一種
    entries.push(
      item.kind === 'cook'
        ? { ...base, type: 'cooks', items: sorted as FeedCookItem[] }
        : { ...base, type: 'wishes', items: sorted as FeedWishItem[] },
    );
  }
  return entries;
}

/** 近況卡片要放的紀錄是不是全部都在同一張收合卡片裡（是的話不放，02 G〈近況卡片〉） */
export function recapInOneGroup(entries: FeedEntry[], cookIds: string[]): boolean {
  return entries.some((e) => {
    if (e.type !== 'cooks') return false;
    const ids = new Set(e.items.map((i) => i.postId));
    return cookIds.every((id) => ids.has(id));
  });
}

/** 照片牆每一排幾張：大格在上面，每一排都排滿（17〈同一天的分享收成一張〉） */
export function wallRows(count: number): number[] {
  if (count === 3) return [1, 2];
  const twos = count % 3 === 1 ? [2, 2] : count % 3 === 2 ? [2] : [];
  const rest = count - twos.length * 2;
  return [...twos, ...Array<number>(rest / 3).fill(3)];
}
