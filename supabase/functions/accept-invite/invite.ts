// accept-invite 的純邏輯（不碰網路與資料庫，方便測試）。動作：open（打開邀請連結，產生 6 碼邀請碼）、
// redeem_code（用邀請碼換回新的邀請連結 token）。註冊本身是登入後由 complete_google_signup 做，不經過這裡。
// 只用標準 Web API，Deno 2.1 相容。

// SHA-256，小寫十六進位（邀請碼、來源的雜湊用；邀請連結的 token 資料庫存本身）
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function validToken(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 16 && v.length <= 200;
}

export interface InviteRow {
  id: string;
  status: string;
  expires_at: string;
}

// ---- 動作：open（打開邀請連結）、redeem_code（兌換邀請碼）----

export type Action = 'open' | 'redeem_code';

export function parseAction(body: unknown): Action | null {
  if (typeof body !== 'object' || body === null) return null;
  const a = (body as Record<string, unknown>).action;
  return a === 'open' || a === 'redeem_code' ? a : null;
}

// 去掉容易看錯的 0/O、1/I/L
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

// 用拒絕取樣避免取餘數造成的偏差（256 不是 31 的倍數）
export function generateInviteCode(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let out = '';
  while (out.length < CODE_LENGTH) {
    for (const byte of random(16)) {
      if (byte < limit && out.length < CODE_LENGTH) out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    }
  }
  return out;
}

// 使用者輸入的邀請碼：不分大小寫，容許空白與連字號（畫面顯示成 K7Q 2MX）。不合格回傳 null。
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 40) return null;
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  return new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(code) ? code : null;
}

// 邀請碼的雜湊要和來源的雜湊分開，免得同一個字串在兩個地方有相同的雜湊
export async function hashCode(code: string): Promise<string> {
  return await hashToken(`code:${code}`);
}

// 辨識「同一個來源」：用連線的 IP，雜湊後才送進資料庫（不存原始 IP）。
// Supabase 的 Edge Function 在代理後面，真正的 IP 在 cf-connecting-ip／x-forwarded-for 的第一個。
// 拿不到時全部歸在同一個來源（寧可大家一起被暫停，也不讓人繞過）。
export function clientIp(headers: Headers): string {
  const ip = headers.get('cf-connecting-ip') ?? headers.get('x-real-ip') ?? headers.get('x-forwarded-for')?.split(',')[0] ?? '';
  return ip.trim() || 'unknown';
}

export async function hashSource(ip: string): Promise<string> {
  return await hashToken(`source:${ip}`);
}

export function parseOpenBody(body: unknown): { ok: true; token: string } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  return validToken(b.token) ? { ok: true, token: b.token } : { ok: false, error: 'invalid_invite' };
}

export function parseRedeemBody(body: unknown): { ok: true; code: string } | { ok: false; error: string } {
  const code = normalizeCode((body as Record<string, unknown> | null)?.code);
  return code ? { ok: true, code } : { ok: false, error: 'invalid_code' };
}

// 邀請本身的狀態：存在、沒撤銷、還沒接受、沒過期。回傳錯誤代碼（給畫面決定說明文字），沒有問題回傳 null。
export function checkInviteState(invite: InviteRow | null, now: Date): string | null {
  if (!invite) return 'invalid_invite';
  if (invite.status === 'revoked') return 'invalid_invite';
  if (invite.status === 'accepted') return 'invite_used';
  if (new Date(invite.expires_at).getTime() <= now.getTime()) return 'invite_expired';
  return null;
}
