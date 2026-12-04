// 發一筆紀錄的純邏輯（排序、張數、接在哪個版本）；畫面與資料請求不放這裡，方便測試。
import { normalizeTerm } from '@zhusha/core';
import type { MyDish, VersionChoice } from '../../data/cooks.ts';
import type { Ancestor } from '../../data/links.ts';
import { todayLocal } from '../uses/model.ts';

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

// ── 發紀錄的兩步：從哪一步怎麼離開（17 第五節〈發紀錄的兩步〉）──

export const recordStepPath = (id: string) => `/record/${id}`;
export const recordWritePath = (id: string) => `/record/${id}/write`;

// 第一步按「‹」：
// - 之前就存在的草稿：直接離開（每次改動都已自動存好）
// - 這次才開的新草稿，有照片或文字：問要不要存
// - 這次才開、什麼都沒有：直接離開，不留草稿
export type LeaveAction = 'ask' | 'leave' | 'leave_saved';

export function leaveFirstStep(i: { isNewDraft: boolean; hasContent: boolean }): LeaveAction {
  if (!i.isNewDraft) return 'leave_saved';
  return i.hasContent ? 'ask' : 'leave';
}

// 第一步「⋯ → 放棄這篇」要不要先確認：這次才開、還沒有照片就直接離開；有照片或之前就存在的草稿先確認
export function discardNeedsConfirm(i: { isNewDraft: boolean; hasPhotos: boolean }): boolean {
  return !i.isNewDraft || i.hasPhotos;
}

// 離開發紀錄要在瀏覽紀錄裡退幾頁（idx 是現在這一頁在這個分頁裡的第幾筆，從 0 開始）。
// depth 是這次疊了幾頁（第一步 1、第二步 2）。下面沒有墊頁（例如直接打開網址）就回傳 null，由呼叫的人換到動態。
export function exitDelta(idx: number, depth: 1 | 2): number | null {
  return idx >= depth ? -depth : null;
}

// ── 做的日期（02 A 第 3 步）──

// 預設：照片裡最早的拍攝日期（使用者時區；晚於今天的不算）；都沒有就是今天
export function defaultCookedOn(takenAts: readonly (string | null | undefined)[], today: string = todayLocal()): string {
  let best: string | null = null;
  for (const at of takenAts) {
    if (!at) continue;
    const time = new Date(at);
    if (Number.isNaN(time.getTime())) continue;
    const day = todayLocal(time);
    if (day <= today && (best === null || day < best)) best = day;
  }
  return best ?? today;
}

// ── 從想做挑（02 A 第 3 步〈想做〉）──

// 做過了：做出來的那筆紀錄還在（2-22 加上「先標成做過了」後，這裡一起補 done_at）
export const wishIsDone = (w: { cooked: unknown }): boolean => w.cooked !== null;

// 挑了一則想做之後，草稿要跟著帶進來的來源：那則想做的網址（連結），以及來自朋友紀錄的接著做。
// 已經有的不重複加；已經做過了的（再做一次）不再帶接著做；原本就挑了朋友的就不換掉
export function wishPickEffect(
  wish: { ancestors: Ancestor | null; source_cook_id: string | null; cooked: unknown },
  current: { sources: readonly Ancestor[]; continueId: string | null },
): { ancestor: Ancestor | null; continueId: string | null } {
  const ancestor = wish.ancestors && !current.sources.some((s) => s.id === wish.ancestors?.id) ? wish.ancestors : null;
  const continueId = current.continueId === null && !wishIsDone(wish) ? wish.source_cook_id : null;
  return { ancestor, continueId };
}
