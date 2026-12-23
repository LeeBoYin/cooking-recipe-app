// 紀錄與版本（16 第五節〈發紀錄與版本〉）。權限由資料庫的 RLS 與函式判斷，這裡只負責呼叫與轉換錯誤。
// App 對這些表只能讀；寫入一律經資料庫函式。updated_at 一律當字串傳（保留微秒），不要轉成 Date。
import type { Json } from '@zhusha/shared-types';
import { currentUserId, getIdentityName } from './account.ts';
import { supabase } from './supabase.ts';
import type { Row } from './types.ts';
import type { CookMoment } from '../features/record/moment.ts';

export type Cook = Row<'cooks'>;
export type Version = Row<'versions'>;
export type CookSource = Row<'cook_sources'>;
export type Ancestor = Row<'ancestors'>;
export type CookDiff = Row<'cook_diffs'>;
export type CookPhoto = Row<'photos'>;

export type Visibility = 'friends' | 'private';
// 整篇照片共用的比例：直 4:5、方 1:1、橫 4:3（05 `Cook.photoRatio`）。沒選過的舊紀錄是 null
export type PhotoRatio = 'tall' | 'square' | 'wide';
export const PHOTO_RATIOS: readonly PhotoRatio[] = ['tall', 'square', 'wide'];

// 草稿照片還沒套用的編輯（05 `Photo.edit`，資料庫用 pg_jsonschema 檢查格式）。發佈時才套用、輸出成新的照片
export type PhotoFilter = 'original' | 'auto' | 'bright' | 'fresh' | 'warm' | 'rich';
export interface PhotoEdit {
  schemaVersion: 1;
  filter: PhotoFilter;
  // 0–100 的整數；選原圖時也留著
  strength: number;
  // 露出的部位；沒有就是置中、不放大。cx、cy 是框的中心（0–1），zoom 1–2（1 是框能放的最大範圍）
  crop?: { cx: number; cy: number; zoom: number };
}
export type Distance = 'same' | 'tweak' | 'major' | 'remix';

// save_cook、update_cook 的 p_fields：只放有改的欄位（沒有的鍵不動；subtitle、body、distance 給 null 是清掉）
export interface CookFields {
  title?: string | null;
  // 這一次的名字：null 或空白是清掉
  subtitle?: string | null;
  body?: string | null;
  cooked_on?: string; // YYYY-MM-DD
  visibility?: Visibility;
  distance?: Distance | null;
  // 只有 save_cook：從哪一筆想做開始的（只能是自己沒刪除的想做；null 是清掉）。發佈時資料庫依它標記那筆想做
  wish_id?: string | null;
  // 只有 save_cook：草稿上回答「不是這道菜」的那道菜（我的菜的分組鍵，最多 64 字；null 或空白是清掉）
  not_same_dish_key?: string | null;
  // 整篇照片的比例；null 是清掉。save_cook 與 update_cook 都能改
  photo_ratio?: PhotoRatio | null;
}

// 接在哪個版本：自己現有的，或新建（id 由手機產生；另開的版本一定要有 label）
export type VersionChoice =
  | { id: string }
  | { id: string; new: true; label?: string | null; branched_from?: string | null };

// 照片的完整清單（順序就是清單的順序，第一張是代表照）。三個尺寸的檔案要先傳到 Storage
export interface PhotoInput {
  id: string;
  width: number;
  height: number;
  caption?: string | null;
  taken_at?: string | null;
}

// save_cook（草稿）的照片可以帶還沒套用的編輯：不帶這個鍵是不動、null 是清掉。
// publish_cook 與 update_cook 的清單一律是已經套用的照片，不能帶 edit
export interface DraftPhotoInput extends PhotoInput {
  edit?: PhotoEdit | null;
}

// 參考了的完整清單：外面的連結（ancestor）、用了某一批（uses，自己的或看得到的朋友的）、
// 接著朋友的某一筆做（continue，只有草稿能改；發佈後由資料庫決定記成 continue 或 adopt）
export type SourceInput =
  | { kind: 'ancestor'; ancestor_id: string }
  | { kind: 'uses'; source_cook_id: string }
  | { kind: 'continue'; source_cook_id: string };

