// 邀請與註冊（呼叫 `accept-invite` Edge Function，見 16 第六節）。
// 連結格式：`/invite/<token>`（不綁 email）。註冊一律用 Google：登入前先記下連結的 token，登入後由
// `complete_google_signup` 憑 token 認領邀請。回應與紀錄都不放 token、邀請碼。
import { newId } from '@zhusha/core';
import { supabase } from './supabase.ts';
import { publicOrigin } from './publicOrigin.ts';

export type InviteError =
  | 'invalid_invite' // 找不到或已撤銷
  | 'invite_used'
  | 'invite_expired'
  | 'invalid_code'
  | 'code_locked'
  | 'network'
  | 'unknown';

const KNOWN: ReadonlySet<string> = new Set<InviteError>([
  'invalid_invite',
  'invite_used',
  'invite_expired',
  'invalid_code',
  'code_locked',
]);

// 後端回的 `{ error }` 轉成畫面用的代碼；沒見過的都算 unknown
export function toInviteError(body: unknown): InviteError {
  const code = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof code === 'string' && KNOWN.has(code) ? (code as InviteError) : 'unknown';
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: InviteError };

async function call<T>(body: Record<string, unknown>): Promise<Result<T>> {
  try {
    const { data, error } = await supabase().functions.invoke('accept-invite', { body });
    if (!error) return { ok: true, value: data as T };
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      return { ok: false, error: toInviteError(await context.json().catch(() => null)) };
    }
    return { ok: false, error: 'network' };
  } catch {
    return { ok: false, error: 'network' };
  }
}

export interface PreviewCook {
  id: string;
  title: string;
  subtitle: string | null;
  cookedOn: string;
  photoUrl: string;
}

export interface OpenedInvite {
  code: string; // 6 碼，1 小時內有效
  expiresAt: string;
  inviterName: string | null; // 邀請者的暱稱；沒有就不顯示「〇〇邀請你」
  inviterAvatarUrl?: string | null;
  previewCooks?: PreviewCook[];
}

// 打開邀請連結：驗證並取邀請者精簡預覽（同時產生 6 碼邀請碼相容舊版）。同一個 token 成功後只呼叫一次；網路失敗時可重試。
const opened = new Map<string, Promise<Result<OpenedInvite>>>();
export function openInvite(token: string, opts?: { retry?: boolean }): Promise<Result<OpenedInvite>> {
  if (opts?.retry) opened.delete(token);
  let p = opened.get(token);
  if (!p) {
    p = call<OpenedInvite>({ action: 'open', token }).then((r) => {
      if (!r.ok && r.error === 'network') opened.delete(token);
      return r;
    });
    opened.set(token, p);
  }
  return p;
}

// 兌換邀請碼：換回邀請連結的 token
export function redeemInviteCode(code: string): Promise<Result<{ token: string; inviterName: string | null }>> {
  return call<{ token: string; inviterName: string | null }>({ action: 'redeem_code', code });
}

function deviceDefaults() {
  let timezone = 'Asia/Taipei';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || timezone;
  } catch {
    // 用預設值
  }
  return { timezone };
}

// ---- Google ----

export const GOOGLE_RETURN_PATH = '/';

// 邀請連結的 token：登入（會離開頁面、轉去 Google 再回來）前先記在這台手機，登入後認領邀請時用。
// 只記 token（本來就在網址裡）；認領成功或確定不能用時清掉。
const PENDING_TOKEN_KEY = 'pending-invite-token';
export function rememberInviteToken(token: string): void {
  try {
    localStorage.setItem(PENDING_TOKEN_KEY, token);
  } catch {
    // 讀寫不到就沒辦法接續，登入後會顯示「沒有收到邀請」
  }
}
export function pendingInviteToken(): string | null {
  try {
    return localStorage.getItem(PENDING_TOKEN_KEY);
  } catch {
    return null;
  }
}
export function forgetInviteToken(): void {
  try {
    localStorage.removeItem(PENDING_TOKEN_KEY);
  } catch {
    // 沒有也無所謂
  }
}

