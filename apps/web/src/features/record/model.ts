// 發一筆紀錄的純邏輯（排序、張數、接在哪個版本）；畫面與資料請求不放這裡，方便測試。
import { normalizeTerm } from '@zhusha/core';
import type { MyDish, VersionChoice } from '../../data/cooks.ts';
import type { Ancestor } from '../../data/links.ts';
import type { CookMyWish } from '../../data/wishes.ts';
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

// 使用者對「接在哪個版本」的選擇：auto 是沒有特別選。
// 選了哪道菜用版本的 ID 記著（existing 的 id、branch 的 from），重新打開草稿時也從草稿的 version_id 找回；
// atTitle 是選的當下的菜名（正規化後），菜名沒再改過就一直接著；confirmed 是在卡片上按了「是」才接上的
export type VersionPick =
  | { kind: 'auto' }
  | { kind: 'existing'; id: string; atTitle: string; confirmed?: boolean }
  | { kind: 'branch'; id: string; label: string; from: string; atTitle: string; confirmed?: boolean };

// 版本面板挑的結果（還沒記菜名與是不是按「是」接上的）
export type VersionSheetPick =
  | { kind: 'existing'; id: string }
  | { kind: 'branch'; id: string; label: string; from: string };

export function dishOfVersion(dishes: readonly MyDish[], versionId: string): MyDish | null {
  return dishes.find((d) => d.versions.some((v) => v.version_id === versionId)) ?? null;
}

const pickVersionId = (pick: VersionPick): string | null =>
  pick.kind === 'existing' ? pick.id : pick.kind === 'branch' ? pick.from : null;

// 自己選了一道菜：接在那道菜預設（最前面）的版本；清掉「不是」由呼叫的人處理
export function pickDish(dish: MyDish, title: string, confirmed = false): VersionPick {
  return { kind: 'existing', id: dish.versions[0]?.version_id ?? '', atTitle: normalizeTerm(title), confirmed: confirmed || undefined };
}

export function withSheetPick(pick: VersionSheetPick, title: string, confirmed: boolean): VersionPick {
  return { ...pick, atTitle: normalizeTerm(title), confirmed: confirmed || undefined };
}

// ── 是不是以前做過的那道菜（02 A〈是不是以前做過的那道菜〉）──

// new：新的菜（不顯示卡片）；joined：接在那道菜後面（how：自己選的、按了「是」、菜名一樣）；ask：問一句
export type DishLink =
  | { kind: 'new' }
  | { kind: 'joined'; dish: MyDish; how: 'picked' | 'confirmed' | 'same' }
  | { kind: 'ask'; dish: MyDish };

function sameName(dish: MyDish, term: string): boolean {
  return (dish.dish_name !== null && normalizeTerm(dish.dish_name) === term) || normalizeTerm(dish.last_title) === term;
}

// 菜名很接近：菜名裡有字典的名稱或別名（dictName 是 dish_name_in_text 回的字典菜名）而且那道菜自己做過；
// 或那道菜 AI 還沒認出來（沒有字典菜名）時，兩個菜名互相包含，而且短的至少 2 個字。好幾道只取最近做的（dishes 由新到舊）
export function findCloseDish(dishes: readonly MyDish[], title: string, dictName: string | null): MyDish | null {
  const term = normalizeTerm(title);
  if (term === '') return null;
  const dict = dictName ? normalizeTerm(dictName) : null;
  return (
    dishes.find((d) => {
      if (d.dish_name !== null) return dict !== null && normalizeTerm(d.dish_name) === dict;
      const other = normalizeTerm(d.last_title);
      const [short, long] = term.length <= other.length ? [term, other] : [other, term];
      return Array.from(short).length >= 2 && long.includes(short);
    }) ?? null
  );
}

// 依序看，對到就停：自己選的 > 菜名一樣 > 很接近要問 > 新的菜。
// - 清空菜名時保留上一次的結果（prev）
// - 自己選的：菜名沒改，或改了仍然一樣或很接近就繼續接，對不上了才取消
// - 回答過「不是」的那道菜不再問，但菜名一樣仍自動接上
export function resolveDishLink(i: {
  dishes: readonly MyDish[];
  title: string;
  dictName: string | null;
  pick: VersionPick;
  notSameKey: string | null;
  prev: DishLink | null;
}): DishLink {
  const term = normalizeTerm(i.title);
  if (term === '') return i.prev ?? { kind: 'new' };

  const versionId = pickVersionId(i.pick);
  const picked = versionId ? dishOfVersion(i.dishes, versionId) : null;
  if (picked && i.pick.kind !== 'auto') {
    const stays = term === i.pick.atTitle || sameName(picked, term) || findCloseDish([picked], i.title, i.dictName) !== null;
    if (stays) return { kind: 'joined', dish: picked, how: i.pick.confirmed ? 'confirmed' : 'picked' };
  }

  const same = findDishGroup(i.dishes, i.title);
  if (same) return { kind: 'joined', dish: same, how: 'same' };

  const close = findCloseDish(i.dishes, i.title, i.dictName);
  if (close && close.group_key !== i.notSameKey) return { kind: 'ask', dish: close };
  return { kind: 'new' };
}

// 實際會用到的選擇：只有接上了、而且選的版本在那道菜裡才算
export function effectivePick(link: DishLink, pick: VersionPick): VersionPick {
  if (link.kind !== 'joined' || pick.kind === 'auto') return { kind: 'auto' };
  const id = pickVersionId(pick);
  return id && link.dish.versions.some((v) => v.version_id === id) ? pick : { kind: 'auto' };
}

