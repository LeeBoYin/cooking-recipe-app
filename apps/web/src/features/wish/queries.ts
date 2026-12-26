import { queryOptions, useQuery } from '@tanstack/react-query';
import { listCollectionItems, listWishCollections } from '../../data/wishCollections.ts';
import { listWishes, loadWishSourceRef } from '../../data/wishes.ts';

// 自己的想做與清單：每個用到的地方共用同一份快取。
// gcTime：在別的分頁或背景待多久都留著，回到想做馬上有清單，同時照樣重讀（急著找影片時不用等）
export const wishesQueryOptions = queryOptions({ queryKey: ['wishes'], queryFn: () => listWishes(), gcTime: Infinity });
export const wishCollectionsQueryOptions = queryOptions({ queryKey: ['wish-collections'], queryFn: listWishCollections, gcTime: Infinity });
export const collectionItemsQueryOptions = queryOptions({ queryKey: ['wish-collection-items'], queryFn: listCollectionItems, gcTime: Infinity });

// 想做從紀錄收進來的來源（朋友的或自己的）；讀不到那筆紀錄（看不到、已刪除）時是 undefined，不顯示
export function useWishSourceRef(cookId: string | null | undefined) {
  return useQuery({
    queryKey: ['wish-source-cook', cookId],
    queryFn: () => loadWishSourceRef(cookId as string),
    enabled: Boolean(cookId),
  });
}
