// accept-invite（16 第六節）。不開 JWT 驗證：呼叫的人還沒有帳號，憑邀請連結的 token 或 6 碼邀請碼。
// 註冊本身不在這裡：Google 登入後由 App 呼叫資料庫的 complete_google_signup，憑連結的 token 認領邀請。
// 動作（body.action）：
// - open：打開邀請連結時產生 6 碼邀請碼（1 小時內有效，只存雜湊，重新產生時舊的作廢），一起回邀請者精簡預覽。
// - og：連結預覽卡片用（Netlify Edge Function），唯讀驗證 token 並只回邀請者暱稱，不寫入資料、不簽照片網址。
// - redeem_code：從主畫面打開 App 時，用邀請碼換回邀請連結的 token（資料庫存連結本身，直接還原本的 token；
//   邀請碼用掉）；同一個來源錯 5 次暫停 15 分鐘。
// 回應與紀錄不含邀請碼的原始值以外的敏感資料；token 只在 redeem_code 的回應裡出現。
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import {
  buildInvitePreview,
  checkInviteState,
  clientIp,
  collectPreviewPaths,
  generateInviteCode,
  hashCode,
  hashSource,
  parseAction,
  parseOpenBody,
  parseRawPreview,
  parseRedeemBody,
  type InvitePreview,
  type InviteRow,
} from './invite.ts';

const PREVIEW_URL_TTL_SECONDS = 1800; // 30 分鐘短效簽名網址

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });
}

type Db = SupabaseClient;

// 邀請者的精簡預覽（暱稱、大頭貼與最多 4 筆好友可見紀錄的短效簽名網址）；查不到或簽名失敗時降級，不讓邀請頁失敗
async function loadInvitePreview(client: Db, inviteId: string): Promise<InvitePreview> {
  const { data, error } = await client.rpc('invite_preview', { p_invite_id: inviteId });
  if (error) {
    console.error('accept-invite: invite_preview failed', error.code);
    return { inviterName: await inviterName(client, inviteId), inviterAvatarUrl: null, previewCooks: [] };
  }
  const parsed = parseRawPreview(data);
  if (!parsed) return { inviterName: null, inviterAvatarUrl: null, previewCooks: [] };
  const paths = collectPreviewPaths(parsed);
  const signed: Record<string, string> = {};
  if (paths.length > 0) {
    const { data: urls, error: signError } = await client.storage
      .from('photos')
      .createSignedUrls(paths, PREVIEW_URL_TTL_SECONDS);
    if (signError) {
      console.error('accept-invite: sign preview urls failed', signError.message);
    } else if (urls) {
      for (const item of urls) {
        if (item.path && item.signedUrl) signed[item.path] = item.signedUrl;
      }
    }
  }
  return buildInvitePreview(parsed, signed);
}

// 邀請者的暱稱（公開身分）；沒有邀請者、查不到就回 null，不讓邀請頁失敗
async function inviterName(client: Db, inviteId: string): Promise<string | null> {
  const { data, error } = await client.rpc('invite_inviter_name', { p_invite_id: inviteId });
  if (error) {
    console.error('accept-invite: inviter name failed', error.code);
    return null;
  }
  return typeof data === 'string' ? data : null;
}

async function lookupByToken(client: Db, token: string) {
  return await client
    .from('invites')
    .select('id, status, expires_at')
    .eq('token', token)
    .maybeSingle<InviteRow>();
}

interface Redeemed {
  result: 'ok' | 'invalid' | 'locked';
  invite_id: string | null;
  token: string | null; // 兌換成功時換回的邀請連結 token
  locked_until: string | null;
}

// 兌換邀請碼並記錄錯誤次數（資料庫一個函式做完，見 redeem_invite_code）
async function redeem(client: Db, req: Request, code: string): Promise<{ row: Redeemed } | { response: Response }> {
  const { data, error } = await client.rpc('redeem_invite_code', {
    p_source_hash: await hashSource(clientIp(req.headers)),
    p_code_hash: await hashCode(code),
  });
  const row = (Array.isArray(data) ? data[0] : data) as Redeemed | undefined;
  if (error || !row) {
    console.error('accept-invite: redeem failed', error?.code);
    return { response: json({ error: 'server_error' }, 500) };
  }
  if (row.result === 'locked') return { response: json({ error: 'code_locked', lockedUntil: row.locked_until }, 429) };
  if (row.result !== 'ok') return { response: json({ error: 'invalid_code' }, 400) };
  return { row };
}

async function open(client: Db, raw: unknown): Promise<Response> {
  const parsed = parseOpenBody(raw);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const { data: invite, error: lookupError } = await lookupByToken(client, parsed.token);
  if (lookupError) {
    console.error('accept-invite: lookup failed', lookupError.code);
    return json({ error: 'server_error' }, 500);
  }
  const problem = checkInviteState(invite, new Date());
  if (problem || !invite) return json({ error: problem ?? 'invalid_invite' }, 400);

  // 6 碼的雜湊剛好撞到別筆邀請的碼時（機率極低）換一組再試
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = generateInviteCode();
    const { data: expiresAt, error } = await client.rpc('set_invite_code', {
      p_invite_id: invite.id,
      p_code_hash: await hashCode(code),
    });
    if (!error) {
      const preview = await loadInvitePreview(client, invite.id);
      return json({
        ok: true,
        code,
        expiresAt,
        inviterName: preview.inviterName,
        inviterAvatarUrl: preview.inviterAvatarUrl,
        previewCooks: preview.previewCooks,
      });
    }
    if (error.code === '23505') continue;
    if (error.message.includes('invite_not_usable')) return json({ error: 'invalid_invite' }, 400);
    console.error('accept-invite: set code failed', error.code);
    return json({ error: 'server_error' }, 500);
  }
  return json({ error: 'server_error' }, 500);
}

async function og(client: Db, raw: unknown): Promise<Response> {
  const parsed = parseOpenBody(raw);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const { data: invite, error: lookupError } = await lookupByToken(client, parsed.token);
  if (lookupError) {
    console.error('accept-invite: og lookup failed', lookupError.code);
    return json({ error: 'server_error' }, 500);
  }
  const problem = checkInviteState(invite, new Date());
  if (problem || !invite) return json({ error: problem ?? 'invalid_invite' }, 400);
  return json({ ok: true, inviterName: await inviterName(client, invite.id) });
}

async function redeemCode(client: Db, req: Request, raw: unknown): Promise<Response> {
  const parsed = parseRedeemBody(raw);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const r = await redeem(client, req, parsed.code);
  if ('response' in r) return r.response;
  return json({ ok: true, token: r.row.token, inviterName: await inviterName(client, r.row.invite_id!) });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'not_configured' }, 500);
  const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  switch (parseAction(raw)) {
    case 'open':
      return await open(client, raw);
    case 'og':
      return await og(client, raw);
    case 'redeem_code':
      return await redeemCode(client, req, raw);
    default:
      return json({ error: 'invalid_request' }, 400);
  }
});
