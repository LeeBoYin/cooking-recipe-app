// 好友與封鎖（02 I、16 第五節〈社群〉）。權限由資料庫的函式與 RLS 判斷，這裡只負責呼叫與轉換。
import type { SharedKind } from './person.ts';
import { supabase } from './supabase.ts';

export interface Friend {
  friendId: string;
  displayName: string;
  // 不看動態：只有自己看得到這個設定
  muted: boolean;
  // 不收他的「請你來看」：同樣只有自己看得到
  lookMuted: boolean;
  // 好友最近一筆我看得到的紀錄的菜名；沒有就是 null。不給日期與次數（不顯示下廚頻率）
  latestCookTitle: string | null;
  // 好友的大頭貼縮圖路徑（跟著清單一起來）；沒有大頭貼是 null
  avatarPath: string | null;
}

// 朋友卡片的一行，是他最近的一件事。前四種是這一筆和我有關（比對規則和朋友的頁面「我們之間」相同），後兩種是和我無關
export type FriendCardKind = SharedKind | 'cooked' | 'wants';

// 一邊的那一筆：紀錄或想做擇一
export interface FriendCardItem {
  cookId: string | null;
  wishId: string | null;
  // 照片的路徑（要簽名）；沒有照片時 thumbUrl 是祖先的縮圖網址
  thumbPath: string | null;
  thumbUrl: string | null;
}

export interface FriendCardLine {
  kind: FriendCardKind;
  dishName: string;
  theirs: FriendCardItem;
  // 和我無關時沒有我這一邊
  mine: FriendCardItem | null;
  // 他那一筆的時間
  at: string;
}

export interface FriendCard {
  friendId: string;
  displayName: string;
  bio: string | null;
  avatarPath: string | null;
  muted: boolean;
  lookMuted: boolean;
  // 加入煮啥的時間；資料庫還沒更新時沒有這一欄
  joinedAt: string | null;
  // 0～2 行，照順序放；不看動態的朋友沒有摘要
  lines: FriendCardLine[];
}

export interface RawFriendCardLine {
  kind: FriendCardKind;
  dish_name: string;
  their_cook_id: string | null;
  their_wish_id: string | null;
  their_thumb_path: string | null;
  their_thumb_url: string | null;
  my_cook_id: string | null;
  my_wish_id: string | null;
  my_thumb_path: string | null;
  my_thumb_url: string | null;
  at: string;
}

export function toFriendCardLine(r: RawFriendCardLine): FriendCardLine {
  return {
    kind: r.kind,
    dishName: r.dish_name,
    theirs: { cookId: r.their_cook_id, wishId: r.their_wish_id, thumbPath: r.their_thumb_path, thumbUrl: r.their_thumb_url },
    mine:
      r.my_cook_id || r.my_wish_id
        ? { cookId: r.my_cook_id, wishId: r.my_wish_id, thumbPath: r.my_thumb_path, thumbUrl: r.my_thumb_url }
        : null,
    at: r.at,
  };
}

// 共同好友：畫面上是小頭像與暱稱
export interface MutualFriend {
  userId: string;
  name: string;
}

// 資料庫給的兩個陣列順序相同
const toMutuals = (ids: string[], names: string[]): MutualFriend[] => ids.map((userId, i) => ({ userId, name: names[i] ?? '' }));

export interface FriendRequest {
  friendshipId: string;
  userId: string;
  displayName: string;
  createdAt: string;
  // 最多兩位共同好友，和我有最多共同好友的在前；沒有共同好友是空的
  mutuals: MutualFriend[];
  // 共同好友不只兩位：畫面寫「等人」，不給人數
  moreMutuals: boolean;
}

export interface BlockedUser {
  userId: string;
  displayName: string;
  createdAt: string;
}

export async function listFriends(): Promise<Friend[]> {
  const { data, error } = await supabase().rpc('my_friends');
  if (error) throw error;
  return data.map((r) => ({
    friendId: r.friend_id,
    displayName: r.display_name,
    muted: r.muted,
    lookMuted: r.look_muted,
    latestCookTitle: r.latest_cook_title,
    avatarPath: r.avatar_path ?? null,
  }));
}

// 「我和朋友」頁的朋友卡片，已經排好順序
export async function listFriendCards(): Promise<FriendCard[]> {
  const { data, error } = await supabase().rpc('my_friend_cards');
  if (error) throw error;
  return data.map((r) => ({
    friendId: r.friend_id,
    displayName: r.display_name,
    bio: r.bio ?? null,
    avatarPath: r.avatar_path ?? null,
    muted: r.muted,
    lookMuted: r.look_muted,
    joinedAt: r.joined_at ?? null,
    lines: (r.lines as unknown as RawFriendCardLine[]).map(toFriendCardLine),
  }));
}