export interface SaveCookInput {
  id: string;
  // 修改時帶讀取時的 updated_at；新增不帶
  expectedUpdatedAt?: string | null;
  fields?: CookFields;
  version?: VersionChoice | null;
  photos?: DraftPhotoInput[] | null;
  sources?: SourceInput[] | null;
  // 請朋友來看的完整清單（好友 ID）；不帶就不動
  lookInvites?: string[] | null;
}

export type CookErrorCode =
  | 'forbidden' // 沒登入或帳號停用
  | 'cook_not_found'
  | 'cook_conflict' // 在別的地方改過了
  | 'cook_not_draft'
  | 'cook_not_editable'
  | 'cook_not_restorable'
  | 'cook_incomplete' // 發佈缺東西，見 missing
  | 'version_not_found'
  | 'version_label_required'
  | 'branch_source_invalid'
  | 'cook_not_in_version'
  | 'photo_limit_reached'
  | 'photo_edits_pending' // 照片還有沒套用的編輯，或比例不符（見 publish_cook、update_cook）
  | 'photo_file_missing' // 檔案還沒傳完
  | 'photo_id_taken'
  | 'ancestor_not_found'
  | 'source_kind_not_supported'
  | 'source_invalid' // 「用了」的來源不合規則，見 detail.source
  | 'text_too_long' // 見 field、limit、over
  | 'wish_not_found'
  | 'wish_id_taken'
  | 'wish_title_required'
  | 'wish_not_restorable'
  | 'dish_not_found'
  | 'source_not_available'
  | 'collection_not_found'
  | 'collection_name_taken' // 已經有同名的清單
  | 'collection_not_restorable'
  | 'invalid_argument'
  | 'unknown';

export class CookError extends Error {
  constructor(
    readonly code: CookErrorCode,
    readonly detail: {
      missing?: ('title' | 'version' | 'photos')[];
      field?: string;
      limit?: number;
      over?: number;
    } = {},
  ) {
    super(code);
    this.name = 'CookError';
  }
}

const KNOWN: ReadonlySet<string> = new Set<CookErrorCode>([
  'forbidden',
  'cook_not_found',
  'cook_conflict',
  'cook_not_draft',
  'cook_not_editable',
  'cook_not_restorable',
  'cook_incomplete',
  'version_not_found',
  'version_label_required',
  'branch_source_invalid',
  'cook_not_in_version',
  'photo_limit_reached',
  'photo_edits_pending',
  'photo_id_taken',
  'ancestor_not_found',
  'source_kind_not_supported',
  'source_invalid',
  'wish_not_found',
  'wish_id_taken',
  'wish_title_required',
  'wish_not_restorable',
  'dish_not_found',
  'source_not_available',
  'collection_not_found',
  'collection_name_taken',
  'collection_not_restorable',
]);

// PostgREST 的錯誤 { code, message, details } 轉成畫面用的代碼；沒見過的都算 unknown
export function toCookError(error: { code?: string; message?: string; details?: string | null }): CookError {
  const message = error.message ?? '';
  const name = message.split(':')[0]?.trim() ?? '';
  if (name === 'text_too_long') {
    const match = /limit (\d+), over (\d+)/.exec(error.details ?? '');
    return new CookError('text_too_long', {
      field: message.split(':')[1]?.trim(),
      limit: match ? Number(match[1]) : undefined,
      over: match ? Number(match[2]) : undefined,
    });
  }
  if (name === 'cook_incomplete') {
    const missing = (error.details ?? '')
      .split(',')
      .filter((x): x is 'title' | 'version' | 'photos' => x === 'title' || x === 'version' || x === 'photos');
    return new CookError('cook_incomplete', { missing });
  }
  // 「用了」不合規則：field 是原因（not_found、too_late、self、duplicate、too_many）
  if (name === 'source_invalid') return new CookError('source_invalid', { field: (error.details ?? '').trim() });
  if (name === 'invalid_argument') return new CookError('invalid_argument', { field: message.split(':')[1]?.trim() });
  if (name.startsWith('photo_file_missing')) return new CookError('photo_file_missing');
  if (KNOWN.has(name)) return new CookError(name as CookErrorCode);
  if (error.code === '42501') return new CookError('forbidden');
  return new CookError('unknown');
}

