// admin（16 第六節、04 ADR-15）：管理後台所有的讀取與操作都經過這裡。
// 每次請求依序檢查：已登入（Auth 驗證 token）→ 是啟用中的系統管理員 → 這次登入通過兩步驟驗證（JWT 的 aal2）。
// 設計上只回傳帳號資料與統計，沒有讀取使用者紀錄、照片、想做、留言的動作。
// 例外是回報問題／給建議（02 N）：使用者主動送給管理員的文字與截圖。
// 寫入動作都是資料庫函式，在同一個交易裡檢查、操作並寫入 admin_audit_logs。
// 回應與紀錄不含 email、token。
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { publicTaskList } from '../_shared/ai-models.ts';
import { type AdminRequest, jwtClaims, mapDbError, parseRequest, uuidV7 } from './guard.ts';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });
}

interface FeedbackRow {
  id: string;
  user_id: string;
  avatar_path: string | null;
  screenshot_count: number;
  screenshots_deleted_at: string | null;
  [key: string]: unknown;
}

// 停用就封鎖登入與換發 token；資料庫的 status 另外讓既有的 token 立刻失效（RLS 看 status）
const BAN = '876000h';

// 簽名網址只回 /object/sign/… 這一段，手機端接上自己的 Supabase 網址：
// 函式裡的 SUPABASE_URL 在本機是容器內部的位址，瀏覽器連不到
const SIGNED_SECONDS = 10 * 60;

async function signPaths(client: SupabaseClient, bucket: string, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  const { data, error } = await client.storage.from(bucket).createSignedUrls(paths, SIGNED_SECONDS);
  if (error) {
    console.error(`admin: sign ${bucket} failed`);
    return out;
  }
  for (const item of data) {
    const url = item.signedUrl ?? '';
    const at = url.indexOf('/object/sign/');
    if (item.path && at >= 0) out.set(item.path, url.slice(at));
  }
  return out;
}

async function withSignedUrls(client: SupabaseClient, rows: FeedbackRow[]) {
  const shotPaths = (r: FeedbackRow) =>
    r.screenshots_deleted_at ? [] : Array.from({ length: r.screenshot_count }, (_, i) => `users/${r.user_id}/${r.id}/${i + 1}.webp`);
  const [shots, avatars] = await Promise.all([
    signPaths(client, 'feedback', rows.flatMap(shotPaths)),
    signPaths(client, 'photos', [...new Set(rows.flatMap((r) => (r.avatar_path ? [r.avatar_path] : [])))]),
  ]);
  // user_id 與檔案路徑不回給畫面
  return rows.map((r) => {
    const out: Record<string, unknown> = {
      ...r,
      avatar_url: (r.avatar_path && avatars.get(r.avatar_path)) || null,
      screenshot_urls: shotPaths(r).flatMap((p) => shots.get(p) ?? []),
    };
    delete out.user_id;
    delete out.avatar_path;
    return out;
  });
}