// 收到的、還沒確認的好友邀請
export async function listFriendRequests(): Promise<FriendRequest[]> {
  const { data, error } = await supabase().rpc('my_friend_requests');
  if (error) throw error;
  return data.map((r) => ({
    friendshipId: r.friendship_id,
    userId: r.user_id,
    displayName: r.display_name,
    createdAt: r.created_at,
    // 前端比資料庫先部署的那幾分鐘還沒有這幾欄
    mutuals: toMutuals(r.mutual_ids ?? [], r.mutual_names ?? []),
    moreMutuals: r.more_mutuals ?? false,
  }));
}

export async function listBlocks(): Promise<BlockedUser[]> {
  const { data, error } = await supabase().rpc('my_blocks');
  if (error) throw error;
  return data.map((r) => ({ userId: r.blocked_user_id, displayName: r.display_name, createdAt: r.created_at }));
}

export async function setFriendMuted(friendId: string, muted: boolean): Promise<void> {
  const { error } = await supabase().rpc('set_friend_muted', { p_friend_id: friendId, p_muted: muted });
  if (error) throw error;
}

export async function setFriendLookMuted(friendId: string, muted: boolean): Promise<void> {
  const { error } = await supabase().rpc('set_friend_look_muted', { p_friend_id: friendId, p_muted: muted });
  if (error) throw error;
}

export async function removeFriend(friendId: string): Promise<void> {
  const { error } = await supabase().rpc('remove_friend', { p_friend_id: friendId });
  if (error) throw error;
}

export async function blockUser(userId: string): Promise<void> {
  const { error } = await supabase().rpc('block_user', { p_user_id: userId });
  if (error) throw error;
}

export async function unblockUser(userId: string): Promise<void> {
  const { error } = await supabase().rpc('unblock_user', { p_user_id: userId });
  if (error) throw error;
}

// accepted＝成為好友；declined＝拒絕（對方不會知道）；gone＝已經處理過或找不到
export type RespondResult = 'accepted' | 'declined' | 'gone';

export async function respondFriendRequest(friendshipId: string, accept: boolean): Promise<RespondResult> {
  const { data, error } = await supabase().rpc('respond_friend_request', {
    p_friendship_id: friendshipId,
    p_accept: accept,
  });
  if (error) throw error;
  return data as RespondResult;
}

// ---- 可能認識的人、直接送好友邀請（02 I）----

export interface FriendSuggestion {
  userId: string;
  displayName: string;
  // 最多兩位共同好友，順序同好友邀請
  mutuals: MutualFriend[];
  // 共同好友不只兩位：畫面寫「等人」，不給人數
  moreMutuals: boolean;
}

const toSuggestion = (r: { user_id: string; display_name: string; mutual_ids: string[]; mutual_names: string[]; more_mutuals: boolean }): FriendSuggestion => ({
  userId: r.user_id,
  displayName: r.display_name,
  mutuals: toMutuals(r.mutual_ids, r.mutual_names),
  moreMutuals: r.more_mutuals,
});

export async function listFriendSuggestions(): Promise<FriendSuggestion[]> {
  const { data, error } = await supabase().rpc('friend_suggestions');
  if (error) throw error;
  return data.map(toSuggestion);
}

// 動態的推薦小卡：最多 3 位；不該出現時是空的（02 G〈這些人你也認識嗎？〉）
export async function loadSuggestionCard(): Promise<FriendSuggestion[]> {
  const { data, error } = await supabase().rpc('suggestion_card');
  if (error) throw error;
  return data.map(toSuggestion);
}

// 小卡（或新手引導的那一步）畫出來時呼叫；回 true 代表這次才開始算一次
export async function showSuggestionCard(): Promise<boolean> {
  const { data, error } = await supabase().rpc('show_suggestion_card');
  if (error) throw error;
  return data === true;
}

export async function closeSuggestionCard(): Promise<void> {
  const { error } = await supabase().rpc('close_suggestion_card');
  if (error) throw error;
}

// 「我和朋友」的紅點：好友還少、而且有沒看過的可能認識的人
export async function hasNewSuggestions(): Promise<boolean> {
  const { data, error } = await supabase().rpc('has_new_suggestions');
  if (error) throw error;
  return data === true;
}

export async function markSuggestionsSeen(): Promise<void> {
  const { error } = await supabase().rpc('mark_suggestions_seen');
  if (error) throw error;
}