// 函式的回傳是整列的資料；錯誤轉成 CookError 丟出去
async function unwrap<T>(
  call: PromiseLike<{ data: T | null; error: { code?: string; message?: string; details?: string | null } | null }>,
): Promise<T> {
  const { data, error } = await call;
  if (error) throw toCookError(error);
  return data as T;
}

const toJson = (value: unknown): Json => value as Json;

// 新增或更新草稿。回傳的 updated_at 要留著，下一次修改帶回去
export function saveCook(input: SaveCookInput): Promise<Cook> {
  return unwrap(
    supabase().rpc('save_cook', {
      p_id: input.id,
      p_expected_updated_at: input.expectedUpdatedAt ?? undefined,
      p_fields: toJson(input.fields ?? {}),
      p_version: input.version ? toJson(input.version) : undefined,
      p_photos: input.photos ? toJson(input.photos) : undefined,
      p_sources: input.sources ? toJson(input.sources) : undefined,
      p_look_invites: input.lookInvites ?? undefined,
    }),
  );
}

// 草稿上勾了要請誰來看（只有作者讀得到整份）
export async function getCookLookInvites(cookId: string): Promise<string[]> {
  const { data, error } = await supabase().from('cook_look_invites').select('invitee_id').eq('cook_id', cookId);
  if (error) throw error;
  return data.map((r) => r.invitee_id);
}

// 跟這道菜有關的朋友（source 推薦你這道的朋友、also 也想做這道）：依這篇草稿的一道菜與網址、掛的想做判斷（02 K）
export interface LookSuggestion {
  friendId: string;
  reason: 'source' | 'also';
}

export async function getLookSuggestions(cookId: string, wishId: string | null): Promise<LookSuggestion[]> {
  const { data, error } = await supabase().rpc('look_invite_suggestions', { p_cook_id: cookId, ...(wishId ? { p_wish_id: wishId } : {}) });
  if (error) throw error;
  return data.map((r) => ({ friendId: r.friend_id, reason: r.reason as LookSuggestion['reason'] }));
}

// 發佈。從想做開始的草稿由資料庫依草稿的 wish_id 標記那筆想做
// moment 是這次發佈的做菜時刻（02 A），判斷全在資料庫；沒有、或重送已經發佈的是 null
// photos 是編輯過的照片已經輸出成新的照片時，帶完整的清單（不能帶 edit），和發佈在同一個交易裡換好；不帶就不動。
// 換好後還有照片沒套用編輯、或比例不符，丟 photo_edits_pending，不發佈
export function publishCook(
  id: string,
  options: { expectedUpdatedAt?: string; photos?: PhotoInput[] } = {},
): Promise<Cook & { moment?: CookMoment | null }> {
  // 回傳的是 jsonb（紀錄的欄位加上 moment），產生的型別只知道是 Json
  return unwrap(
    supabase().rpc('publish_cook', {
      p_id: id,
      p_expected_updated_at: options.expectedUpdatedAt,
      p_photos: options.photos ? toJson(options.photos) : undefined,
    }),
  ) as Promise<unknown> as Promise<Cook & { moment?: CookMoment | null }>;
}

// 發佈後補寫（菜名、做法和心得、日期、誰看得到、改多少、參考連結、照片）。
// photos 是完整的照片清單（1–10 張，順序就是清單的順序；不帶就不動照片），和文字一起存好、一起成功或一起不做
// 帶了照片或改了 fields.photo_ratio 時，照片要符合比例，否則丟 photo_edits_pending
export function updateCook(
  id: string,
  expectedUpdatedAt: string,
  fields: CookFields,
  sources?: SourceInput[],
  photos?: PhotoInput[],
): Promise<Cook> {
  return unwrap(
    supabase().rpc('update_cook', {
      p_id: id,
      p_expected_updated_at: expectedUpdatedAt,
      p_fields: toJson(fields),
      p_sources: sources ? toJson(sources) : undefined,
      p_photos: photos ? toJson(photos) : undefined,
    }),
  );
}

// cookId 是 null 就是拿掉星
export function starCook(versionId: string, cookId: string | null): Promise<Version> {
  return unwrap(supabase().rpc('star_cook', { p_version: versionId, p_cook: cookId ?? undefined }));
}

export function setVersionLabel(versionId: string, label: string | null): Promise<Version> {
  return unwrap(supabase().rpc('set_version_label', { p_version: versionId, p_label: (label ?? '') }));
}

