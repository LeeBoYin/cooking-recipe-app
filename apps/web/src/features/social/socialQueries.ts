import type { Query, QueryClient } from '@tanstack/react-query';
import { fillSocial, loadOnePostSocial, loadPostSocial, type PostSocial } from '../../data/social.ts';

export const socialKey = (postId: string) => ['post-social', postId] as const;

export const SOCIAL_STALE_MS = 30_000;

// 一則動態的反應與留言預覽的讀取設定：單張讀取（usePostSocial）與批次放進快取共用同一個 key 與新鮮度。
// 和動態一樣留著：切分頁回來時卡片的高度不變
export function socialQueryOptions(postId: string) {
  return { queryKey: socialKey(postId), queryFn: () => loadOnePostSocial(postId), staleTime: SOCIAL_STALE_MS, gcTime: Infinity };
}

// 動態卡片上的讀取設定：快取由動態每讀一頁時的 primeSocial 更新（回到 App、切回動態時動態自己會重讀並整批放進來），
// 卡片不因為回到 App 或重新掛上就各自再讀一次，否則停在動態超過 30 秒再回來，畫面上每張卡片都會各發一次請求。
// 快取沒有資料時（批次讀失敗）照樣自己讀；按反應、留言後的 invalidate 照舊重讀
export function feedSocialQueryOptions(postId: string) {
  return { ...socialQueryOptions(postId), refetchOnWindowFocus: false, refetchOnMount: false } as const;
}

// 這則的反應快取只掛在動態卡片上（每個 observer 都用 feedSocialQueryOptions）：
// 下拉重新整理或在頂端再點一次分頁時跳過它，交給動態重讀後的 primeSocial 整批更新，
// 否則畫面上每張卡片都會各發一次 post_social。單一動態頁也在看的那則照舊重讀
export function isFeedCardSocial(query: Query): boolean {
  if (query.queryKey[0] !== 'post-social' || query.observers.length === 0) return false;
  return query.observers.every((o) => o.options.refetchOnMount === false && o.options.refetchOnWindowFocus === false);
}

// 一頁動態回來後，用一次 post_social 讀整頁的反應與留言預覽，放進每張卡片原本的快取。
// 卡片掛上時快取已經有資料，不再各自發請求，也不會因為留言預覽晚到而變高。
// 讀的期間剛按過反應、留過言的那則跳過：這一批可能是按之前的結果，那則自己會重讀。
// 讀失敗不擋整頁：不放進去，卡片自己會讀（回 false）；手機上存的舊資料也請卡片重讀
export async function primeSocial(
  queryClient: QueryClient,
  postIds: string[],
  load: (ids: string[]) => Promise<Record<string, PostSocial>> = loadPostSocial,
): Promise<boolean> {
  const ids = [...new Set(postIds)];
  if (ids.length === 0) return true;
  const startedAt = Date.now();
  try {
    const all = fillSocial(ids, await load(ids));
    for (const id of ids) {
      const now = queryClient.getQueryState(socialKey(id));
      if (now && (now.dataUpdatedAt > startedAt || now.fetchStatus === 'fetching')) continue;
      queryClient.setQueryData<PostSocial>(socialKey(id), all[id]);
    }
    return true;
  } catch {
    for (const id of ids) {
      if (queryClient.getQueryState(socialKey(id))?.isInvalidated) void queryClient.invalidateQueries({ queryKey: socialKey(id) });
    }
    return false;
  }
}
