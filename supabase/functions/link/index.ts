// link（16 第六節、04 ADR-22）：解析參考連結，存成全站共用的祖先並回傳卡片。
// 已登入且啟用中的人才能呼叫；抓外面網頁的防護在 ssrf.ts，流程在 handle.ts。
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleLink, RATE_PER_HOUR, RATE_PER_MINUTE, upsertAncestorArgs, type AncestorRow } from './handle.ts';
import { denoResolver } from './ssrf.ts';
import { THUMBNAIL_BUCKET } from './thumbnail.ts';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'not_configured' }, 500);
  const client = createClient(url, serviceKey, { auth: { persistSession: false } });

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '').trim();
  if (!token) return json({ error: 'unauthorized' }, 401);
  const { data: auth, error: authError } = await client.auth.getUser(token);
  if (authError || !auth.user) return json({ error: 'unauthorized' }, 401);
  const userId = auth.user.id;

  const result = await handleLink(
    {
      now: () => Date.now(),
      fetch: (u, init) => fetch(u, init),
      resolve: denoResolver,
      async rateCheck() {
        const { data, error } = await client.rpc('rate_check', {
          p_user: userId,
          p_scope: 'link',
          p_per_minute: RATE_PER_MINUTE,
          p_per_hour: RATE_PER_HOUR,
        });
        if (error) {
          if (error.code === '42501') return 'inactive'; // 停用的帳號
          console.error('link: rate_check failed', error.code);
          throw new Error('rate_check');
        }
        return data === true ? 'ok' : 'limited';
      },
      async find(key) {
        const { data, error } = await client.rpc('find_ancestor', { p_key: key });
        if (error) throw new Error('find_ancestor');
        const row = data as AncestorRow | null;
        return row && row.id ? row : null;
      },
      async storeThumbnail(path, bytes, contentType) {
        const bucket = client.storage.from(THUMBNAIL_BUCKET);
        const { error } = await bucket.upload(path, bytes, { contentType, upsert: true, cacheControl: '31536000' });
        if (error) throw new Error('store_thumbnail');
        // 本機的 SUPABASE_URL 是 Docker 內部的 kong:8000，瀏覽器連不到，換成本機對外的位址；雲端是公開網址，不受影響
        return bucket.getPublicUrl(path).data.publicUrl.replace(/^http:\/\/kong:8000\//, 'http://127.0.0.1:54321/');
      },
      async upsert(i) {
        const { data, error } = await client.rpc('upsert_ancestor', upsertAncestorArgs(i));
        if (error) {
          console.error('link: upsert_ancestor failed', error.code);
          throw new Error('upsert_ancestor');
        }
        return data as unknown as AncestorRow;
      },
    },
    await req.text(),
  );
  if (result.status === 200) return json({ ancestor: result.ancestor }, 200);
  return json({ error: result.error }, result.status);
});
