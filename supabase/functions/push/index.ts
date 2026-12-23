// push（02 K、16 第七節）：把一則通知（notification_id）或每月的時節卡（seasonal_card_id）用 Web Push 送到使用者的裝置。
// 只有資料庫（建立通知後的觸發器、發佈時節卡 → pg_net）呼叫，要帶 BACKGROUND_JOBS_TOKEN（和 background-jobs 共用，Vault 裡是 background_jobs_token）。
// 需要的環境變數：BACKGROUND_JOBS_TOKEN、VAPID_PUBLIC_KEY、VAPID_PRIVATE_KEY（Supabase 的 secrets，不進儲存庫）；
// 選填 VAPID_SUBJECT（聯絡方式，預設 https://tsu-siann.today）。沒設齊就回 not_configured，通知照常留在 App 內。
import { createClient } from 'npm:@supabase/supabase-js@2';
import { safeEqual } from '../_shared/safe-equal.ts';
import { type PushDeps, runPush, runSeasonalPush } from './handle.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

Deno.serve(async (req) => {
  const token = Deno.env.get('BACKGROUND_JOBS_TOKEN')?.trim();
  if (!token) return json({ error: 'not_configured' }, 500);
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '').trim();
  if (!safeEqual(given, token)) return json({ error: 'unauthorized' }, 401);
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY')?.trim();
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY')?.trim();
  if (!url || !serviceKey || !publicKey || !privateKey) return json({ error: 'not_configured' }, 500);
  const subject = Deno.env.get('VAPID_SUBJECT')?.trim() || 'https://tsu-siann.today';
  const client = createClient(url, serviceKey, { auth: { persistSession: false } });

  let body: { notification_id?: unknown; seasonal_card_id?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }

  try {
    const deps: PushDeps = {
      rpc: async (fn, args) => {
        const { data, error } = await client.rpc(fn, args);
        return { data, error: error ? { code: error.code } : null };
      },
      keys: { publicKey, privateKey, subject },
    };
    const summary = body.seasonal_card_id !== undefined
      ? await runSeasonalPush(body.seasonal_card_id, deps)
      : await runPush(body.notification_id, deps);
    console.log('push:', JSON.stringify(summary));
    return json(summary);
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg === 'bad_request') return json({ error: 'bad_request' }, 400);
    console.error('push: failed', msg.slice(0, 40));
    return json({ error: 'server_error' }, 500);
  }
});
