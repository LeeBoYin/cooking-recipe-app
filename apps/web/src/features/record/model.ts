// 發一筆紀錄的純邏輯（排序、張數、接在哪個版本）；畫面與資料請求不放這裡，方便測試。
import { normalizeTerm } from '@zhusha/core';
import type { MyDish, VersionChoice } from '../../data/cooks.ts';

export const MAX_PHOTOS = 10;

// 新選的照片接在已有的後面，超過 10 張只收前面的
export function takePicked<T>(current: number, picked: T[]): { take: T[]; overflow: boolean } {
  const room = Math.max(0, MAX_PHOTOS - current);
  return { take: picked.slice(0, room), overflow: picked.length > room };
}

export function movePhoto<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(Math.min(Math.max(to, 0), next.length), 0, item as T);
  return next;
}

// 菜名對到自己已經做過的哪一道菜：和字典名稱、或最近一筆的菜名一樣（正規化後）
export function findDishGroup(dishes: readonly MyDish[], title: string): MyDish | null {
  const term = normalizeTerm(title);
  if (term === '') return null;
  return (
    dishes.find((d) => (d.dish_name && normalizeTerm(d.dish_name) === term) || normalizeTerm(d.last_title) === term) ?? null
  );
}

// 使用者對「接在哪個版本」的選擇：auto 是沒有特別選（同一道菜接在最前面的版本，第一次做就新建）
export type VersionPick =
  | { kind: 'auto' }
  | { kind: 'existing'; id: string }
  | { kind: 'branch'; id: string; label: string; from: string };

export function resolveVersion(
  pick: VersionPick,
  dishes: readonly MyDish[],
  title: string,
  newVersionId: string,
): VersionChoice {
  if (pick.kind === 'existing') return { id: pick.id };
  if (pick.kind === 'branch') return { id: pick.id, new: true, label: pick.label, branched_from: pick.from };
  const group = findDishGroup(dishes, title);
  const first = group?.versions[0];
  return first ? { id: first.version_id } : { id: newVersionId, new: true };
}

export function canPublish(args: { title: string; photoCount: number; allUploaded: boolean }): boolean {
  return args.title.trim() !== '' && args.photoCount >= 1 && args.photoCount <= MAX_PHOTOS && args.allUploaded;
}

// 內文長度分級（產品事件只記分級，不記內容；分界 50 字）
export function bodyLengthClass(body: string): 'none' | 'short' | 'long' {
  const n = Array.from(body.trim()).length;
  return n === 0 ? 'none' : n < 50 ? 'short' : 'long';
}
