// 公開分享頁的資料存取（02 L〈公開分享頁〉、16 第四、五節）。
// 作者：公開、停止、換預覽圖；訪客：讀公開頁的內容（經 share 函式）、已登入時回到 App。
import { newId } from '@zhusha/core';
import { queryOptions } from '@tanstack/react-query';
import { supabase } from './supabase.ts';

// openExternalBrowser：讓 LINE 用手機的瀏覽器打開，朋友在那裡多半登入著（和邀請連結一樣）
export const publicShareUrl = (origin: string, token: string) => `${origin}/s/${token}?openExternalBrowser=1`;

export interface ShareLink {
  token: string;
  /** 空的＝還沒有自己的預覽圖，貼出去用全站預設的 */
  ogImageId: string | null;
}

/** 這筆紀錄公開中的連結；沒公開回 null。只有作者讀得到 */
export async function getShareLink(cookId: string): Promise<ShareLink | null> {
  const { data, error } = await supabase().from('share_links').select('token, og_image_id').eq('cook_id', cookId).is('revoked_at', null).maybeSingle();
  if (error) throw error;
  return data ? { token: data.token, ogImageId: data.og_image_id } : null;
}

export const shareLinkQueryOptions = (cookId: string) =>
  queryOptions({ queryKey: ['share-link', cookId], queryFn: () => getShareLink(cookId), enabled: cookId !== '' });

/** 已經公開時回同一條 */
export async function enablePublicShare(cookId: string): Promise<ShareLink> {
  const { data, error } = await supabase().rpc('enable_public_share', { p_cook_id: cookId });
  if (error) throw error;
  return { token: data.token, ogImageId: data.og_image_id };
}

export async function stopPublicShare(cookId: string): Promise<void> {
  const { error } = await supabase().rpc('stop_public_share', { p_cook_id: cookId });
  if (error) throw error;
}

/** 傳上預覽圖並記到公開中的連結上 */
export async function uploadSharePreview(cookId: string, userId: string, jpeg: Blob): Promise<void> {
  const imageId = newId();
  const uploaded = await supabase().storage.from('share-previews').upload(`${userId}/${imageId}.jpg`, jpeg, { contentType: 'image/jpeg' });
  if (uploaded.error) throw uploaded.error;
  const { error } = await supabase().rpc('set_share_preview', { p_cook_id: cookId, p_image_id: imageId });
  if (error) throw error;
}

/** 代表照要換了：先把舊的預覽圖拿掉。沒公開的紀錄什麼都不做 */
export async function clearSharePreview(cookId: string): Promise<void> {
  // 產生的型別寫 string，函式收 null（拿掉預覽圖）
  const { error } = await supabase().rpc('set_share_preview', { p_cook_id: cookId, p_image_id: null as unknown as string });
  if (error && error.message !== 'share_not_found') throw error;
}

export interface PublicCook {
  title: string;
  subtitle: string | null;
  cookedOn: string;
  body: string | null;
  authorName: string;
  authorAvatarUrl: string | null;
  photos: { url: string; width: number; height: number }[];
  references: {
    url: string;
    kind: string;
    title: string | null;
    thumbnailUrl: string | null;
    siteName: string | null;
    domain: string;
    embeddable: boolean;
  }[];
  continuesFriend: boolean;
  reactorCount: number;
  commentCount: number;
}

/** 公開頁的內容；連結看不到（停止、刪除、網址不對）回 null，讀不到（網路、伺服器）丟錯誤 */
export async function fetchPublicCook(token: string): Promise<PublicCook | null> {
  const { data, error } = await supabase().functions.invoke('share', { body: { action: 'view', token } });
  if (error) {
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response && context.status === 404) {
      const body = (await context.json().catch(() => null)) as { error?: unknown } | null;
      // 函式自己回的 not_found 才算看不到；函式沒部署之類的 404 當成讀取失敗
      if (body?.error === 'not_found') return null;
    }
    throw error;
  }
  return data as PublicCook;
}

export type JoinResult = 'ok' | 'limited' | 'gone';

/** 訪客留名字（02 L〈想加入〉）；連結已經看不到回 gone，讀不到（網路、伺服器）丟錯誤 */
export async function requestToJoin(token: string, name: string): Promise<JoinResult> {
  const { error } = await supabase().functions.invoke('share', { body: { action: 'join', token, name } });
  if (!error) return 'ok';
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    const body = (await context.json().catch(() => null)) as { error?: unknown } | null;
    if (body?.error === 'limited') return 'limited';
    if (body?.error === 'not_found') return 'gone';
  }
  throw error;
}

// 這支手機送過哪幾條連結：再打開同一頁不再顯示表單
const sentKey = (token: string) => `join-sent:${token}`;
export function hasRequestedToJoin(token: string): boolean {
  try {
    return localStorage.getItem(sentKey(token)) !== null;
  } catch {
    return false;
  }
}
export function rememberJoinRequest(token: string): void {
  try {
    localStorage.setItem(sentKey(token), '1');
  } catch {
    // 存不了就下次再顯示表單，後端同一個名字不會重複
  }
}

/** 已登入的人：看得到這筆紀錄時回紀錄 ID，否則 null */
export async function openShareLink(token: string): Promise<string | null> {
  const { data, error } = await supabase().rpc('open_share_link', { p_token: token });
  if (error) throw error;
  return data ?? null;
}
