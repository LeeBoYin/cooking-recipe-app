// 想做（16 第五節〈想做與下次試試〉）。想做這張表只有本人讀得到；朋友分享出去的想做由動態（feed_page）拿，不含備註。
import { currentUserId } from './account.ts';
import { getIdentityName } from './account.ts';
import { supabase } from './supabase.ts';
import { listDraftCovers, toCookError } from './cooks.ts';
import type { Ancestor } from './links.ts';
import type { Row } from './types.ts';

export type Wish = Row<'wishes'>;
// 朋友的紀錄對得到我哪一則還沒做過的想做（02 C〈紀錄上的「你也想做」〉）
// relation：from_this 是從這筆收進來的，same_dish 是同一道菜或同一個網址
export interface CookMyWish {
  wishId: string;
  // from_this：從這筆收進來的；same_dish：同一個來源；same_name：菜名對到、來源不同或沒有來源（還可以再收這一個做法）
  relation: 'from_this' | 'same_dish' | 'same_name';
  addedAt: string;
}
// 想做卡片上引用的紀錄：做過了的那筆、從朋友收進來的那筆（看不到就是 null）
export interface WishCookRef {
  id: string;
  title: string;
  cooked_on: string;
  thumb_path: string | null;
  // 別人的紀錄才有，顯示「阿美的紅燒肉」
  authorName: string | null;
  // 是自己的紀錄，顯示「你的紅燒肉」
  mine: boolean;
}
// 想做清單用：連同來自哪個網址（祖先）、做過了的紀錄、來源紀錄一起讀
export type WishWithAncestor = Wish & {
  ancestors: Ancestor | null;
  cooked: WishCookRef | null;
  source: WishCookRef | null;
  // 也想做、做過（最近刪除的清單不算，一律是沒有人）
  companions: WishCompanionSummary;
};

export interface AddWishInput {
  // 手機產生的 UUID v7；重送同一個 ID 不會產生兩筆
  id: string;
  title: string;
  note?: string | null;
  ancestorId?: string;
  dishId?: string;
  // 從朋友的哪一筆紀錄收進來
  sourceCookId?: string;
  // 從朋友的哪一則分享的想做按「我也想做」收進來
  sourceWishId?: string;
  // 同時分享到動態，與動態的話（分享時才用）
  shared?: boolean;
  shareText?: string | null;
  // 一起放進這些清單（自己沒刪除的）
  collectionIds?: string[];
}

export async function addWish(input: AddWishInput): Promise<Wish> {
  const { data, error } = await supabase().rpc('add_wish', {
    p_id: input.id,
    p_title: input.title,
    p_note: input.note ?? undefined,
    p_ancestor_id: input.ancestorId,
    p_dish_id: input.dishId,
    p_source_cook_id: input.sourceCookId,
    p_source_wish_id: input.sourceWishId,
    p_shared: input.shared ?? false,
    p_share_text: input.shared ? (input.shareText ?? undefined) : undefined,
    p_collection_ids: input.collectionIds?.length ? input.collectionIds : undefined,
  });
  if (error) throw toCookError(error);
  return data as Wish;
}

// 之後才分享、取消分享、改動態的話。shareText 沒給就沿用原本的，給空字串是清掉
export async function setWishShared(id: string, shared: boolean, shareText?: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('set_wish_shared', {
    p_id: id,
    p_shared: shared,
    p_share_text: shareText,
  });
  if (error) throw toCookError(error);
  return data as Wish;
}

export async function deleteWish(id: string): Promise<void> {
  const { error } = await supabase().rpc('delete_wish', { p_id: id });
  if (error) throw toCookError(error);
}

// 先標成做過了（不寫紀錄）與復原
export async function markWishDone(id: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('mark_wish_done', { p_id: id });
  if (error) throw toCookError(error);
  return data as Wish;
}

export async function unmarkWishDone(id: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('unmark_wish_done', { p_id: id });
  if (error) throw toCookError(error);
  return data as Wish;
}

export async function restoreWish(id: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('restore_wish', { p_id: id });
  if (error) throw toCookError(error);
  return data as Wish;
}

