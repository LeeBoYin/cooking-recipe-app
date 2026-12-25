// 打開 App 先畫上次的畫面（04 ADR-02）：只把白名單裡的幾種資料存在手機（IndexedDB），最多用 24 小時；
// 換版本、登出、換帳號時清掉。讀不到、壞掉、被瀏覽器擋住都當作沒有，App 照平常的流程讀雲端，不等這裡。
// 放回快取的資料一律標成要重讀，不會被當成新的。草稿、留言全文、通知、朋友的頁面都不存。
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';
import { clear, createStore, del, get, set, type UseStore } from 'idb-keyval';
import type { UserIdentity, UserSettings } from '../../data/account.ts';
import { setLeaveHandler } from '../../data/auth.ts';
import type { MyDish, PublishedCooksPage } from '../../data/cooks.ts';
import { FEED_PAGE_SIZE, type FeedPage } from '../../data/feed.ts';
import { queryKeys } from '../../data/hooks.ts';
import type { AvatarPhoto } from '../../data/photos.ts';
import type { PostSocial } from '../../data/social.ts';
import type { WishCollection } from '../../data/wishCollections.ts';
import type { WishWithAncestor } from '../../data/wishes.ts';
import { isStaleFeed } from '../feed/lastFeed.ts';
import { feedKey } from '../feed/useFeed.ts';
import { socialKey } from '../social/socialQueries.ts';

export const MAX_AGE_MS = 24 * 60 * 60_000;
const SAVE_DELAY_MS = 1000;
const KEY = 'last';

