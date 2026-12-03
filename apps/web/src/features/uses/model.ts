import type { Cook, CookUse, SourceInput } from '../../data/cooks.ts';
import type { FeedCookItem } from '../../data/feed.ts';

// 一筆紀錄「用了」的一個來源（畫面用）。cookId 是 null 的是來源已經整筆刪除，只顯示「已刪除的紀錄」
export interface UsedItem {
  key: string;
  cookId: string | null;
  title: string | null;
  subtitle: string | null;
  cookedOn: string | null;
  thumbPath: string | null;
  deleted: boolean;
  // 朋友做的才有（自己的是 null）；顯示「阿美做的」
  authorId: string | null;
}

export const MAX_USES = 5;

export function fromCookUse(u: CookUse): UsedItem {
  return {
    key: u.source_id,
    cookId: u.cook_id,
    title: u.title,
    subtitle: u.subtitle,
    cookedOn: u.cooked_on,
    thumbPath: u.thumb_path,
    deleted: u.is_deleted,
    authorId: u.author_id,
  };
}

export function fromCook(cook: Cook, thumbPath: string | null): UsedItem {
  return {
    key: cook.id,
    cookId: cook.id,
    title: cook.title,
    subtitle: cook.subtitle,
    cookedOn: cook.cooked_on,
    thumbPath,
    deleted: false,
    authorId: null,
  };
}

// 動態裡朋友的紀錄（挑「用了」的朋友分頁）
export function fromFeedCook(item: FeedCookItem): UsedItem {
  return {
    key: item.postId,
    cookId: item.postId,
    title: item.title,
    subtitle: item.subtitle,
    cookedOn: item.cookedOn,
    thumbPath: item.photos[0]?.thumb_path ?? null,
    deleted: false,
    authorId: item.authorId,
  };
}

// 送給 save_cook、update_cook 的 p_sources：已經整筆刪除的（沒有 ID）不送，等於拿掉
export function usesInput(items: UsedItem[]): SourceInput[] {
  return items.flatMap((i) => (i.cookId ? [{ kind: 'uses' as const, source_cook_id: i.cookId }] : []));
}

// 挑選面板列得出來的：不是這一筆本身、做的日期不晚於這一筆、還沒選
export function canPickUse(
  cook: Pick<Cook, 'id' | 'cooked_on'>,
  ctx: { selfId: string; cookedOn: string; selected: UsedItem[] },
): boolean {
  return cook.id !== ctx.selfId && cook.cooked_on <= ctx.cookedOn && !ctx.selected.some((s) => s.cookId === cook.id);
}

// 使用者時區的今天（'YYYY-MM-DD'）：新草稿的做的日期預設是今天
export function todayLocal(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
