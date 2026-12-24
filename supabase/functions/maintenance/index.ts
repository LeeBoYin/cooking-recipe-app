// maintenance：需要 Storage API 的維護工作（16 第六節）：掃孤兒照片檔（預設；body 帶 { allow_orphans } 是查過之後的一次性清理），
// 以及一次性重抓已經存在的祖先（body 帶 { task: 'refresh_ancestors', after }，手動觸發）。
// 每週的掃描也清回報的截圖（已處理 30 天、帳號刪除、沒送出的）與公開分享頁沒在用的預覽圖，
// 回應多 feedback_removed、share_previews_removed。
// 只有排程（GitHub Actions 每週）呼叫：要帶 MAINTENANCE_TOKEN，不開放給一般使用者。
// 回傳數字給呼叫端寫進錯誤紀錄，不回傳檔名。
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { removeAllStale } from './feedback.ts';
import { chunk, planOrphanRemoval, safeEqual, type StoredFile } from './orphans.ts';
import { refreshPage, type RefreshRow } from './refresh.ts';
import { refreshAncestor, upsertAncestorArgs } from '../link/handle.ts';
import { denoResolver } from '../link/ssrf.ts';
import { thumbnailStore, upsertAncestorWith } from '../link/store.ts';

const BUCKET = 'photos';
const PAGE = 1000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// 逐層列出 bucket 裡所有檔案（資料夾的 id 是 null）
async function listAll(client: SupabaseClient, prefix = ''): Promise<StoredFile[]> {
  const files: StoredFile[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await client.storage.from(BUCKET).list(prefix, { limit: PAGE, offset });
    if (error) throw error;
    for (const item of data) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) files.push(...(await listAll(client, path)));
      else files.push({ path, createdAt: new Date(item.created_at ?? Date.now()) });
    }
    if (data.length < PAGE) break;
  }
  return files;
}

async function referencedPaths(client: SupabaseClient): Promise<Set<string>> {
  const paths = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from('photos')
      .select('storage_path, feed_path, thumb_path')
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw error;
    for (const row of data) {
      paths.add(row.storage_path);
      paths.add(row.feed_path);
      paths.add(row.thumb_path);
    }
    if (data.length < PAGE) break;
  }
  return paths;
}

Deno.serve(async (req) => {
  // 設定時容易多貼到頭尾的空白或換行，兩邊都先去掉
  const token = Deno.env.get('MAINTENANCE_TOKEN')?.trim();
  if (!token) return json({ error: 'not_configured' }, 500);
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '').trim();
  if (!safeEqual(given, token)) return json({ error: 'unauthorized' }, 401);
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'not_configured' }, 500);
  const client = createClient(url, serviceKey, { auth: { persistSession: false } });

  let body: { task?: unknown; after?: unknown; allow_orphans?: unknown } = {};
  try {
    const text = await req.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return json({ error: 'invalid_input' }, 400);
  }
  if (body.task === 'refresh_ancestors') return refreshAncestors(client, typeof body.after === 'string' ? body.after : null);
  if (body.task !== undefined) return json({ error: 'unknown_task' }, 400);
  const allowOrphans = body.allow_orphans;
  if (allowOrphans !== undefined && !(Number.isInteger(allowOrphans) && (allowOrphans as number) > 0)) {
    return json({ error: 'invalid_input' }, 400);
  }

  let stage = 'feedback';
  try {
    const feedbackRemoved = await removeStaleFeedbackShots(client);
    stage = 'share_previews';
    const sharePreviewsRemoved = await removeStaleSharePreviews(client);
    stage = 'list';
    const [files, referenced] = await Promise.all([listAll(client), referencedPaths(client)]);
    const plan = planOrphanRemoval(files, referenced, new Date(), allowOrphans as number | undefined);
    let removed = 0;
    if (!plan.refusedReason) {
      stage = 'remove';
      for (const batch of chunk(plan.orphans, 100)) {
        const { error } = await client.storage.from(BUCKET).remove(batch);
        if (error) throw error;
        removed += batch.length;
      }
    }
    return json({ total: plan.total, orphans: plan.orphans.length, removed, refused: plan.refusedReason ?? null, feedback_removed: feedbackRemoved, share_previews_removed: sharePreviewsRemoved });
  } catch (err) {
    // 呼叫端已經通過通行證驗證，回報是哪一階段、什麼錯誤（資料庫或 Storage 的錯誤訊息，不含檔名與內容）
    const message = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String(err.message) : String(err);
    console.error('maintenance failed', stage, message);
    return json({ error: 'failed', stage, message: message.slice(0, 300) }, 500);
  }
});

// 該刪哪些由資料庫的函式決定，這裡一批一批刪到沒有為止
function removeStaleFiles(client: SupabaseClient, bucket: string, listFunction: string): Promise<number> {
  return removeAllStale({
    async list(limit) {
      const { data, error } = await client.rpc(listFunction, { p_limit: limit });
      if (error) throw error;
      return data as string[];
    },
    async remove(paths) {
      const { data, error } = await client.storage.from(bucket).remove(paths);
      if (error) throw error;
      return data.length;
    },
  });
}

// 公開分享頁的預覽圖：公開中的連結沒在用的（換掉的、停止公開的、帳號刪除的、傳了沒用的）
function removeStaleSharePreviews(client: SupabaseClient): Promise<number> {
  return removeStaleFiles(client, 'share-previews', 'list_stale_share_previews');
}

// 回報的截圖（02 N〈保留〉）：該刪哪些由資料庫決定（已處理 30 天、帳號刪除、沒送出的），這裡只負責刪檔案
async function removeStaleFeedbackShots(client: SupabaseClient): Promise<number> {
  const removed = await removeStaleFiles(client, 'feedback', 'list_stale_feedback_screenshots');
  const { error } = await client.rpc('mark_feedback_screenshots_deleted');
  if (error) throw error;
  return removed;
}

async function refreshAncestors(client: SupabaseClient, after: string | null): Promise<Response> {
  try {
    const result = await refreshPage(
      {
        async list(after, limit) {
          const { data, error } = await client.rpc('list_ancestors_to_refresh', { p_after: after, p_limit: limit });
          if (error) throw error;
          return data as RefreshRow[];
        },
        refresh: (row) =>
          refreshAncestor(row, {
            now: () => Date.now(),
            fetch: (u, init) => fetch(u, init),
            resolve: denoResolver,
            storeThumbnail: thumbnailStore(client),
            upsert: async (i) => (await upsertAncestorWith(client, upsertAncestorArgs(i))) as never,
          }),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      },
      after,
    );
    return json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String(err.message) : String(err);
    console.error('maintenance failed', 'refresh_ancestors', message);
    return json({ error: 'failed', stage: 'refresh_ancestors', message: message.slice(0, 300) }, 500);
  }
}
