import type { QueryClient } from '@tanstack/react-query';
import { fillSocial, loadOnePostSocial, loadPostSocial, type PostSocial } from '../../data/social.ts';

export const socialKey = (postId: string) => ['post-social', postId] as const;

export const SOCIAL_STALE_MS = 30_000;

// 一則動態的反應與留言預覽的讀取設定：單張讀取（usePostSocial）與批次放進快取共用同一個 key 與新鮮度
export function socialQueryOptions(postId: string) {
  return { queryKey: socialKey(postId), queryFn: () => loadOnePostSocial(postId), staleTime: SOCIAL_STALE_MS };
}

// 一頁動態回來後，用一次 post_social 讀整頁的反應與留言預覽，放進每張卡片原本的快取。
// 卡片掛上時快取已經有資料，不再各自發請求，也不會因為留言預覽晚到而變高。
// 讀失敗不擋整頁：不放進去，卡片自己會讀（回 false）
export async function primeSocial(
  queryClient: QueryClient,
  postIds: string[],
  load: (ids: string[]) => Promise<Record<string, PostSocial>> = loadPostSocial,
): Promise<boolean> {
  const ids = [...new Set(postIds)];
  if (ids.length === 0) return true;
  try {
    const all = fillSocial(ids, await load(ids));
    for (const id of ids) queryClient.setQueryData<PostSocial>(socialKey(id), all[id]);
    return true;
  } catch {
    return false;
  }
}
