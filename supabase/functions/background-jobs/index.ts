// background-jobs（16 第六、九節）：執行背景任務佇列。目前還沒有任何任務，organize_cook 在 1-13 接上，
// AI 呼叫用 ../_shared/ai/ 的共用程式。
// 只有資料庫排程（pg_cron + pg_net）呼叫：要帶 BACKGROUND_JOBS_TOKEN，不開放給使用者。
import { safeEqual } from '../_shared/safe-equal.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

Deno.serve((req) => {
  const token = Deno.env.get('BACKGROUND_JOBS_TOKEN')?.trim();
  if (!token) return json({ error: 'not_configured' }, 500);
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '').trim();
  if (!safeEqual(given, token)) return json({ error: 'unauthorized' }, 401);
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  return json({});
});
