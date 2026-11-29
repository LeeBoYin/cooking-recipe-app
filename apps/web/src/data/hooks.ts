// TanStack Query 的讀取。資料一律即時向雲端讀取，不做離線快取（04 ADR-02）。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { newId } from '@zhusha/core';
import { processPhoto } from '../photos/process.ts';
import {
  enqueueEquipmentPhoto,
  flushPendingPhotos,
  getUploadState,
  onPhotoCommitted,
  subscribeUploads,
} from '../photos/uploadQueue.ts';
import { deletePhoto, getAvatar, listEquipmentPhotos, listMyRecipePhotos, listRecipePhotos, replaceAvatar, signPhotoUrls, type Photo } from './photos.ts';
import { listRecipeRevisions, restoreRecipeRevision } from './recipeRevisions.ts';
import { deleteRecipe, getRecipe, getRecipePrivate, listMyDeletedRecipes, listMyRecipes, restoreRecipe, searchMyRecipes, type Recipe } from './recipes.ts';
import { currentUserId, getIdentities, getMyIdentity, getMySettings, updateDisplayName, updateMySettings, type UserSettings, type UserSettingsPatch } from './account.ts';
import { bookmarkAiIdea, bookmarkIdea, linkBookmarkToRecipe, listMyBookmarks, unbookmark } from './bookmarks.ts';
import { getMyDietary, saveMyDietary, type Dietary } from './dietary.ts';
import { getMyHardLimits, getMyTasteProfile, saveTasteProfile } from './taste.ts';
import type { ExpandInput, TasteProfile } from '@zhusha/core';
import { expandSteps } from './ai.ts';
import { listMyKitchens, setCurrentKitchen, updateKitchen, type KitchenPatch } from './kitchens.ts';
import {
  addPantryItems,
  listPantryItems,
  listLastZones,
  applyPantryChanges,
  listRecentlyRemoved,
  removePantryItem,
  restorePantryItem,
  updatePantryItem,
  type NewPantryItem,
  type PantryChanges,
  type PantryItemPatch,
  type StorageZone,
} from './pantry.ts';
import {
  addShoppingItems,
  listShoppingItems,
  stockShoppingItems,
  type NewShoppingItem,
  type ShoppingItem,
} from './shopping.ts';
import {
  addKitchenEquipment,
  deleteKitchenEquipment,
  getKitchenEquipment,
  listKitchenEquipment,
  updateKitchenEquipment,
  type EquipmentPatch,
  type NewEquipment,
} from './equipment.ts';

// 一次最多 100 樣（資料庫函式的上限）
export type StockBatch = { items: { id: string; zone: StorageZone }[]; done: string[] };

export const queryKeys = {
  settings: ['me', 'settings'] as const,
  identity: ['me', 'identity'] as const,
  identityOf: (userId: string) => ['identity', userId] as const,
  kitchens: ['me', 'kitchens'] as const,
  pantry: (kitchenId: string) => ['kitchen', kitchenId, 'pantry'] as const,
  pantryZones: (kitchenId: string) => ['kitchen', kitchenId, 'pantry-zones'] as const,
  pantryRemoved: (kitchenId: string) => ['kitchen', kitchenId, 'pantry', 'removed'] as const,
  shopping: (kitchenId: string) => ['kitchen', kitchenId, 'shopping'] as const,
  equipment: (kitchenId: string) => ['kitchen', kitchenId, 'equipment'] as const,
  equipmentItem: (kitchenId: string, id: string) => ['kitchen', kitchenId, 'equipment', id] as const,
  equipmentPhotos: (kitchenId: string) => ['kitchen', kitchenId, 'photos', 'equipment'] as const,
  myRecipes: (status: string) => ['recipes', 'mine', status] as const,
  myRecipePhotos: ['recipes', 'mine', 'photos'] as const,
  myDeleted: ['recipes', 'deleted'] as const,
  bookmarks: ['bookmarks'] as const,
  recipeSearch: (q: string) => ['recipes', 'search', q] as const,
  recipe: (id: string) => ['recipe', id] as const,
  recipePrivate: (id: string) => ['recipe', id, 'private'] as const,
  recipePhotos: (id: string) => ['recipe', id, 'photos'] as const,
  recipeRevisions: (id: string) => ['recipe', id, 'revisions'] as const,
  avatar: (userId: string) => ['avatar', userId] as const,
  tasteProfile: ['me', 'taste', 'profile'] as const,
  hardLimits: ['me', 'taste', 'hard-limits'] as const,
  dietary: ['me', 'dietary'] as const,
  expand: (input: object) => ['ai', 'expand', input] as const,
  photoUrls: (paths: string[]) => ['photo-urls', ...paths] as const,
};