// 已發佈的進「最近刪除」；草稿直接真正刪除
export async function deleteCook(id: string): Promise<void> {
  const { error } = await supabase().rpc('delete_cook', { p_id: id });
  if (error) throw toCookError(error);
}

// 丟棄草稿：只刪還是草稿的。別台裝置已經發佈回 cook_not_draft、改過回 cook_conflict
export async function discardDraft(id: string, expectedUpdatedAt?: string | null): Promise<void> {
  const { error } = await supabase().rpc('discard_draft', { p_id: id, p_expected_updated_at: expectedUpdatedAt ?? undefined });
  if (error) throw toCookError(error);
}

export function restoreCook(id: string): Promise<Cook> {
  return unwrap(supabase().rpc('restore_cook', { p_id: id }));
}

export type MyDish = {
  group_key: string;
  dish_id: string | null;
  dish_name: string | null;
  cover_cook_id: string;
  cover_photo_id: string | null;
  cover_thumb_path: string | null;
  last_cook_id: string;
  last_cooked_on: string;
  last_title: string;
  first_cooked_on: string;
  cook_count: number;
  versions: MyDishVersion[];
};

export interface MyDishVersion {
  version_id: string;
  label: string | null;
  name: string;
  starred: boolean;
  cook_count: number;
  branched: boolean;
}

// 我的菜（依最近一次由新到舊）
export async function listMyDishes(): Promise<MyDish[]> {
  const data = await unwrap(supabase().rpc('my_dishes'));
  return data as unknown as MyDish[];
}

export interface VersionHistoryEntry {
  cook_id: string;
  title: string;
  subtitle: string | null;
  body: string | null;
  cooked_on: string;
  distance: Distance | null;
  visibility: Visibility;
  published_at: string;
  edited_at: string | null;
  is_starred: boolean;
  photo_count: number;
  cover_photo_id: string | null;
  cover_thumb_path: string | null;
  cover_feed_path: string | null;
  sources: { kind: 'ancestor'; ancestor: Omit<Ancestor, 'key' | 'fetched_at' | 'created_at' | 'updated_at'> }[];
  // 還沒整理出來是 null
  diff: { labels: string[]; ai_distance: Distance | null; stale: boolean } | null;
}

// 成長紀錄：一個版本已發佈的紀錄，由新到舊
export async function getVersionHistory(versionId: string): Promise<VersionHistoryEntry[]> {
  const data = await unwrap(supabase().rpc('version_history', { p_version: versionId }));
  return data as unknown as VersionHistoryEntry[];
}

// ── 直接讀表（RLS 判斷看不看得到）──

// 一個版本是誰的（成長紀錄要分自己的和朋友的）；看不到就是 null
export async function getVersionOwner(versionId: string): Promise<string | null> {
  const { data, error } = await supabase().from('versions').select('user_id').eq('id', versionId).maybeSingle();
  if (error) throw error;
  return data?.user_id ?? null;
}