export function resolveVersion(link: DishLink, pick: VersionPick, newVersionId: string): VersionChoice {
  if (link.kind !== 'joined') return { id: newVersionId, new: true };
  const p = effectivePick(link, pick);
  if (p.kind === 'existing') return { id: p.id };
  if (p.kind === 'branch') return { id: p.id, new: true, label: p.label, branched_from: p.from };
  const first = link.dish.versions[0];
  return first ? { id: first.version_id } : { id: newVersionId, new: true };
}

// 卡片與清單上的「上次 11/20」（往年寫年份）；不顯示次數
export function lastDoneParts(ymd: string, now: Date = new Date()): { year: number | null; month: number; day: number } {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return { year: y === now.getFullYear() ? null : y, month: m, day: d };
}

// 照片還在處理、沒傳完也能按，按了會等它們好（02 A〈發佈的等待〉）
export function canPublish(args: { title: string; photoCount: number }): boolean {
  return args.title.trim() !== '' && args.photoCount >= 1 && args.photoCount <= MAX_PHOTOS;
}

// 內文長度分級（產品事件只記分級，不記內容；分界 50 字）
export function bodyLengthClass(body: string): 'none' | 'short' | 'long' {
  const n = Array.from(body.trim()).length;
  return n === 0 ? 'none' : n < 50 ? 'short' : 'long';
}

// ── 發紀錄的兩步：從哪一步怎麼離開（17 第五節〈發紀錄的兩步〉）──

export const recordStepPath = (id: string) => `/record/${id}`;
export const recordWritePath = (id: string) => `/record/${id}/write`;

// 兩步的順序由先看到哪一頁決定，記在瀏覽紀錄每一筆的 state（重新整理也還在）：
// - photos：寫新紀錄、還沒寫菜名的草稿。選照片在下面，寫內容疊在上面
// - write：打開已經有照片和菜名的草稿。寫內容在下面，點照片才把整理照片疊上去
export type RecordStep = 'photos' | 'write';

const ORDER_KEY = 'recordOrder';

export function recordOrder(state: unknown): RecordStep | null {
  const value = typeof state === 'object' && state !== null ? (state as Record<string, unknown>)[ORDER_KEY] : null;
  return value === 'photos' || value === 'write' ? value : null;
}

export const withRecordOrder = (state: unknown, order: RecordStep): object => ({ ...(state as object | null), [ORDER_KEY]: order });

// 草稿讀回來時從哪一頁開始。這一筆已經記過順序（重新整理）就不動，回傳 null
export function openingStep(i: { state: unknown; isWrite: boolean; hasPhotos: boolean; title: string }): RecordStep | null {
  if (recordOrder(i.state)) return null;
  return i.isWrite || (i.hasPhotos && i.title !== '') ? 'write' : 'photos';
}

// 這一頁疊在第幾層：先看到的那一頁是 1，疊在上面的是 2
export const stepDepth = (order: RecordStep, current: RecordStep): 1 | 2 => (order === current ? 1 : 2);

// 從選照片離開：
// - 之前就存在的草稿：直接離開（每次改動都已自動存好）
// - 這次才開的新草稿，有照片或文字：問要不要存
// - 這次才開、什麼都沒有：直接離開，不留草稿
export type LeaveAction = 'ask' | 'leave' | 'leave_saved';

export function leaveFirstStep(i: { isNewDraft: boolean; hasContent: boolean }): LeaveAction {
  if (!i.isNewDraft) return 'leave_saved';
  return i.hasContent ? 'ask' : 'leave';
}

// 第一步「選項 → 放棄這篇」要不要先確認：這次才開、還沒有照片就直接離開；有照片或之前就存在的草稿先確認
export function discardNeedsConfirm(i: { isNewDraft: boolean; hasPhotos: boolean }): boolean {
  return !i.isNewDraft || i.hasPhotos;
}

// 離開發紀錄要在瀏覽紀錄裡退幾頁（idx 是現在這一頁在這個分頁裡的第幾筆，從 0 開始）。
// depth 是這次疊了幾頁（stepDepth）。下面沒有墊頁（例如直接打開網址）就回傳 null，由呼叫的人換到動態。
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
// 已經有的不重複加；已經做過了的（再做一次）不再帶接著做；原本就挑了朋友的就不換掉。
// 菜名還沒填（只有空白也算）時帶入想做的菜名；填了的不動
export function wishPickEffect(
  wish: { title: string; ancestors: Ancestor | null; source_cook_id: string | null; cooked: unknown },
  current: { title: string; sources: readonly Ancestor[]; continueId: string | null },
): { title: string | null; ancestor: Ancestor | null; continueId: string | null } {
  const ancestor = wish.ancestors && !current.sources.some((s) => s.id === wish.ancestors?.id) ? wish.ancestors : null;
  const continueId = current.continueId === null && !wishIsDone(wish) ? wish.source_cook_id : null;
  const title = current.title.trim() === '' ? wish.title : null;
  return { title, ancestor, continueId };
}

// 挑了朋友的紀錄（cookId）之後，要不要自動帶入想做：只帶從那一筆收進來、還沒做過的（myWish 由資料庫判斷）。
// 查的這段時間已經挑了別則想做、或朋友已經拿掉換掉，就不帶
export function autoWishId(
  cookId: string,
  myWish: Pick<CookMyWish, 'wishId' | 'relation'> | null,
  current: { wishId: string | null; continueId: string | null },
): string | null {
  if (myWish?.relation !== 'from_this' || current.wishId !== null || current.continueId !== cookId) return null;
  return myWish.wishId;
}