async function run(client: SupabaseClient, admin: string, req: AdminRequest): Promise<{ data: unknown } | { error: string; status: number }> {
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(fn, { p_admin: admin, ...args });
    if (error) {
      const mapped = mapDbError(error.message);
      if (mapped.status === 500) console.error(`admin: ${fn} failed`, error.code);
      return { error: mapped.error, status: mapped.status };
    }
    return { data };
  };
  const first = (r: { data: unknown } | { error: string; status: number }) =>
    'error' in r ? r : { data: Array.isArray(r.data) ? r.data[0] : r.data };

  switch (req.action) {
    case 'get_config':
      return await rpc('admin_get_config', {});
    case 'get_ai_models':
      return { data: publicTaskList() }; // 設定檔唯讀顯示，不經資料庫
    case 'get_ai_protection':
      return await rpc('admin_get_ai_protection', {});
    case 'get_ai_usage':
      return await rpc('admin_get_ai_usage', req.month ? { p_now: `${req.month}-01T00:00:00Z` } : {});
    case 'update_ai_protection':
      return await rpc('admin_update_ai_protection', { p_protection: req.protection });
    case 'set_user_fair_use':
      return await rpc('admin_set_user_fair_use', {
        p_user_id: req.userId,
        p_daily_usd: req.dailyUsd,
        p_monthly_usd: req.monthlyUsd,
        p_clear: req.clear,
      });
    case 'set_user_ai_paused':
      return await rpc('admin_set_user_ai_paused', { p_user_id: req.userId, p_paused: req.paused });
    case 'list_ai_alerts':
      return await rpc('admin_list_ai_alerts', { p_status: req.status, p_limit: req.limit, p_before: req.before });
    case 'resolve_ai_alert':
      return await rpc('admin_resolve_ai_alert', { p_alert_id: req.alertId, p_resolution: req.resolution });
    case 'get_overview':
      return await rpc('admin_get_overview', {});
    case 'get_product_metrics':
      return await rpc('admin_get_product_metrics', {});
    case 'get_gates':
      return await rpc('admin_get_gates', {});
    case 'get_engagement':
      return await rpc('admin_get_engagement', {});
    case 'get_perf':
      return await rpc('admin_get_perf', { p_days: req.days, p_platform: req.platform, p_installed: req.installed });
    case 'mark_errors_seen':
      return await rpc('admin_mark_errors_seen', {});
    case 'list_errors':
      return await rpc('admin_list_errors', { p_days: req.days, p_critical_only: req.criticalOnly });
    case 'list_feedback': {
      const result = await rpc('admin_list_feedback', {
        p_status: req.status,
        p_before_created_at: req.before,
        p_before_id: req.beforeId,
        p_limit: req.limit,
      });
      return 'error' in result ? result : { data: await withSignedUrls(client, (result.data ?? []) as FeedbackRow[]) };
    }
    case 'resolve_feedback':
      return await rpc('admin_resolve_feedback', { p_id: req.feedbackId, p_reply: req.reply });
    case 'list_unmatched_dishes':
      return await rpc('admin_list_unmatched_dishes', { p_status: req.status });
    case 'review_dish_name':
      return await rpc('admin_review_dish_name', { p_name_key: req.nameKey, p_status: req.status });
    case 'list_ai_matched_dishes':
      return await rpc('admin_list_ai_matched_dishes', {});
    case 'list_disputed_dishes':
      return await rpc('admin_list_disputed_dishes', {});
    case 'correct_dish':
      return await rpc('admin_correct_dish', { p_name: req.name, p_dish_id: req.dishId });
    case 'seasonal_cards':
      return await rpc('admin_list_seasonal_cards', {});
    case 'seasonal_card_update':
      return await rpc('admin_update_seasonal_card', { p_id: req.cardId, p_title: req.title, p_body: req.body });
    case 'seasonal_link_set_hidden':
      return await rpc('admin_set_seasonal_link_hidden', { p_id: req.linkId, p_hidden: req.hidden });
    case 'list_users':
      return await rpc('admin_list_users', {});
    case 'set_user_plan':
      return await rpc('admin_set_user_plan', { p_user_id: req.userId, p_plan: req.plan });
    case 'list_invites':
      return await rpc('admin_list_invites', {});
    case 'list_audit_logs':
      return await rpc('admin_list_audit_logs', { p_limit: req.limit, p_before: req.before });
    case 'create_invite':
      return first(
        await rpc('admin_create_invite', {
          p_id: uuidV7(),
          p_note: req.note,
          p_plan: req.plan,
          p_befriend_inviter: req.befriendInviter,
        }),
      );
    case 'regenerate_invite':
      return first(await rpc('admin_regenerate_invite', { p_invite_id: req.inviteId }));
    case 'revoke_invite':
      return await rpc('admin_revoke_invite', { p_invite_id: req.inviteId });
    case 'extend_invite':
      return await rpc('admin_extend_invite', { p_invite_id: req.inviteId, p_days: req.days });
    case 'update_config':
      return await rpc('admin_update_config', {
        p_max_users: req.maxUsers,
        p_soft_delete_retention_days: req.softDeleteRetentionDays,
        p_ai_enabled: req.aiEnabled,
        p_ai_monthly_budget_usd: req.aiMonthlyBudgetUsd,
        p_invite_quota: req.inviteQuota,
      });
    case 'set_user_status': {
      // 先改 Auth 的封鎖，再改資料庫（含紀錄）；資料庫那步失敗就把封鎖還原
      const ban = req.status === 'suspended';
      const { error: banError } = await client.auth.admin.updateUserById(req.userId, { ban_duration: ban ? BAN : 'none' });
      if (banError) {
        if (banError.status === 404 || banError.code === 'user_not_found') return { error: 'user_not_found', status: 404 };
        console.error('admin: ban failed', banError.code ?? banError.status);
        return { error: 'server_error', status: 500 };
      }
      const result = await rpc('admin_set_user_status', { p_user_id: req.userId, p_status: req.status });
      if ('error' in result) {
        await client.auth.admin.updateUserById(req.userId, { ban_duration: ban ? 'none' : BAN }).catch(() => undefined);
      }
      return result;
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'not_configured' }, 500);
  const client = createClient(url, serviceKey, { auth: { persistSession: false } });

  // 1. 已登入：token 交給 Auth 驗證（簽章、有沒有過期、帳號有沒有被封鎖）
  const claims = jwtClaims(req.headers.get('authorization'));
  if (!claims) return json({ error: 'unauthorized' }, 401);
  const { data: auth, error: authError } = await client.auth.getUser(claims.token);
  if (authError || !auth.user) return json({ error: 'unauthorized' }, 401);
  const adminId = auth.user.id;

  // 2. 啟用中的系統管理員（不是的人只會看到 forbidden，不透露後台有什麼）
  const { data: isAdmin, error: adminError } = await client.rpc('admin_is_admin', { p_user: adminId });
  if (adminError) {
    console.error('admin: admin_is_admin failed', adminError.code);
    return json({ error: 'server_error' }, 500);
  }
  if (isAdmin !== true) return json({ error: 'forbidden' }, 403);

  // 3. 這次登入通過了兩步驟驗證；沒有的話前端會引導綁定或輸入驗證碼
  if (claims.aal !== 'aal2') return json({ error: 'mfa_required' }, 403);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  const parsed = parseRequest(body);
  if (!parsed.ok) return json({ error: parsed.error }, 400);

  const result = await run(client, adminId, parsed.value);
  if ('error' in result) return json({ error: result.error }, result.status);
  return json({ data: result.data ?? null });
});