export function useMySettings() {
  return useQuery({ queryKey: queryKeys.settings, queryFn: getMySettings });
}

export function useMyIdentity() {
  return useQuery({ queryKey: queryKeys.identity, queryFn: getMyIdentity });
}

// 別人（或自己）的顯示名稱；看不到的人回 null
export function useIdentity(userId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.identityOf(userId ?? ''),
    queryFn: async () => (await getIdentities([userId as string]))[0] ?? null,
    enabled: !!userId,
  });
}

export function useMyKitchens() {
  return useQuery({ queryKey: queryKeys.kitchens, queryFn: listMyKitchens });
}

// 切換目前所在的廚房。食材、廚具都跟著換，所以把所有讀取標成過期重讀
export function useSetCurrentKitchen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (kitchenId: string) => setCurrentKitchen(kitchenId),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

// 目前所在的廚房
// 改廚房的名稱、時區、地區（新手引導 ⑥；管理者才改得動，由 RLS 判斷）
export function useUpdateKitchen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { kitchenId: string; patch: KitchenPatch }) => updateKitchen(v.kitchenId, v.patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.kitchens }),
  });
}

export function useCurrentKitchen() {
  const settings = useMySettings();
  const kitchens = useMyKitchens();
  const kitchen = kitchens.data?.find((k) => k.id === settings.data?.current_kitchen_id) ?? kitchens.data?.[0];
  return {
    kitchen,
    isPending: settings.isPending || kitchens.isPending,
    error: settings.error ?? kitchens.error,
  };
}

// 廚房現在有的食材；沒有廚房 ID 時不查
export function usePantryItems(kitchenId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.pantry(kitchenId ?? ''),
    queryFn: () => listPantryItems(kitchenId as string),
    enabled: !!kitchenId,
  });
}

// 最近移除（可復原）
export function useRecentlyRemovedPantry(kitchenId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.pantryRemoved(kitchenId ?? ''),
    queryFn: () => listRecentlyRemoved(kitchenId as string),
    enabled: !!kitchenId,
  });
}

// 每一種食材上次放哪裡，給新增食材頁當預設
export function useLastZones(kitchenId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.pantryZones(kitchenId ?? ''),
    queryFn: () => listLastZones(kitchenId as string),
    enabled: !!kitchenId,
  });
}

// 食材的寫入。成功後把這個廚房的食材（含最近移除、上次放哪裡）全部標成過期重讀
function usePantryMutation<TVars, TResult>(kitchenId: string | undefined, fn: (vars: TVars) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['kitchen', kitchenId ?? ''] }),
  });
}

export function useAddPantryItems(kitchenId: string | undefined) {
  return usePantryMutation(kitchenId, (items: NewPantryItem[]) => addPantryItems(kitchenId as string, items));
}
// 失敗也重讀：要改的食材可能剛被家人移除，重讀後再按一次就會成功
export function useApplyPantryChanges(kitchenId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: PantryChanges) => applyPantryChanges(kitchenId as string, changes),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['kitchen', kitchenId ?? ''] }),
  });
}
export function useRemovePantryItem(kitchenId: string | undefined) {
  return usePantryMutation(kitchenId, (id: string) => removePantryItem(id));
}
export function useRestorePantryItem(kitchenId: string | undefined) {
  return usePantryMutation(kitchenId, (id: string) => restorePantryItem(id));
}
export function useUpdatePantryItem(kitchenId: string | undefined) {
  return usePantryMutation(kitchenId, (v: { id: string; patch: PantryItemPatch }) => updatePantryItem(v.id, v.patch));
}

