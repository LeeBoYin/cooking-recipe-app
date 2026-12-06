// 縮圖副本寫進 Storage：link 與 maintenance（重抓舊資料）共用
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { THUMBNAIL_BUCKET } from './thumbnail.ts';

export function thumbnailStore(client: SupabaseClient) {
  return async (path: string, bytes: Uint8Array, contentType: string): Promise<string> => {
    const bucket = client.storage.from(THUMBNAIL_BUCKET);
    const { error } = await bucket.upload(path, bytes, { contentType, upsert: true, cacheControl: '31536000' });
    if (error) throw new Error('store_thumbnail');
    // 本機的 SUPABASE_URL 是 Docker 內部的 kong:8000，瀏覽器連不到，換成本機對外的位址；雲端是公開網址，不受影響
    return bucket.getPublicUrl(path).data.publicUrl.replace(/^http:\/\/kong:8000\//, 'http://127.0.0.1:54321/');
  };
}

// 呼叫 upsert_ancestor：link 與 maintenance 共用
export async function upsertAncestorWith(client: SupabaseClient, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc('upsert_ancestor', args);
  if (error) {
    console.error('link: upsert_ancestor failed', error.code);
    throw new Error('upsert_ancestor');
  }
  return data;
}
