// TanStack Query 的讀取。資料一律即時向雲端讀取，只有上次看過的幾種會暫存在手機（features/shell/lastScreen.ts，04 ADR-02）。
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { newId } from '@zhusha/core';
import { currentUserId, getMyIdentity, getTextLimits, getMySettings, getRetentionDays, updateProfile, updateMySettings, type UserSettings, type UserSettingsPatch } from './account.ts';
import { LinkError, resolveLink } from './links.ts';
import { track } from './track.ts';
import { trackError } from './trackError.ts';
import { getAvatar, peekPhotoUrls, replaceAvatar, signPhotoUrls, type AvatarPhoto } from './photos.ts';

export const queryKeys = {
  settings: ['me', 'settings'] as const,
  identity: ['me', 'identity'] as const,
  avatar: (userId: string) => ['avatar', userId] as const,
  photoUrls: (paths: string[]) => ['photo-urls', ...paths] as const,
};

// 開 App 先讀進快取的設定，這段時間內掛上畫面不再重讀（改設定時有 invalidate）
export const SETTINGS_STALE_MS = 5 * 60_000;

export function useMySettings() {
  return useQuery({ queryKey: queryKeys.settings, queryFn: getMySettings, staleTime: SETTINGS_STALE_MS });
}

// 字數上限：讀回來之前先用預設值，讀失敗也一樣（資料庫另外會擋）
export const DEFAULT_TEXT_LIMITS = { title: 40, subtitle: 20, body: 3000, wish_note: 500, wish_share_text: 500, wish_collection_name: 20, comment: 500 } as const;

export function useTextLimit(key: keyof typeof DEFAULT_TEXT_LIMITS): number {
  const q = useQuery({ queryKey: ['text-limits'], queryFn: getTextLimits, staleTime: Infinity });
  return q.data?.[key] ?? DEFAULT_TEXT_LIMITS[key];
}

export function useMyIdentity() {
  return useQuery({ queryKey: queryKeys.identity, queryFn: getMyIdentity, staleTime: SETTINGS_STALE_MS });
}

// 照片的簽名網址（私有 bucket）。每個 path 的網址各自存在 signPhotoUrls 的快取，在這次開啟 App 期間重複使用，
// 所以不同畫面抓同一張照片的組合不同，也拿到同一個網址（瀏覽器的圖片快取才用得上）。
// 快取裡已經有的網址第一格就給（全部都有就不發請求），沒有的才批次去簽。
export function usePhotoUrls(paths: string[]) {
  return useQuery({
    queryKey: queryKeys.photoUrls(paths),
    queryFn: () => signPhotoUrls(paths),
    enabled: paths.length > 0,
    staleTime: 60 * 60 * 1000,
    initialData: () => {
      const hit = peekPhotoUrls(paths);
      return paths.length > 0 && paths.every((p) => hit[p]) ? hit : undefined;
    },
    placeholderData: () => {
      const hit = peekPhotoUrls(paths);
      return Object.keys(hit).length > 0 ? hit : undefined;
    },
  });
}

// 暱稱（1–20 字）與一句自我介紹（最多 100 字），存進 user_identities
export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { displayName: string; bio: string }) => updateProfile(input),
    onSuccess: (identity) => queryClient.setQueryData(queryKeys.identity, identity),
  });
}

// 大頭貼：回傳縮圖路徑（沒有時是 null）；網址用 usePhotoUrls 另外簽。
// 動態、好友清單這類列表會把每個人的大頭貼路徑跟著資料一起帶來（primeAvatars 放進這裡的快取），
// 頭像就和卡片同時出現；快取沒有的才自己讀，同一瞬間要的人合成一次請求。
// 換大頭貼時有 invalidate，所以新鮮度放寬到 5 分鐘（別人換了，下一次列表重讀就會更新）
export function useAvatar(userId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.avatar(userId ?? ''),
    queryFn: () => getAvatar(userId as string),
    enabled: !!userId,
    staleTime: SETTINGS_STALE_MS,
  });
}

// 把列表帶來的大頭貼路徑（user_id → 路徑；沒有大頭貼是 null）放進每個人的快取
export function primeAvatars(queryClient: QueryClient, paths: Record<string, string | null>): void {
  for (const [userId, path] of Object.entries(paths)) {
    queryClient.setQueryData<AvatarPhoto | null>(queryKeys.avatar(userId), path ? { thumb_path: path } : null);
  }
}

// 換大頭貼：裁好的 400px WebP 傳上去，再由 set_avatar 換掉舊的
export function useSetAvatar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (blob: Blob) => {
      const userId = await currentUserId();
      const id = newId();
      let last: unknown;
      for (let i = 0; i < 3; i++) {
        try {
          await replaceAvatar(userId, id, blob);
          return userId;
        } catch (e) {
          last = e;
          await new Promise((r) => setTimeout(r, 800 * 2 ** i));
        }
      }
      throw last;
    },
    onSuccess: (userId) => queryClient.invalidateQueries({ queryKey: queryKeys.avatar(userId) }),
  });
}

// 刪除後可以復原的天數
export function useRetentionDays() {
  return useQuery({ queryKey: ['retention-days'] as const, queryFn: getRetentionDays, staleTime: 60 * 60 * 1000 });
}

// 個人設定：先更新畫面，失敗再退回
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: UserSettingsPatch) => updateMySettings(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.settings });
      const previous = queryClient.getQueryData<UserSettings>(queryKeys.settings);
      if (previous) queryClient.setQueryData(queryKeys.settings, { ...previous, ...patch });
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(queryKeys.settings, ctx.previous);
    },
    onSuccess: (_data, patch) => {
      // 動態的排序在資料庫算：換了之後動態整份重新載入（跟離開設定頁的時機無關）
      if (patch.feed_order) void queryClient.resetQueries({ queryKey: ['published-cooks', 'feed'] });
      // 「可能認識的人」在資料庫判斷；歡迎卡片的「加好友」提示也跟著開關，所以清單和動態都重讀
      if (patch.suggest_me !== undefined || patch.show_suggestions !== undefined) {
        void queryClient.invalidateQueries({ queryKey: ['friend-suggestions'] });
        void queryClient.resetQueries({ queryKey: ['published-cooks', 'feed'] });
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
  });
}

// 把貼上或分享進來的網址解析成祖先卡片（後端 `link`）
// `where`：貼在哪裡；`shareIn`：這個網址是分享進來的（產品事件只記種類與結果，不記網址）
export function useResolveLink(where: 'cook' | 'wish') {
  return useMutation({
    mutationFn: ({ url }: { url: string; shareIn?: boolean }) => resolveLink(url),
    onSuccess: (a, { shareIn }) => {
      const kind = a.kind as 'video' | 'article' | 'post' | 'link';
      const result = a.fetch_status as 'ok' | 'partial' | 'failed';
      if (shareIn) track('share_in.received', { kind, result });
      else track('link.pasted', { kind, result, where });
      if (result === 'failed') trackError('link_fetch');
    },
    onError: (e) => {
      // 網址不合格是使用者打錯，不算錯誤；其他（連不上、解析失敗）算
      if (!(e instanceof LinkError) || e.code !== 'invalid_url') trackError('link_fetch');
    },
  });
}
