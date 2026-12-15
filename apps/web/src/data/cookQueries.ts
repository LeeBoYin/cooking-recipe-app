// 一筆紀錄頁讀的查詢：畫面（CookRoute、自己的與朋友的紀錄頁）和「手指按下就先讀」共用同一份，
// queryKey 與 queryFn 才會完全一樣，預讀的資料畫面直接用、不會再發一次。
//
// 一筆紀錄頁分兩組讀，進頁（或手指按下）時同時發出：
//   1. 紀錄（cook）與照片（cook-photos）：畫頂端與照片框要的。
//   2. 其餘（cook-extras）：來源、用了與用在、歷程、接著誰做、作者名字、我也想做／做過了。資料庫一次回傳（cook_page_extras），
//      讀回來之後放進這些內容各自原本的快取（cook-sources、cook-uses、cook-origin、history、identity-name、想做、做過了）。
//      所以畫面裡各個區塊照舊讀自己的 key，更動之後的 invalidate 也照舊，只是進頁時不用一段一段等。
// 兩組都到了才畫整頁（CookRoute），內容不會一段一段往下推。cook-extras 讀失敗不擋畫面：各區塊會自己讀，只是回到一段一段出現。
import { queryOptions, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { getIdentityName } from './account.ts';
import { getCook, getCookPhotos, getCookSources, getCookUses, getVersionHistory } from './cooks.ts';
import { getCookExtras, type CookExtras, type CookOriginInfo } from './cookExtras.ts';
import { getCookMyCooked } from './myCooked.ts';
import { getCookMyWish } from './wishes.ts';

export const cookQueryOptions = (id: string) => queryOptions({ queryKey: ['cook', id], queryFn: () => getCook(id), enabled: id !== '' });

export const cookPhotosQueryOptions = (id: string) =>
  queryOptions({ queryKey: ['cook-photos', id], queryFn: () => getCookPhotos(id), enabled: id !== '' });

export const cookSourcesQueryOptions = (id: string) => queryOptions({ queryKey: ['cook-sources', id], queryFn: () => getCookSources(id) });

export const cookUsesQueryOptions = (id: string) => queryOptions({ queryKey: ['cook-uses', id], queryFn: () => getCookUses(id) });

export const identityNameQueryOptions = (userId: string) =>
  queryOptions({ queryKey: ['identity-name', userId], queryFn: () => getIdentityName(userId) });

export const historyQueryOptions = (versionId: string) =>
  queryOptions({ queryKey: ['history', versionId], queryFn: () => getVersionHistory(versionId), enabled: versionId !== '' });

// 我有沒有對得到的想做（'wishes' 開頭：收進想做、做過了、刪除之後會一起重讀）
export const cookMyWishQueryOptions = (id: string) =>
  queryOptions({ queryKey: ['wishes', 'cook-my-wish', id], queryFn: () => getCookMyWish(id) });

// 我有沒有做過同一道菜（'published-cooks' 開頭：發佈新紀錄後會一起重讀）
export const cookMyCookedQueryOptions = (id: string) =>
  queryOptions({ queryKey: ['published-cooks', 'cook-my-cooked', id], queryFn: () => getCookMyCooked(id) });

// 接著、收下的來源（null 是沒有來源）。平常由 cook-extras 一次放進來；
// 沒放進來時（cook-extras 讀失敗）才用舊的讀法：來源 → 那一筆紀錄 → 作者名字，一段一段讀
async function getCookOriginSteps(cookId: string): Promise<CookOriginInfo | null> {
  const sources = await getCookSources(cookId);
  const o = sources.find((s) => (s.kind === 'continue' || s.kind === 'adopt') && s.source_cook_id);
  if (!o?.source_cook_id) return null;
  const cook = await getCook(o.source_cook_id);
  const name = cook?.user_id ? await getIdentityName(cook.user_id) : null;
  return {
    kind: o.kind === 'adopt' ? 'adopt' : 'continue',
    sourceCookId: o.source_cook_id,
    visible: !!cook && !!name,
    title: cook?.title ?? null,
    authorName: name,
  };
}

export const cookOriginQueryOptions = (id: string) => queryOptions({ queryKey: ['cook-origin', id], queryFn: () => getCookOriginSteps(id) });

// 把一次讀回來的資料放進各區塊自己的快取。
// 讀的途中那個 key 已經有更新的資料（例如剛按了「我也想做」重讀完）就不蓋掉
function seed(queryClient: QueryClient, key: QueryKey, data: unknown, startedAt: number): void {
  const updatedAt = queryClient.getQueryState(key)?.dataUpdatedAt ?? 0;
  if (updatedAt > startedAt) return;
  queryClient.setQueryData(key, data);
}

export function seedCookExtras(queryClient: QueryClient, id: string, extras: CookExtras, startedAt: number): void {
  seed(queryClient, cookSourcesQueryOptions(id).queryKey, extras.sources, startedAt);
  seed(queryClient, cookUsesQueryOptions(id).queryKey, extras.uses, startedAt);
  seed(queryClient, cookOriginQueryOptions(id).queryKey, extras.origin, startedAt);
  seed(queryClient, cookMyWishQueryOptions(id).queryKey, extras.myWish, startedAt);
  seed(queryClient, cookMyCookedQueryOptions(id).queryKey, extras.myCooked, startedAt);
  if (extras.versionId) seed(queryClient, historyQueryOptions(extras.versionId).queryKey, extras.history, startedAt);
  if (extras.authorId && extras.authorName) seed(queryClient, identityNameQueryOptions(extras.authorId).queryKey, extras.authorName, startedAt);
}

// retry: false：讀失敗就讓各區塊自己讀，不為了重試多等一輪才畫頁面
export const cookExtrasQueryOptions = (id: string) =>
  queryOptions({
    queryKey: ['cook-extras', id],
    queryFn: async ({ client }) => {
      const startedAt = Date.now();
      const extras = await getCookExtras(id);
      if (extras) seedCookExtras(client, id, extras, startedAt);
      return extras;
    },
    enabled: id !== '',
    retry: false,
  });

// 點進一筆紀錄之前先讀：紀錄、照片、其餘。
// 用 prefetchQuery：資料還新（全域 staleTime 內）就不發請求，讀到一半的會接著用同一個請求，所以重複按沒有成本；
// 失敗也不報錯，到畫面自己讀時再處理。
export function prefetchCook(queryClient: QueryClient, id: string): void {
  if (id === '') return;
  void queryClient.prefetchQuery(cookQueryOptions(id));
  void queryClient.prefetchQuery(cookPhotosQueryOptions(id));
  void queryClient.prefetchQuery(cookExtrasQueryOptions(id));
}