type CookRefJson = Omit<WishCookRef, 'authorName'> & { author_name: string | null };
const toCookRef = (raw: unknown): WishCookRef | null => {
  if (!raw) return null;
  const { author_name, ...rest } = raw as CookRefJson;
  return { ...rest, authorName: author_name };
};

// 想做的清單（新的在前）。deleted = true 是「最近刪除」。
// 沒刪除的清單由資料庫一次給完（my_wish_list），只等一趟來回
export async function listWishes(options: { deleted?: boolean } = {}): Promise<WishWithAncestor[]> {
  if (!options.deleted) {
    const { data, error } = await supabase().rpc('my_wish_list');
    if (!error) {
      return data.map((r) => ({
        ...(r.wish as unknown as Wish),
        ancestors: r.ancestor as unknown as Ancestor | null,
        cooked: toCookRef(r.cooked),
        source: toCookRef(r.source),
        companions: r.companions ? toCompanionSummary(r.companions as Parameters<typeof toCompanionSummary>[0]) : NO_COMPANIONS,
      }));
    }
    // 前端比資料庫早部署好的那幾分鐘還沒有這個函式：照下面的舊讀法
    if (error.code !== 'PGRST202') throw error;
  }
  const userId = await currentUserId();
  let query = supabase().from('wishes').select('*, ancestors(*)').eq('user_id', userId);
  query = options.deleted ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null);
  const { data, error } = await query.order(options.deleted ? 'deleted_at' : 'created_at', { ascending: false });
  if (error) throw error;
  const rows = data as (Wish & { ancestors: Ancestor | null })[];
  const refs = await loadCookRefs(
    rows.flatMap((w) => [w.cooked_cook_id, w.source_cook_id].filter((id): id is string => Boolean(id))),
    userId,
  );
  const social = options.deleted ? new Map<string, WishCompanionSummary>() : await loadWishListSocial(rows.map((w) => w.id));
  return rows.map((w) => ({
    ...w,
    cooked: (w.cooked_cook_id && refs.get(w.cooked_cook_id)) || null,
    source: (w.source_cook_id && refs.get(w.source_cook_id)) || null,
    companions: social.get(w.id) ?? NO_COMPANIONS,
  }));
}

// 想做清單的「也想做」「做過」：一次查一批（資料庫一次最多 200 則）。
// 只是附加的資訊，讀不到（網路、資料庫還沒部署新函式）就當作沒有人，不讓清單跟著失敗
async function loadWishListSocial(ids: string[]): Promise<Map<string, WishCompanionSummary>> {
  const out = new Map<string, WishCompanionSummary>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase().rpc('wish_list_social', { p_ids: ids.slice(i, i + 200) });
    if (error) return out;
    for (const r of data) out.set(r.wish_id, toCompanionSummary(r));
  }
  return out;
}

// 一批紀錄的標題、日期、代表照；看不到的紀錄（RLS）不會回來
export async function loadCookRefs(ids: string[], userId: string): Promise<Map<string, WishCookRef>> {
  const out = new Map<string, WishCookRef>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return out;
  const { data, error } = await supabase().from('cooks').select('id, title, cooked_on, user_id').in('id', unique).is('deleted_at', null);
  if (error) throw error;
  const covers = await listDraftCovers(data.map((c) => c.id));
  const names = new Map<string, string | null>();
  await Promise.all(
    [...new Set(data.map((c) => c.user_id).filter((u): u is string => Boolean(u) && u !== userId))].map(async (u) => {
      names.set(u, await getIdentityName(u).catch(() => null));
    }),
  );
  for (const c of data) {
    out.set(c.id, {
      id: c.id,
      title: c.title,
      cooked_on: c.cooked_on,
      thumb_path: covers[c.id] ?? null,
      authorName: c.user_id && c.user_id !== userId ? (names.get(c.user_id) ?? null) : null,
      mine: c.user_id === userId,
    });
  }
  return out;
}

// 只能改自己想做的 note（RLS 與欄位授權都限制）
export async function updateWishNote(id: string, note: string | null): Promise<Wish> {
  const { data, error } = await supabase().from('wishes').update({ note }).eq('id', id).select('*').single();
  if (error) throw error;
  return data;
}

// 動態上的想做：從朋友的哪一筆紀錄收進來（看不到那筆紀錄、或已刪除時是 null）
export async function loadWishSourceRef(cookId: string): Promise<WishCookRef | null> {
  const userId = await currentUserId();
  return (await loadCookRefs([cookId], userId)).get(cookId) ?? null;
}