// 購物清單；沒有廚房 ID 時不查。放在 ['kitchen', id] 底下，食材有變動時一起重讀
export function useShoppingItems(kitchenId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.shopping(kitchenId ?? ''),
    queryFn: () => listShoppingItems(kitchenId as string),
    enabled: !!kitchenId,
  });
}

// 購物清單的寫入都排在同一個佇列：照操作順序送（剛加的馬上刪、刪掉馬上復原，才不會倒過來）
const shoppingQueue = (kitchenId: string | undefined) => `shopping:${kitchenId ?? ''}`;

// 加進清單（食譜頁用；會等寫完）
export function useAddShoppingItems(kitchenId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: shoppingQueue(kitchenId) },
    mutationFn: (items: NewShoppingItem[]) => addShoppingItems(kitchenId as string, items),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.shopping(kitchenId ?? '') }),
  });
}

// 清單上直接做的一次寫入：apply 先改畫面，失敗時 revert 改回來
export type ShoppingWrite = {
  apply: (list: ShoppingItem[]) => ShoppingItem[];
  revert: (list: ShoppingItem[]) => ShoppingItem[];
  run: () => Promise<unknown>;
};

// 最後一筆做完才重讀（失敗也重讀：清單可能剛被家人改過），畫面不會跳回舊的樣子
export function useShoppingWrite(kitchenId: string | undefined, onError: (error: unknown) => void) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.shopping(kitchenId ?? '');
  const mutationKey = ['shopping-write', kitchenId ?? ''];
  const change = (fn: ShoppingWrite['apply']) => queryClient.setQueryData<ShoppingItem[]>(queryKey, (all) => all && fn(all));
  return useMutation({
    mutationKey,
    scope: { id: shoppingQueue(kitchenId) },
    mutationFn: (w: ShoppingWrite) => w.run(),
    onMutate: async (w) => {
      // 先停掉進行中的讀取，舊的結果才不會蓋掉剛改的畫面
      await queryClient.cancelQueries({ queryKey });
      change(w.apply);
    },
    onError: (error, w) => {
      change(w.revert);
      onError(error);
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) return queryClient.invalidateQueries({ queryKey });
    },
  });
}

// 食材一次選好幾樣的動作與復原（可能同時寫食材與購物清單）；排在清單的寫入佇列裡，剛加的馬上復原才不會倒過來。
// onError 掛在這裡：離開食材頁之後按「復原」失敗，一樣會提示
export function usePantryBulk(kitchenId: string | undefined, onError: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: shoppingQueue(kitchenId) },
    mutationFn: (run: () => Promise<void>) => run(),
    onError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['kitchen', kitchenId ?? ''] }),
  });
}

// 買到的放進廚房；排在清單的寫入後面（剛加、剛勾的先寫完）
export function useStockShoppingItems(kitchenId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: shoppingQueue(kitchenId) },
    mutationFn: async (batches: StockBatch[]) => {
      for (const { items, done } of batches) {
        await stockShoppingItems(kitchenId as string, items, done);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['kitchen', kitchenId ?? ''] }),
  });
}

// 廚房的廚具；沒有廚房 ID 時不查
export function useKitchenEquipment(kitchenId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.equipment(kitchenId ?? ''),
    queryFn: () => listKitchenEquipment(kitchenId as string),
    enabled: !!kitchenId,
  });
}

export function useKitchenEquipmentItem(kitchenId: string | undefined, id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.equipmentItem(kitchenId ?? '', id ?? ''),
    queryFn: () => getKitchenEquipment(id as string),
    enabled: !!kitchenId && !!id,
  });
}