// at：這一份從雲端讀回來的時間，各自算 24 小時
type Part<T> = { at: number; data: T };
export interface LastScreen {
  build: string;
  userId: string;
  // 動態第一頁（卡片上每個人的大頭貼路徑在 page.avatars），與每一則的反應、留言預覽
  feed?: Part<{ page: FeedPage; social: Record<string, PostSocial> }>;
  cooks?: Part<PublishedCooksPage>;
  dishes?: Part<MyDish[]>;
  // 想做頁：全部的想做，與上面那一排清單（一起存，清單才不會晚到把想做往下推）
  wishes?: Part<WishWithAncestor[]>;
  collections?: Part<WishCollection[]>;
  settings?: Part<UserSettings>;
  identity?: Part<UserIdentity>;
  avatar?: Part<AvatarPhoto | null>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const listOf = (v: unknown, key: string) => Array.isArray(v) && v.length > 0 && v.every((x) => isObject(x) && typeof x[key] === 'string');

// 每一種最基本的格式；空的清單不存，沒有內容可以先畫
const VALID: Record<Exclude<keyof LastScreen, 'build' | 'userId'>, (data: unknown, userId: string) => boolean> = {
  feed: (d) => isObject(d) && isObject(d.social) && isObject(d.page) && isObject(d.page.avatars) && listOf(d.page.items, 'postId'),
  cooks: (d) => isObject(d) && Array.isArray(d.items) && d.items.length > 0 && d.items.every((x) => isObject(x) && isObject(x.cook) && Array.isArray(x.photos)),
  dishes: (d) => listOf(d, 'group_key') && (d as { versions: unknown }[]).every((x) => Array.isArray(x.versions)),
  wishes: (d) => listOf(d, 'id') && (d as { companions: unknown }[]).every((x) => isObject(x.companions)),
  collections: (d) => listOf(d, 'id') && (d as { coverWishIds: unknown }[]).every((x) => Array.isArray(x.coverWishIds)),
  // 還沒走完新手引導的不存，免得在別台走完了又先看到引導
  settings: (d, userId) => isObject(d) && d.user_id === userId && !!d.onboarding_completed_at,
  identity: (d, userId) => isObject(d) && d.user_id === userId,
  avatar: (d) => d === null || (isObject(d) && typeof d.thumb_path === 'string'),
};

/** 還能用的部分；換了版本、格式不對、全部過期是 null */
export function usable(raw: unknown, build: string, now: number): LastScreen | null {
  if (!isObject(raw) || raw.build !== build || typeof raw.userId !== 'string') return null;
  const out: Record<string, unknown> = { build, userId: raw.userId };
  let any = false;
  for (const [name, valid] of Object.entries(VALID)) {
    const part = raw[name];
    if (!isObject(part) || typeof part.at !== 'number') continue;
    const age = now - part.at;
    // 時間在未來（手機的時鐘改過）也不用
    if (!(age >= 0 && age < MAX_AGE_MS) || !valid(part.data, raw.userId)) continue;
    out[name] = part;
    any = true;
  }
  return any ? (out as unknown as LastScreen) : null;
}

let client: QueryClient | undefined;
let idb: UseStore | undefined;
const store = () => (idb ??= createStore('zhusha-last-screen', 'last'));

// 目前登入的人；null 是還沒放行或已經離開，這時不存
let userId: string | null = null;
// 手機上存著的那一份；undefined 是還沒讀完
let stored: LastScreen | null | undefined;
let onLoaded: (() => void) | undefined;
// 目前這一份動態第一頁，和它讀回來的時間
let savedPage: { page: FeedPage; at: number } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
// 每清一次加一：清掉之前排的寫入不會再執行
let generation = 0;
// 讀、寫、刪排成一列：清除一定在還在途中的寫入之後做
let queue: Promise<unknown> = Promise.resolve();
const enqueue = (op: () => Promise<unknown>) => (queue = queue.then(op).catch(() => undefined));

/** 全部清掉，也不再存（到下一次登入放行為止） */
export function clearLastScreen(): void {
  generation += 1;
  userId = null;
  stored = null;
  savedPage = undefined;
  onLoaded = undefined;
  clearTimeout(timer);
  timer = undefined;
  void enqueue(() => clear(store()));
}

function read() {
  const mine = generation;
  void enqueue(async () => {
    let found: LastScreen | null = null;
    try {
      const raw = await get<unknown>(KEY, store());
      found = usable(raw, __BUILD_ID__, Date.now());
      // 過期、壞掉、舊版的當場刪掉，不留在手機
      if (!found && raw !== undefined) await del(KEY, store());
      else if (found && Object.keys(found).length < Object.keys(raw as object).length) await set(KEY, found, store());
    } finally {
      if (mine === generation) {
        stored = found;
        onLoaded?.();
        onLoaded = undefined;
      }
    }
  });
}

// 快取裡還沒有的才放，並標成要重讀
function put<T>(key: QueryKey, part: Part<T> | undefined) {
  if (!client || !part || client.getQueryData(key) !== undefined) return;
  client.setQueryData(key, part.data, { updatedAt: part.at });
  void client.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' });
}

/** 登入放行之後：把上次的放進快取。還沒讀完就等讀完再放，這期間照常讀雲端 */
export function placeLastScreen(id: string): void {
  if (userId === id) return;
  userId = id;
  const place = () => {
    if (!client || userId !== id || !stored) return;
    if (stored.userId !== id) {
      clearLastScreen();
      userId = id;
      return;
    }
    const { feed, cooks, dishes, wishes, collections, settings, identity, avatar } = stored;
    put(queryKeys.settings, settings);
    put(queryKeys.identity, identity);
    put(queryKeys.avatar(id), avatar);
    put(['my-dishes'], dishes);
    put(['wishes'], wishes);
    put(['wish-collections'], collections);
    // next 拿掉：重讀完才往下載入。先載下一頁會把第一頁的重讀取消掉
    put(['published-cooks', id], cooks && { at: cooks.at, data: { pages: [{ ...cooks.data, next: null }], pageParams: [null] } });
    if (!feed || client.getQueryData(feedKey(id)) !== undefined) return;
    const { page, social } = feed.data;
    savedPage = undefined;
    for (const [postId, data] of Object.entries(social)) put(socialKey(postId), { at: feed.at, data });
    // 在動態打開時，重讀動態會把大頭貼路徑一起帶回來，不用每個人再讀一次
    const withFeed = window.location.pathname === '/';
    for (const [person, path] of Object.entries(page.avatars)) {
      const photo = path ? { thumb_path: path } : null;
      const key = queryKeys.avatar(person);
      if (!withFeed) put(key, { at: feed.at, data: photo });
      else if (client.getQueryData(key) === undefined) client.setQueryData(key, photo);
    }
    put(feedKey(id), { at: feed.at, data: { pages: [{ ...page, next: null, last: 'shown' }], pageParams: [null] } });
  };
  if (stored === undefined) onLoaded = place;
  else place();
}

function partOf<T>(key: QueryKey): Part<T> | undefined {
  const state = client?.getQueryState<T>(key);
  return state?.data === undefined ? undefined : { at: state.dataUpdatedAt, data: state.data };
}

function feedPart(id: string): LastScreen['feed'] {
  const page = partOf<InfiniteData<FeedPage>>(feedKey(id))?.data.pages[0];
  // 還是上次的：留著原本那一份，時間才不會一直往後延
  if (!client || !page || isStaleFeed(page)) return undefined;
  if (savedPage?.page !== page) savedPage = { page, at: Date.now() };
  const items = page.items.slice(0, FEED_PAGE_SIZE);
  const social: Record<string, PostSocial> = {};
  for (const { postId } of items) {
    const data = client.getQueryData<PostSocial>(socialKey(postId));
    if (data) social[postId] = data;
  }
  return { at: savedPage.at, data: { page: { items, next: null, avatars: page.avatars }, social } };
}

function cooksPart(id: string): LastScreen['cooks'] {
  const part = partOf<InfiniteData<PublishedCooksPage>>(['published-cooks', id]);
  const page = part?.data.pages[0];
  // 照片牆只要標題、日期與照片：心得不存
  return part && page && { at: part.at, data: { items: page.items.map((i) => ({ ...i, cook: { ...i.cook, body: null } })), next: null } };
}

function save() {
  timer = undefined;
  const id = userId;
  if (!id) return;
  const parts = {
    feed: feedPart(id),
    cooks: cooksPart(id),
    dishes: partOf<MyDish[]>(['my-dishes']),
    wishes: partOf<WishWithAncestor[]>(['wishes']),
    collections: partOf<WishCollection[]>(['wish-collections']),
    settings: partOf<UserSettings>(queryKeys.settings),
    identity: partOf<UserIdentity>(queryKeys.identity),
    avatar: partOf<AvatarPhoto | null>(queryKeys.avatar(id)),
  };
  // 快取裡沒有的（還沒進過那一頁、閒置太久清掉了）沿用手機上那一份
  const next = { ...(stored?.userId === id ? stored : {}), build: __BUILD_ID__, userId: id } as Record<string, unknown>;
  for (const [name, part] of Object.entries(parts)) if (part) next[name] = part;
  const ready = usable(next, __BUILD_ID__, Date.now());
  if (!ready) return;
  stored = ready;
  const mine = generation;
  void enqueue(async () => {
    if (mine === generation) await set(KEY, ready, store());
  });
}

const isSaved = ([a, b]: QueryKey) =>
  a === 'me' || a === 'my-dishes' || a === 'wishes' || a === 'wish-collections' || a === 'post-social' || (a === 'avatar' && b === userId) || (a === 'published-cooks' && (b === 'feed' || b === userId));

/** 打開 App 時呼叫一次：馬上開始讀上次的（不等登入狀態），之後白名單的資料有更新就存 */
export function startLastScreen(queryClient: QueryClient): void {
  client = queryClient;
  read();
  queryClient.getQueryCache().subscribe((e) => {
    if (!userId || timer !== undefined || stored === undefined) return;
    if (e.type === 'updated' && e.action.type === 'success' && isSaved(e.query.queryKey)) timer = setTimeout(save, SAVE_DELAY_MS);
  });
  setLeaveHandler((leftAccount) => {
    clearLastScreen();
    // 記憶體裡的快取也清掉：設定、我的菜這些不分帳號的 key，下一個登入的人會看到、也會被存成他的
    if (leftAccount) queryClient.clear();
  });
}
