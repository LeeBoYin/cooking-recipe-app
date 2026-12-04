// google-avatar（02 M、16 第六節）：註冊完成後，把 Google 帳號的大頭貼下載一次存成自己的大頭貼。
// 已登入的人呼叫、不帶任何參數；網址從 Auth 的使用者資料讀，不收前端傳來的值。
// 用呼叫的人自己的身分上傳與建立資料列（Storage 規則與 set_avatar），不用 service_role。
// 下載的安全規則與流程在 handle.ts。
import { createClient } from 'npm:@supabase/supabase-js@2';
import { newId } from '../../../packages/core/src/index.ts';
import { handleGoogleAvatar } from './handle.ts';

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
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anonKey) return json({ error: 'not_configured' }, 500);

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '').trim();
  if (!token) return json({ error: 'unauthorized' }, 401);
  const client = createClient(url, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await client.auth.getUser(token);

  const result = await handleGoogleAvatar(error || !data.user ? null : data.user, {
    fetch: (u, init) => fetch(u, init),
    newId,
    async canImport() {
      const { data: ok, error: e } = await client.rpc('can_import_google_avatar');
      if (e) throw new Error('can_import');
      return ok === true;
    },
    async upload(path, bytes) {
      const { error: e } = await client.storage
        .from('photos')
        .upload(path, bytes, { contentType: 'image/webp', upsert: false, cacheControl: '31536000' });
      if (e) throw new Error('upload');
    },
    async setAvatar(photoId) {
      const { error: e } = await client.rpc('set_avatar', { p_photo_id: photoId });
      if (e) throw new Error('set_avatar');
    },
    async removeFile(path) {
      await client.storage.from('photos').remove([path]);
    },
  });
  if (result.status === 200) return json({ result: result.result }, 200);
  return json({ error: result.error }, result.status);
});
