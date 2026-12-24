// share（02 L〈公開分享頁〉、04 ADR-07、16 第六節）。不開 JWT 驗證：看公開頁的人沒有帳號，憑網址裡的 token。
// 動作（body.action）：
// - og：預覽卡片的標題、說明、預覽圖的 ID（給 Netlify Edge Function 改寫 meta）。
// - image：確認連結還有效，回預覽圖的 JPEG。
// - view：公開頁的內容，照片簽一小時的網址。
// - join：訪客留下名字（02 L〈想加入〉）。
// 流程與往外送的欄位在 handle.ts；看不看得到由資料庫的 public_cook、public_cook_og 判斷，限速在 submit_join_request。
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleShare, type CookRow, type JoinResult, type OgRow } from './handle.ts';
import { sourceHash } from './source.ts';

Deno.serve(async (req) => {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    return new Response(JSON.stringify({ error: 'not_configured' }), { status: 500, headers: { 'content-type': 'application/json' } });
  }
  const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // 錯誤只留代號：Storage 的訊息可能帶路徑
  return await handleShare(req, {
    async cook(token) {
      const { data, error } = await client.rpc('public_cook', { p_token: token });
      if (error) throw new Error(`public_cook ${error.code}`);
      return data as CookRow | null;
    },
    async og(token) {
      const { data, error } = await client.rpc('public_cook_og', { p_token: token });
      if (error) throw new Error(`public_cook_og ${error.code}`);
      return data as OgRow | null;
    },
    async sign(paths, ttlSeconds) {
      const { data, error } = await client.storage.from('photos').createSignedUrls(paths, ttlSeconds);
      if (error) throw new Error('sign');
      const signed: Record<string, string> = {};
      for (const item of data) {
        // 本機的 SUPABASE_URL 是 Docker 內部的 kong:8000，瀏覽器連不到，換成本機對外的位址；雲端不受影響
        if (item.path && item.signedUrl) signed[item.path] = item.signedUrl.replace(/^http:\/\/kong:8000\//, 'http://127.0.0.1:54321/');
      }
      return signed;
    },
    async downloadPreview(path) {
      const { data, error } = await client.storage.from('share-previews').download(path);
      if (error) {
        console.error('share: preview download failed');
        return null;
      }
      return data;
    },
    // 用服務金鑰當雜湊的密鑰：只有後端算得出來，換金鑰後舊的代碼對不起來也沒關係（一天就刪）
    sourceHash: (request) => sourceHash(request.headers, serviceKey),
    async join(token, name, source) {
      const { data, error } = await client.rpc('submit_join_request', { p_token: token, p_name: name, p_source_hash: source });
      if (error) throw new Error(`submit_join_request ${error.code}`);
      return data as JoinResult;
    },
  });
});
