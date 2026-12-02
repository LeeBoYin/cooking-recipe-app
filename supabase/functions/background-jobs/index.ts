// background-jobs（16 第六、九節）：執行背景任務佇列。目前只有 organize_cook（整理一筆紀錄），
// compare_versions 在階段三接上。AI 呼叫用 ../_shared/ai/ 的共用程式，流程在 handle.ts。
// 只有資料庫排程（pg_cron + pg_net）呼叫：要帶 BACKGROUND_JOBS_TOKEN，不開放給使用者。
// 需要的環境變數：BACKGROUND_JOBS_TOKEN、ANTHROPIC_API_KEY（Supabase 的 secrets，不進儲存庫）。
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createClaude } from '../_shared/ai/claude.ts';
import { safeEqual } from '../_shared/safe-equal.ts';
import { runOrganizeJobs } from './handle.ts';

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
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
  if (!url || !serviceKey || !apiKey) return json({ error: 'not_configured' }, 500);
  const client = createClient(url, serviceKey, { auth: { persistSession: false } });

  try {
    const summary = await runOrganizeJobs({
      rpc: async (fn, args) => {
        const { data, error } = await client.rpc(fn, args);
        return { data, error: error ? { code: error.code } : null };
      },
      claude: createClaude(apiKey),
      now: () => Date.now(),
    });
    console.log('background-jobs:', JSON.stringify(summary));
    return json(summary);
  } catch (e) {
    console.error('background-jobs: run failed', e instanceof Error ? e.message.slice(0, 80) : 'unknown');
    return json({ error: 'server_error' }, 500);
  }
});
