// 一筆紀錄頁讀的查詢：畫面（CookRoute、自己的與朋友的紀錄頁）和「手指按下就先讀」共用同一份，
// queryKey 與 queryFn 才會完全一樣，預讀的資料畫面直接用、不會再發一次。
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { getIdentityName } from './account.ts';
import { getCook, getCookPhotos, getCookSources, getCookUses } from './cooks.ts';

export const cookQueryOptions = (id: string) => queryOptions({ queryKey: ['cook', id], queryFn: () => getCook(id), enabled: id !== '' });

export const cookPhotosQueryOptions = (id: string) =>
  queryOptions({ queryKey: ['cook-photos', id], queryFn: () => getCookPhotos(id), enabled: id !== '' });

export const cookSourcesQueryOptions = (id: string) => queryOptions({ queryKey: ['cook-sources', id], queryFn: () => getCookSources(id) });

export const cookUsesQueryOptions = (id: string) => queryOptions({ queryKey: ['cook-uses', id], queryFn: () => getCookUses(id) });

export const identityNameQueryOptions = (userId: string) =>
  queryOptions({ queryKey: ['identity-name', userId], queryFn: () => getIdentityName(userId) });

// 點進一筆紀錄之前先讀：紀錄、照片、來源、用了，作者是別人時再加作者名字。
// 用 prefetchQuery：資料還新（全域 staleTime 內）就不發請求，讀到一半的會接著用同一個請求，所以重複按沒有成本；
// 失敗也不報錯，到畫面自己讀時再處理。
export function prefetchCook(queryClient: QueryClient, id: string, authorId?: string): void {
  if (id === '') return;
  void queryClient.prefetchQuery(cookQueryOptions(id));
  void queryClient.prefetchQuery(cookPhotosQueryOptions(id));
  void queryClient.prefetchQuery(cookSourcesQueryOptions(id));
  void queryClient.prefetchQuery(cookUsesQueryOptions(id));
  if (authorId) void queryClient.prefetchQuery(identityNameQueryOptions(authorId));
}