// 廚具的寫入。成功後把這個廚房的廚具標成過期重讀
function useEquipmentMutation<TVars, TResult>(kitchenId: string | undefined, fn: (vars: TVars) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.equipment(kitchenId ?? '') }),
  });
}

export function useAddKitchenEquipment(kitchenId: string | undefined) {
  return useEquipmentMutation(kitchenId, (item: NewEquipment) => addKitchenEquipment(kitchenId as string, item));
}
export function useUpdateKitchenEquipment(kitchenId: string | undefined) {
  return useEquipmentMutation(kitchenId, (v: { id: string; patch: EquipmentPatch }) => updateKitchenEquipment(v.id, v.patch));
}
export function useDeleteKitchenEquipment(kitchenId: string | undefined) {
  return useEquipmentMutation(kitchenId, (id: string) => deleteKitchenEquipment(id));
}

// 廚具照片（一件一張）：回傳「廚具 ID → 照片」
export function useEquipmentPhotos(kitchenId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.equipmentPhotos(kitchenId ?? ''),
    queryFn: async () => {
      const rows = await listEquipmentPhotos(kitchenId as string);
      return new Map<string, Photo>(rows.map((p) => [p.owner_id, p]));
    },
    enabled: !!kitchenId,
  });
}

// 照片的簽名網址（私有 bucket）。網址在這次開啟 App 期間重複使用
export function usePhotoUrls(paths: string[]) {
  return useQuery({
    queryKey: queryKeys.photoUrls(paths),
    queryFn: () => signPhotoUrls(paths),
    enabled: paths.length > 0,
    staleTime: 60 * 60 * 1000,
  });
}

// 上傳中的照片（暫存在手機、還沒傳完的）
export function useUploadState() {
  return useSyncExternalStore(subscribeUploads, getUploadState);
}

// 在 App 外殼用一次：打開時續傳沒傳完的照片，傳完後把照片清單標成過期重讀
export function usePhotoSync() {
  const queryClient = useQueryClient();
  useEffect(() => {
    void flushPendingPhotos();
    return onPhotoCommitted((kitchenId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.equipmentPhotos(kitchenId) });
    });
  }, [queryClient]);
}

// 選好一張照片：在手機端壓縮成三種尺寸，放進暫存佇列後背景上傳
export function useSetEquipmentPhoto(kitchenId: string | undefined) {
  return useMutation({
    mutationFn: async (v: { equipmentId: string; file: Blob }) => {
      const photo = await processPhoto(v.file, 'square');
      await enqueueEquipmentPhoto({ id: newId(), kitchenId: kitchenId as string, equipmentId: v.equipmentId, photo });
    },
  });
}

export function useDeletePhoto(kitchenId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (photo: Photo) => deletePhoto(photo),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.equipmentPhotos(kitchenId ?? '') }),
  });
}

// 這篇食譜的私人資料（口述原文）；只有作者讀得到，還沒有就是 null
export function useRecipePrivate(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.recipePrivate(id ?? ''),
    queryFn: () => getRecipePrivate(id as string),
    enabled: !!id,
  });
}

// 一篇食譜；不存在（還沒存過的新草稿）或讀不到時是 null
export function useRecipe(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.recipe(id ?? ''),
    queryFn: () => getRecipe(id as string),
    enabled: !!id,
  });
}

// 食譜上方的照片與步驟照片（依順序）
export function useRecipePhotos(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.recipePhotos(id ?? ''),
    queryFn: () => listRecipePhotos(id as string),
    enabled: !!id,
  });
}

export function useRecipeRevisions(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.recipeRevisions(id ?? ''),
    queryFn: () => listRecipeRevisions(id as string),
    enabled: !!id && enabled,
  });
}

export function useRestoreRecipeRevision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ recipe, version }: { recipe: Recipe; version: number }) => restoreRecipeRevision(recipe, version),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['recipe'] }), queryClient.invalidateQueries({ queryKey: ['recipes'] })]),
  });
}