export async function signInWithGoogle(): Promise<InviteError | null> {
  try {
    const { error } = await supabase().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}${GOOGLE_RETURN_PATH}` },
    });
    return error ? 'unknown' : null;
  } catch {
    return 'network';
  }
}

// Google 登入失敗時，Supabase 會帶著錯誤回到網址（query 或 hash）。讀出來後把網址清乾淨，不留在瀏覽紀錄裡。
export function takeGoogleReturnError(): 'other' | null {
  const url = new URL(window.location.href);
  const params = new URLSearchParams(url.search);
  new URLSearchParams(url.hash.replace(/^#/, '')).forEach((v, k) => params.set(k, v));
  if (!params.has('error') && !params.has('error_description')) return null;
  window.history.replaceState(null, '', url.pathname);
  return 'other';
}

// Google 第一次登入後還沒有註冊資料：憑登入前記下的邀請連結 token 認領邀請並建立（同一個交易）。
// 已經有資料就什麼也不做；沒有資料、也沒有 token（或 token 不能用）就是 no_invite。
export type GoogleCompleteResult = 'ready' | 'no_invite' | 'network';

// hasAccount 由呼叫的人給：和 App 的個人設定共用同一次讀取；讀失敗時丟出錯誤
export async function completeGoogleSignupIfNeeded(hasAccount: () => Promise<boolean>): Promise<GoogleCompleteResult> {
  try {
    if (await hasAccount()) {
      // 已經有帳號的人在未登入的瀏覽器點了朋友的邀請連結：直接成為好友，不消耗名額
      const token = pendingInviteToken();
      if (token) {
        forgetInviteToken();
        void befriendViaInvite(token);
      }
      return 'ready';
    }
    const token = pendingInviteToken();
    if (!token) return 'no_invite';
    const { error: rpcError } = await supabase().rpc('complete_google_signup', { p_token: token, p_timezone: deviceDefaults().timezone });
    if (!rpcError) {
      forgetInviteToken();
      void importGoogleAvatar();
      return 'ready';
    }
    if (rpcError.message.includes('invite_not_usable') || rpcError.message.includes('not_google_user')) {
      forgetInviteToken();
      return 'no_invite';
    }
    return 'network';
  } catch {
    return 'network';
  }
}

// 註冊完成後請後端把 Google 的大頭貼下載一次存成自己的（02 M）。不帶任何參數（網址由後端從 Auth 讀）；
// 失敗、慢都不影響註冊，就先沒有大頭貼，之後在「我和朋友」頁換。
async function importGoogleAvatar(): Promise<void> {
  try {
    await supabase().functions.invoke('google-avatar');
  } catch {
    // 先沒有大頭貼
  }
}

// ---- 已經有帳號的人打開邀請連結 ----

export type BefriendResult = 'befriended' | 'noop' | 'invalid' | 'network';

export async function befriendViaInvite(token: string): Promise<BefriendResult> {
  try {
    const { data, error } = await supabase().rpc('befriend_via_invite', { p_token: token });
    if (error) return 'network';
    return data === 'befriended' || data === 'noop' ? data : 'invalid';
  } catch {
    return 'network';
  }
}

// ---- 我發出去的邀請（加好友 → 朋友還沒加入）----

// 「我發出的邀請」的一格：有人用了（accepted）或還沒有人用（pending）。依建立時間排序，名額用掉幾個就有幾格
export type InviteSlot =
  // joinName：從「想加入」產生的，對方在公開頁填的名字
  | { id: string; status: 'pending'; createdAt: string; expiresAt: string; url: string; joinName: string | null }
  | {
      id: string;
      status: 'accepted';
      createdAt: string;
      acceptedAt: string;
      // 對方的帳號之後刪除時是 null
      userId: string | null;
      displayName: string | null;
      // 彼此有封鎖：照樣顯示名字與頭像，但不能點開個人小卡
      blocked: boolean;
    };

export interface MyInvites {
  quota: number;
  remaining: number;
  siteFull: boolean; // 全站額滿：就算還有名額也不能邀請
  slots: InviteSlot[];
}

interface MyInvitesRow {
  id: string;
  status: 'pending' | 'accepted';
  created_at: string;
  expires_at?: string;
  token?: string;
  accepted_at?: string;
  user_id?: string | null;
  display_name?: string | null;
  blocked?: boolean;
  join_name?: string | null;
}

export async function getMyInvites(): Promise<MyInvites> {
  const { data, error } = await supabase().rpc('my_invites');
  if (error) throw error;
  const d = data as unknown as { quota: number; remaining: number; site_full: boolean; invites: MyInvitesRow[] };
  const origin = publicOrigin();
  return {
    quota: d.quota,
    remaining: d.remaining,
    siteFull: d.site_full,
    slots: d.invites.map((i): InviteSlot =>
      i.status === 'pending'
        ? {
            id: i.id,
            status: 'pending',
            createdAt: i.created_at,
            expiresAt: i.expires_at ?? '',
            url: inviteUrl(origin, i.token ?? ''),
            joinName: i.join_name ?? null,
          }
        : {
            id: i.id,
            status: 'accepted',
            createdAt: i.created_at,
            acceptedAt: i.accepted_at ?? i.created_at,
            userId: i.user_id ?? null,
            displayName: i.display_name ?? null,
            blocked: i.blocked ?? false,
          },
    ),
  };
}

export type CreateInviteError = 'quota_used' | 'capacity' | 'network';

// 產生邀請連結；回傳新格子的 ID 與連結（之後隨時能從 my_invites 再拿到）
export async function createMyInvite(): Promise<{ ok: true; id: string; url: string } | { ok: false; error: CreateInviteError }> {
  try {
    const id = newId();
    const { data, error } = await supabase().rpc('create_invite', { p_id: id });
    if (error) {
      if (error.message.includes('invite_quota_used')) return { ok: false, error: 'quota_used' };
      if (error.message.includes('invite_capacity')) return { ok: false, error: 'capacity' };
      return { ok: false, error: 'network' };
    }
    const row = (Array.isArray(data) ? data[0] : data) as { token: string } | undefined;
    if (!row) return { ok: false, error: 'network' };
    return { ok: true, id, url: inviteUrl(publicOrigin(), row.token) };
  } catch {
    return { ok: false, error: 'network' };
  }
}

export async function revokeMyInvite(id: string): Promise<void> {
  const { error } = await supabase().rpc('revoke_invite', { p_invite_id: id });
  if (error) throw error;
}

// 邀請連結。最後的參數讓 LINE 用手機的瀏覽器打開（Google 不允許在 LINE 內建的瀏覽器登入）
export function inviteUrl(origin: string, token: string): string {
  return `${origin}/invite/${token}?openExternalBrowser=1`;
}

// ---- 想加入（看公開分享頁的人留下的名字，02 L〈想加入〉）----

export interface JoinRequest {
  id: string;
  name: string;
  createdAt: string;
  // 從哪一筆來；那一筆刪掉了是 null
  cookTitle: string | null;
}

export async function getJoinRequests(): Promise<JoinRequest[]> {
  const { data, error } = await supabase().rpc('my_join_requests');
  if (error) throw error;
  return (data as unknown as { id: string; name: string; created_at: string; cook_title: string | null }[]).map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: r.created_at,
    cookTitle: r.cook_title,
  }));
}

// 產生邀請連結：名額與全站人數和一般邀請一樣；失敗時要求還在。gone＝在別台裝置處理過、或已經超過 30 天
export async function acceptJoinRequest(id: string): Promise<{ ok: true; inviteId: string } | { ok: false; error: CreateInviteError | 'gone' }> {
  try {
    const { data, error } = await supabase().rpc('accept_join_request', { p_id: id, p_invite_id: newId() });
    if (error) {
      if (error.message.includes('invite_quota_used')) return { ok: false, error: 'quota_used' };
      if (error.message.includes('invite_capacity')) return { ok: false, error: 'capacity' };
      if (error.message.includes('join_request_not_found')) return { ok: false, error: 'gone' };
      return { ok: false, error: 'network' };
    }
    const row = (Array.isArray(data) ? data[0] : data) as { invite_id: string } | undefined;
    return row ? { ok: true, inviteId: row.invite_id } : { ok: false, error: 'network' };
  } catch {
    return { ok: false, error: 'network' };
  }
}

export async function dismissJoinRequest(id: string): Promise<void> {
  const { error } = await supabase().rpc('dismiss_join_request', { p_id: id });
  // 別台裝置已經產生邀請或超過 30 天：清單重讀就好
  if (error && !error.message.includes('join_request_not_found')) throw error;
}

// 動態的邀請朋友卡片（02 G〈邀請朋友卡片的時機〉）：要不要出現由資料庫決定
export interface InviteCardState {
  show: boolean;
  remaining: number;
  // 這次讀取才開始的新一次（產品事件用），其他時候是 null
  started: 'first' | 'again' | null;
}

export async function loadInviteCard(): Promise<InviteCardState> {
  const { data, error } = await supabase().rpc('invite_card');
  if (error) throw error;
  return data as unknown as InviteCardState;
}

export async function closeInviteCard(): Promise<void> {
  const { error } = await supabase().rpc('close_invite_card');
  if (error) throw error;
}
