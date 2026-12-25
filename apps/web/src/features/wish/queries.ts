import { queryOptions } from '@tanstack/react-query';
import { listCollectionItems, listWishCollections } from '../../data/wishCollections.ts';
import { listWishes } from '../../data/wishes.ts';

// 自己的想做與清單：每個用到的地方共用同一份快取。
// gcTime：在別的分頁或背景待多久都留著，回到想做馬上有清單，同時照樣重讀（急著找影片時不用等）
export const wishesQueryOptions = queryOptions({ queryKey: ['wishes'], queryFn: () => listWishes(), gcTime: Infinity });
export const wishCollectionsQueryOptions = queryOptions({ queryKey: ['wish-collections'], queryFn: listWishCollections, gcTime: Infinity });
export const collectionItemsQueryOptions = queryOptions({ queryKey: ['wish-collection-items'], queryFn: listCollectionItems, gcTime: Infinity });