export function useDeleteRecipe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteRecipe(id),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['recipe'] }), queryClient.invalidateQueries({ queryKey: ['recipes'] })]),
  });
}

export function useRestoreRecipe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => restoreRecipe(id),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['recipe'] }), queryClient.invalidateQueries({ queryKey: ['recipes'] })]),
  });
}

// 我的食譜：已發佈的（時間軸）與草稿
export function useMyRecipes(status: 'published' | 'draft') {
  return useQuery({ queryKey: queryKeys.myRecipes(status), queryFn: () => listMyRecipes(status) });
}

// 自己所有食譜上方的照片（封面與張數、又做了一次的照片）
export function useMyRecipePhotos() {
  return useQuery({
    queryKey: queryKeys.myRecipePhotos,
    queryFn: async () => listMyRecipePhotos(await currentUserId()),
  });
}

export function useMyDeletedRecipes() {
  return useQuery({ queryKey: queryKeys.myDeleted, queryFn: listMyDeletedRecipes });
}

// 關鍵字搜尋（名稱、食材）；空白不查
export function useSearchMyRecipes(query: string) {
  const q = query.trim();
  return useQuery({ queryKey: queryKeys.recipeSearch(q), queryFn: () => searchMyRecipes(q), enabled: q !== '' });
}

// 我的口味地圖與硬限制
export function useMyTasteProfile() {
  return useQuery({ queryKey: queryKeys.tasteProfile, queryFn: getMyTasteProfile });
}

export function useMyHardLimits() {
  return useQuery({ queryKey: queryKeys.hardLimits, queryFn: getMyHardLimits });
}

export function useSaveTasteProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { profile: TasteProfile; cardTitle: string | null; previousContext?: Parameters<typeof saveTasteProfile>[2] }) =>
      saveTasteProfile(v.profile, v.cardTitle, v.previousContext),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.tasteProfile }),
  });
}

// 暱稱：1–20 字，存進 user_identities
export function useUpdateDisplayName() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => updateDisplayName(name),
    onSuccess: (identity) => queryClient.setQueryData(queryKeys.identity, identity),
  });
}

// 大頭貼：回傳照片資料列（沒有時是 null）；網址用 usePhotoUrls 另外簽
export function useAvatar(userId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.avatar(userId ?? ''),
    queryFn: () => getAvatar(userId as string),
    enabled: !!userId,
  });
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

// 飲食限制：存好後，探索用的硬限制也要重讀
export function useMyDietary() {
  return useQuery({ queryKey: queryKeys.dietary, queryFn: getMyDietary });
}

export function useSaveDietary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (value: Dietary) => saveMyDietary(value),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.dietary }),
      queryClient.invalidateQueries({ queryKey: queryKeys.hardLimits }),
    ]),
  });
}

// 個人設定（人份、單位、大廚的語氣、小卡是否關掉）：先更新畫面，失敗再退回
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
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
  });
}

// 我的收藏（大廚的點子）
export function useMyBookmarks() {
  return useQuery({ queryKey: queryKeys.bookmarks, queryFn: listMyBookmarks });
}

export function useBookmarkIdea() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: bookmarkIdea,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.bookmarks }),
  });
}

export function useBookmarkAiIdea() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: bookmarkAiIdea,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.bookmarks }),
  });
}

export function useUnbookmark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: unbookmark,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.bookmarks }),
  });
}

export function useLinkBookmark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { bookmarkId: string; recipeId: string }) => linkBookmarkToRecipe(v.bookmarkId, v.recipeId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.bookmarks }),
  });
}

// 點子抽屜的做法：打開才問後端（已經展開過的後端直接回存下來的）；不自動重試，失敗由畫面的「再試一次」重問
export function useExpandSteps(input: ExpandInput | null) {
  return useQuery({
    queryKey: queryKeys.expand(input ?? {}),
    queryFn: () => expandSteps(input as ExpandInput),
    enabled: input !== null,
    retry: false,
    staleTime: Infinity,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}