export interface SentFriendRequest {
  userId: string;
  displayName: string;
  // 同好友邀請
  mutuals: MutualFriend[];
  moreMutuals: boolean;
}

// 我送出、還在等回覆的好友邀請（被刪除的也會繼續列一段時間，由資料庫決定）
export async function listSentFriendRequests(): Promise<SentFriendRequest[]> {
  const { data, error } = await supabase().rpc('my_sent_friend_requests');
  if (error) throw error;
  return data.map((r) => ({
    userId: r.user_id,
    displayName: r.display_name,
    // 前端比資料庫先部署的那幾分鐘還沒有這幾欄
    mutuals: toMutuals(r.mutual_ids ?? [], r.mutual_names ?? []),
    moreMutuals: r.more_mutuals ?? false,
  }));
}

export interface MutualFriends {
  // 最多兩位共同好友的暱稱
  names: string[];
  more: boolean;
}

// 個人小卡的「阿美、阿華的朋友」：不是朋友的朋友、沒有可以列的共同好友時回 null
export async function getMutualFriends(userId: string): Promise<MutualFriends | null> {
  const { data, error } = await supabase().rpc('mutual_friends_preview', { p_user_id: userId });
  if (error) throw error;
  const row = data[0];
  return row ? { names: row.mutual_names, more: row.more_mutuals } : null;
}

export async function dismissFriendSuggestion(userId: string): Promise<void> {
  const { error } = await supabase().rpc('dismiss_friend_suggestion', { p_user_id: userId });
  if (error) throw error;
}

export type SendFriendRequestResult =
  | 'requested'
  | 'befriended'
  | 'already_friends'
  | 'already_requested'
  | 'self'
  | 'invalid'
  | 'too_many_pending';

// 對朋友的朋友直接送好友邀請；對方要在「我」的好友區塊確認（對方已經邀請過我時直接成為好友）
export async function sendFriendRequest(userId: string): Promise<SendFriendRequestResult> {
  const { data, error } = await supabase().rpc('send_friend_request', { p_user_id: userId });
  if (error) throw error;
  return data as SendFriendRequestResult;
}

// 新朋友自己拿掉歡迎卡片（連同留言、反應一起刪）
export async function hideWelcomePost(postId: string): Promise<void> {
  const { error } = await supabase().rpc('hide_welcome_post', { p_post_id: postId });
  if (error) throw error;
}

// ---- 好友代號（已經是使用者的人之間加好友，02 I）----

// 自己的好友代號（6 碼）：任何裝置讀到的都一樣；還沒有就由後端產生
export async function getMyFriendCode(): Promise<string> {
  const { data, error } = await supabase().rpc('my_friend_code');
  if (error) throw error;
  return data;
}

// 重新產生：舊代號立刻失效
export async function regenerateFriendCode(): Promise<string> {
  const { data, error } = await supabase().rpc('regenerate_friend_code');
  if (error) throw error;
  return data;
}

export type FriendCodeLookupResult =
  | 'ok'
  | 'self'
  | 'friends'
  | 'pending_sent'
  | 'pending_received'
  | 'not_found'
  | 'rate_limited';

export interface FriendCodeLookup {
  result: FriendCodeLookupResult;
  userId: string | null;
  displayName: string | null;
}

// 用完整的代號找人（空白、大小寫由後端處理）
export async function findByFriendCode(code: string): Promise<FriendCodeLookup> {
  const { data, error } = await supabase().rpc('find_by_friend_code', { p_code: code });
  if (error) throw error;
  const row = data[0];
  return {
    result: (row?.result ?? 'not_found') as FriendCodeLookupResult,
    userId: row?.user_id ?? null,
    displayName: row?.display_name ?? null,
  };
}

export type SendFriendRequestByCodeResult =
  | 'requested'
  | 'befriended'
  | 'already_friends'
  | 'already_requested'
  | 'self'
  | 'not_found'
  | 'rate_limited';

// 用代號送好友邀請：後端再查一次代號；對方已經邀請過我時直接成為好友
export async function sendFriendRequestByCode(code: string): Promise<SendFriendRequestByCodeResult> {
  const { data, error } = await supabase().rpc('send_friend_request_by_code', { p_code: code });
  if (error) throw error;
  return data as SendFriendRequestByCodeResult;
}

// 我是被誰邀請的（新手引導 ④）；邀請者已不是好友、被封鎖或沒有邀請者時回 null
export async function getMyInviter(): Promise<{ userId: string; displayName: string } | null> {
  const { data, error } = await supabase().rpc('my_inviter');
  if (error) throw error;
  const row = data[0];
  return row ? { userId: row.user_id, displayName: row.display_name } : null;
}