// 「也想做」「做過」的名單（02 C〈誰也想做、誰做過〉）：由資料庫照可見範圍與身分規則回傳，不含自己，也不含備註。
// 動態與清單上只有人數與一位的名字（WishCompanionSummary），點了才讀這份名單
export interface WishCompanion {
  kind: 'also' | 'cooked';
  // 看不到身分的人（level 是 anonymous）沒有 userId 與名字
  level: 'self' | 'named' | 'anonymous';
  userId: string | null;
  name: string | null;
  // 做過的人：看得到的那筆紀錄；只標成做過了的沒有
  cookId: string | null;
}

export interface WishCompanionSummary {
  alsoCount: number;
  alsoName: string | null;
  // 最近的兩位名字（卡片上寫「阿美和小華也想做這道」）
  alsoNames: string[];
  // 最多三位看得到身分的人，疊頭像用
  alsoUserIds: string[];
  cookedCount: number;
  cookedName: string | null;
  cookedNames: string[];
  cookedUserIds: string[];
  // 看的人自己也有同一道的想做（還沒做）、或做過了；只有別人的想做才會是 true
  youAlso: boolean;
  youCooked: boolean;
  // 自己已經有同一則（網址相同、或已經從這則按過）沒刪除的想做
  alreadyMine: boolean;
}

export const NO_COMPANIONS: WishCompanionSummary = {
  alsoCount: 0,
  alsoName: null,
  alsoNames: [],
  alsoUserIds: [],
  cookedCount: 0,
  cookedName: null,
  cookedNames: [],
  cookedUserIds: [],
  youAlso: false,
  youCooked: false,
  alreadyMine: false,
};

// 動態與單一動態頁的 wish 欄位帶來的人數與名字；舊的回傳沒有這些欄位時當作沒有人
export function toCompanionSummary(w: {
  also_count?: number;
  also_name?: string | null;
  also_names?: string[];
  also_user_ids?: string[];
  cooked_count?: number;
  cooked_name?: string | null;
  cooked_names?: string[];
  cooked_user_ids?: string[];
  you_also?: boolean;
  you_cooked?: boolean;
  already_mine?: boolean;
}): WishCompanionSummary {
  return {
    alsoCount: w.also_count ?? 0,
    alsoName: w.also_name ?? null,
    // 舊的回傳只有一個名字
    alsoNames: w.also_names ?? (w.also_name ? [w.also_name] : []),
    alsoUserIds: w.also_user_ids ?? [],
    cookedCount: w.cooked_count ?? 0,
    cookedName: w.cooked_name ?? null,
    cookedNames: w.cooked_names ?? (w.cooked_name ? [w.cooked_name] : []),
    cookedUserIds: w.cooked_user_ids ?? [],
    youAlso: w.you_also ?? false,
    youCooked: w.you_cooked ?? false,
    alreadyMine: w.already_mine ?? false,
  };
}

// 朋友的一筆紀錄頁：我有沒有對得到的想做（看不到、自己的紀錄都是 null）
export async function getCookMyWish(cookId: string): Promise<CookMyWish | null> {
  const { data, error } = await supabase().rpc('cook_my_wish', { p_cook_id: cookId });
  if (error) throw toCookError(error);
  return toMyWish(data[0]);
}

export interface RawMyWish {
  wish_id: string;
  relation: string;
  added_at: string;
}

export function toMyWish(r: RawMyWish | null | undefined): CookMyWish | null {
  return r ? { wishId: r.wish_id, relation: r.relation === 'from_this' || r.relation === 'same_name' ? r.relation : 'same_dish', addedAt: r.added_at } : null;
}

export async function loadWishCompanions(wishId: string): Promise<WishCompanion[]> {
  const { data, error } = await supabase().rpc('wish_companions', { p_wish_id: wishId });
  if (error) throw toCookError(error);
  return data.map((r) => ({
    kind: r.kind as WishCompanion['kind'],
    level: r.level as WishCompanion['level'],
    userId: r.user_id ?? null,
    name: r.display_name ?? null,
    cookId: r.cook_id ?? null,
  }));
}