export async function getCook(id: string): Promise<Cook | null> {
  const { data, error } = await supabase().from('cooks').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

export async function listDrafts(): Promise<Cook[]> {
  const { data, error } = await supabase()
    .from('cooks')
    .select('*')
    .eq('status', 'draft')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return data;
}

// 草稿的期限（系統設定）：幾天沒修改會自動刪除、這個時間之前不刪
export type DraftExpiry = { retentionDays: number; notBefore: string };

export async function getDraftExpiry(): Promise<DraftExpiry> {
  const { data, error } = await supabase().rpc('draft_expiry').single();
  if (error) throw error;
  return { retentionDays: data.draft_retention_days, notBefore: data.draft_expiry_not_before };
}

// 最近刪除（已發佈、還沒變墓碑）
export async function listDeletedCooks(): Promise<Cook[]> {
  const { data, error } = await supabase()
    .from('cooks')
    .select('*')
    .not('deleted_at', 'is', null)
    .is('purged_at', null)
    .order('deleted_at', { ascending: false });
  if (error) throw error;
  return data;
}

// 可見範圍放寬後，朋友的版本也讀得到，所以要明確限定自己的
export async function listMyVersions(): Promise<Version[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase().from('versions').select('*').eq('user_id', userId).order('created_at');
  if (error) throw error;
  return data;
}

export async function getCookPhotos(cookId: string): Promise<CookPhoto[]> {
  const { data, error } = await supabase()
    .from('photos')
    .select('*')
    .eq('owner_type', 'cook')
    .eq('owner_id', cookId)
    .order('sort_order');
  if (error) throw error;
  return data;
}

// 一筆紀錄的「用了」（direction = 'uses'）與反向的「用在」（'used_in'，只列看得到的）。
// is_deleted：來源已刪除或變墓碑，菜名與日期是 null
export interface CookUse {
  direction: 'uses' | 'used_in';
  source_id: string;
  cook_id: string | null;
  title: string | null;
  subtitle: string | null;
  cooked_on: string | null;
  thumb_path: string | null;
  is_deleted: boolean;
  // 來源（用在）的作者；來源已刪除時是 null
  author_id: string | null;
}

export async function getCookUses(cookId: string): Promise<CookUse[]> {
  const data = await unwrap(supabase().rpc('cook_uses', { p_cook_id: cookId }));
  return data as unknown as CookUse[];
}

export type CookSourceWithAncestor = CookSource & { ancestors: Ancestor | null };

export async function getCookSources(cookId: string): Promise<CookSourceWithAncestor[]> {
  const { data, error } = await supabase()
    .from('cook_sources')
    .select('*, ancestors(*)')
    .eq('cook_id', cookId)
    .order('created_at');
  if (error) throw error;
  return data as CookSourceWithAncestor[];
}

export async function getCookDiff(cookId: string): Promise<CookDiff | null> {
  const { data, error } = await supabase().from('cook_diffs').select('*').eq('cook_id', cookId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function getVersion(id: string): Promise<Version | null> {
  const { data, error } = await supabase().from('versions').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

// 草稿列表的縮圖：每份草稿的第一張照片（草稿的照片只有自己讀得到）
export async function listDraftCovers(cookIds: string[]): Promise<Record<string, string>> {
  if (cookIds.length === 0) return {};
  const { data, error } = await supabase()
    .from('photos')
    .select('owner_id, thumb_path, sort_order')
    .eq('owner_type', 'cook')
    .in('owner_id', cookIds)
    .order('sort_order');
  if (error) throw error;
  const out: Record<string, string> = {};
  for (const row of data) if (!(row.owner_id in out)) out[row.owner_id] = row.thumb_path;
  return out;
}

// 草稿列表的縮圖要畫出編輯後的樣子：第一張照片的尺寸與編輯（草稿的照片只有自己讀得到）
export interface DraftCoverFrame {
  id: string;
  width: number;
  height: number;
  edit: Json | null;
}
export async function listDraftCoverFrames(cookIds: string[]): Promise<Record<string, DraftCoverFrame>> {
  if (cookIds.length === 0) return {};
  const { data, error } = await supabase()
    .from('photos')
    .select('id, owner_id, width, height, edit, sort_order')
    .eq('owner_type', 'cook')
    .in('owner_id', cookIds)
    .order('sort_order');
  if (error) throw error;
  const out: Record<string, DraftCoverFrame> = {};
  for (const row of data) if (!(row.owner_id in out)) out[row.owner_id] = { id: row.id, width: row.width, height: row.height, edit: row.edit };
  return out;
}

// ── 自己已發佈的紀錄（動態與「每一次」照片牆）──

export const PUBLISHED_PAGE_SIZE = 20;

// 往下載入更多的游標：上一頁最後一筆的做的日期、published_at 與 id（同一天的照發佈時間，再靠 id 分先後）
export interface PublishedCursor extends FriendCooksCursor {
  cooked_on: string;
}

// 朋友的紀錄照發佈時間排
export interface FriendCooksCursor {
  published_at: string;
  id: string;
}

export interface PublishedCook {
  cook: Cook;
  // 代表照（第一張）；沒有照片是 null
  thumb_path: string | null;
  feed_path: string | null;
  // 全部照片（照順序），動態卡片橫滑用；照片牆只用 thumb_path，不載這些
  photos: { thumb_path: string; feed_path: string; width: number; height: number }[];
}

export interface PublishedCooksPage {
  items: PublishedCook[];
  // 沒有下一頁是 null
  next: PublishedCursor | null;
}

// 一個人已發佈的紀錄，做的日期新的在前（照片牆要依月份分段）。不含草稿與已刪除的。
export async function listPublishedCooks(userId: string, cursor?: PublishedCursor | null): Promise<PublishedCooksPage> {
  let query = supabase()
    .from('cooks')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'published')
    .is('deleted_at', null)
    .not('published_at', 'is', null)
    .order('cooked_on', { ascending: false })
    .order('published_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(PUBLISHED_PAGE_SIZE + 1);
  if (cursor) {
    query = query.or(
      [
        `cooked_on.lt.${cursor.cooked_on}`,
        `and(cooked_on.eq.${cursor.cooked_on},published_at.lt.${cursor.published_at})`,
        `and(cooked_on.eq.${cursor.cooked_on},published_at.eq.${cursor.published_at},id.lt.${cursor.id})`,
      ].join(','),
    );
  }
  const { data, error } = await query;
  if (error) throw error;

  const rows = data.slice(0, PUBLISHED_PAGE_SIZE);
  const last = rows[rows.length - 1];
  const next: PublishedCursor | null =
    data.length > PUBLISHED_PAGE_SIZE && last?.published_at
      ? { cooked_on: last.cooked_on, published_at: last.published_at, id: last.id }
      : null;

  const byCook = new Map<string, PublishedCook['photos']>();
  if (rows.length > 0) {
    const { data: photos, error: photoError } = await supabase()
      .from('photos')
      .select('owner_id, thumb_path, feed_path, width, height, sort_order')
      .eq('owner_type', 'cook')
      .in('owner_id', rows.map((r) => r.id))
      .order('sort_order');
    if (photoError) throw photoError;
    for (const p of photos) {
      const list = byCook.get(p.owner_id) ?? [];
      list.push({ thumb_path: p.thumb_path, feed_path: p.feed_path, width: p.width, height: p.height });
      byCook.set(p.owner_id, list);
    }
  }

  return {
    items: rows.map((cook) => {
      const photos = byCook.get(cook.id) ?? [];
      return { cook, thumb_path: photos[0]?.thumb_path ?? null, feed_path: photos[0]?.feed_path ?? null, photos };
    }),
    next,
  };
}

// ── 看得到的朋友的紀錄（寫紀錄時「＋ 接著朋友做的…」挑的）──

export interface FriendCook {
  id: string;
  user_id: string;
  title: string;
  subtitle: string | null;
  cooked_on: string;
  thumb_path: string | null;
  // 朋友的暱稱；看不到是 null
  author_name: string | null;
}

export interface FriendCooksPage {
  items: FriendCook[];
  next: FriendCooksCursor | null;
}

// 別人的已發佈紀錄，新的在前。誰看得到全由資料庫（RLS）判斷，所以回來的就是看得到的
export async function listFriendCooks(userId: string, cursor?: FriendCooksCursor | null): Promise<FriendCooksPage> {
  let query = supabase()
    .from('cooks')
    .select('*')
    .neq('user_id', userId)
    .eq('status', 'published')
    .is('deleted_at', null)
    .not('published_at', 'is', null)
    .order('published_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(PUBLISHED_PAGE_SIZE + 1);
  if (cursor) {
    query = query.or(
      `published_at.lt.${cursor.published_at},and(published_at.eq.${cursor.published_at},id.lt.${cursor.id})`,
    );
  }
  const { data, error } = await query;
  if (error) throw error;

  const rows = data.slice(0, PUBLISHED_PAGE_SIZE);
  const last = rows[rows.length - 1];
  const next: FriendCooksCursor | null =
    data.length > PUBLISHED_PAGE_SIZE && last?.published_at ? { published_at: last.published_at, id: last.id } : null;

  const covers = await listDraftCovers(rows.map((r) => r.id));
  const names = new Map<string, string | null>();
  await Promise.all(
    [...new Set(rows.flatMap((r) => (r.user_id ? [r.user_id] : [])))].map(async (u) => {
      names.set(u, await getIdentityName(u).catch(() => null));
    }),
  );
  return {
    items: rows.flatMap((r) =>
      r.user_id
        ? [{
            id: r.id,
            user_id: r.user_id,
            title: r.title,
            subtitle: r.subtitle,
            cooked_on: r.cooked_on,
            thumb_path: covers[r.id] ?? null,
            author_name: names.get(r.user_id) ?? null,
          }]
        : [],
    ),
    next,
  };
}
