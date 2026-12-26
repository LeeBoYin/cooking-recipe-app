// 產品事件的白名單（14 第三節）：事件名稱、每個事件允許的屬性與值，只寫在這一份。
// 前端用型別擋下送錯的事件，`track` 函式用 `validateEvent` 在執行期再檢查一次。
// 屬性只能是列舉、整數或布林，不能是自由文字——不記任何內容。
// 新增事件或屬性時，要同時更新 14 的事件清單，和資料庫的 `private.product_event_names()`（有測試比對）。

import { REACTION_KINDS } from '../reactions/kinds.ts';
import { cleanBuildId, validatePerfSamples, type PerfSample } from './perf.ts';

// 畫面清單：`screen` 只能是這些代碼，由路由表對應（apps/web 的 trackScreen）
export const TRACK_SCREENS = [
  'home', // 動態
  'mine', // 我的菜
  'wishes', // 想做
  'wish_collection', // 想做的清單頁
  'wish_collections', // 想做的清單列表
  'person', // 朋友的頁面
  'me', // 我
  'settings',
  'trash',
  'drafts',
  'friends', // 好友、邀請朋友、好友代號、封鎖清單
  'notifications', // 通知中心
  'record', // 發一筆紀錄（選照片與寫內容）
  'cook', // 一筆紀錄
  'history', // 成長紀錄
  'seasonal', // 時節卡的內頁
  'share', // 分享進來
  'footprint', // 拼一張
  'cook_card', // 做成圖卡
  'profile_card', // 個人圖卡
  'feedback', // 回報問題與你的回報
  'onboarding',
  'other',
] as const;
export type TrackScreen = (typeof TRACK_SCREENS)[number];

export const TRACK_PLATFORMS = ['ios', 'android', 'desktop'] as const;
export type TrackPlatform = (typeof TRACK_PLATFORMS)[number];

type EnumProp = { readonly kind: 'enum'; readonly values: readonly string[]; readonly optional?: true };
type IntProp = { readonly kind: 'int'; readonly max: number; readonly optional?: true };
type BoolProp = { readonly kind: 'bool' };
type PropSpec = EnumProp | IntProp | BoolProp;

const e = <const V extends readonly string[]>(values: V) => ({ kind: 'enum', values }) as const;
const i = (max: number) => ({ kind: 'int', max }) as const;
const b = { kind: 'bool' } as const;

// `entry`：發紀錄從哪裡開始（plus＝＋面板、wish＝想做的「我做了」、friend_cook＝朋友的紀錄的「我也做了」、
// dish_page＝一道菜或版本的「又做了一次」、share_in＝分享進來）
const COOK_ENTRIES = ['plus', 'wish', 'friend_cook', 'dish_page', 'share_in'] as const;
const LINK_KINDS = ['video', 'article', 'post', 'link'] as const;
const LINK_RESULTS = ['ok', 'partial', 'failed'] as const;
const CARD_SIZES = ['post', 'story'] as const;
const CARD_RESULTS = ['shared', 'cancelled', 'downloaded'] as const;

// 每個事件的屬性：宣告的屬性一律必填（標 optional 的可以不帶）、不能多給
export const TRACK_EVENTS = {
  'app.open': {},
  'screen.view': {},
  // 發紀錄（14：發紀錄）。`entry` 是從哪裡開始的
  'cook.start': { entry: e(COOK_ENTRIES) },
  'cook.photos_picked': { picked: i(11), cancelled: b },
  'cook.publish': {
    entry: e(COOK_ENTRIES),
    photoCount: i(10),
    hasBody: b,
    bodyLength: e(['none', 'short', 'long']), // 分界 50 字
    sourceContinue: b,
    sourceAdopt: b,
    sourceAncestor: b,
    visibility: e(['friends', 'private']),
    distanceSet: b,
    newVersion: b,
    // 舊版 App 不帶
    moment: { ...e(['none', 'wish_done', 'continued', 'first_continue', 'second_time']), optional: true },
    lookInvites: { ...i(50), optional: true },
  },
  'cook.abandon': { step: e(['photos', 'write']) },
  'cook.draft_saved': {},
  'cook.draft_published': {},
  // 紀錄：只記改了哪一類
  'cook.edited': { field: e(['body', 'title', 'links', 'date', 'photos']) },
  'cook.starred': {},
  'cook.deleted': {},
  'cook.restored': {},
  'version.branched': {},
  // 參考連結：不記網址
  'link.pasted': { kind: e(LINK_KINDS), result: e(LINK_RESULTS), where: e(['cook', 'wish']) },
  'share_in.received': { kind: e(LINK_KINDS), result: e(LINK_RESULTS) },
  // 想做
  'wish.add': { entry: e(['friend_cook', 'friend_wish', 'dish_page', 'share_in', 'link', 'manual']), shared: b },
  'wish.cooked': {},
  // 先標成做過了（還沒寫紀錄）
  'wish.marked_done': {},
  'wish.deleted': {},
  // 想做的清單（14：想做的清單）。不記清單名稱
  'wish_collection.created': { entry: e(['header', 'wish_panel', 'add_to_sheet']) },
  'wish_collection.deleted': {},
  'wish_collection.items_changed': { entry: e(['wish_panel', 'add_to_sheet', 'picker', 'remove']), added: i(200), removed: i(200) },
  // 好友：只記操作。`friend.added` 在送出好友邀請（或對方已經邀請過我、直接成為好友）時記；via＝怎麼加的
  // （invite＝邀請連結、friend_code＝好友代號、suggestion＝可能認識的人、welcome_card＝歡迎卡片、person＝個人小卡、feed_card＝動態的推薦小卡、onboarding＝新手引導）
  'friend.added': { via: e(['invite', 'friend_code', 'suggestion', 'welcome_card', 'person', 'feed_card', 'onboarding']) },
  'friend.muted': {},
  'friend.removed': {},
  'friend.blocked': {},
  // 「可能認識的人」按 ×；新朋友自己拿掉歡迎卡片
  'friend.suggestion_dismissed': {},
  'welcome.hidden': {},
  // 邀請朋友：產生邀請連結；複製或用系統分享傳出邀請連結（channel：copy、share）
  'invite.created': {},
  'invite.shared': { channel: e(['copy', 'share']) },
  // 動態的邀請朋友卡片：出現（first＝是不是第一次）、收起（action：按了邀請好友或我知道了）
  // 動態的推薦小卡：出現；看全部或先不要
  'suggestion_card.shown': {},
  'suggestion_card.closed': { action: e(['all', 'dismiss']) },
  'invite_card.shown': { first: b },
  'invite_card.closed': { action: e(['invite', 'dismiss']) },
  'prompt_card.shown': { kind: e(['install', 'push']) },
  'prompt_card.closed': { kind: e(['install', 'push']), action: e(['open', 'dismiss', 'expired']) },
  // 動態的近況卡片：出現、點照片進紀錄。不記內容
  'feed_recap.shown': {},
  'feed_recap.opened': {},
  // 料理足跡與紀錄圖卡按「分享」（14 圖）：shared＝系統分享選單送出、cancelled＝關掉、downloaded＝改成下載。不記菜名與張數。
  // recent、timeline 是舊版 App 送的
  'footprint.shared': {
    range: e(['all', 'year', 'month', 'week', 'recent']),
    layout: e(['mosaic', 'days', 'grid', 'timeline']),
    size: e(CARD_SIZES),
    result: e(CARD_RESULTS),
  },
  'cook_card.shared': { size: e(CARD_SIZES), result: e(CARD_RESULTS), withBody: b },
  // 個人圖卡：style 是哪一款（code 是名片）。不記代號、菜名與張數
  'profile_card.shared': { style: e(['photos', 'code', 'menu', 'art', 'words']), size: e(CARD_SIZES), result: e(CARD_RESULTS) },
  // 互動：反應（按或取消）、留言、作者或留言的人刪留言；不記內容。`target` 是哪一種動態
  'social.reaction': { target: e(['cook', 'wish', 'welcome']), kind: e(REACTION_KINDS), added: b },
  'social.comment': { target: e(['cook', 'wish', 'welcome']), reply: b },
  'social.comment_deleted': { by: e(['commenter', 'post_author']) },
  // 點「N 人按了」打開誰按了的面板
  // of：在動態（post）還是在留言（comment）打開
  'social.reactors_opened': { target: e(['cook', 'wish', 'welcome']), of: e(['post', 'comment']) },
  // 按或取消留言的愛心；reply：按的是不是回覆
  'social.comment_reaction': { target: e(['cook', 'wish', 'welcome']), added: b, reply: b },
  // 通知：點開一則通知（記哪一類，不記內容）
  'notification.opened': {
    type: e(['wish_your_cook', 'continued_your_cook', 'adopted_your_cook', 'comment', 'comment_reply', 'thread_reply', 'reaction', 'comment_reaction', 'invitee_joined', 'friend_request', 'look_invite', 'first_share', 'join_request', 'feedback_reply', 'system_alert', 'seasonal_draft']),
  },
  // 推播：說明面板（reason＝什麼時機問的；answer＝好、先不要、還沒安裝所以引導加到主畫面）、
  // 系統權限視窗的結果、設定頁的開關
  'push.ask': { reason: e(['cook_activity', 'wish_shared', 'friend_activity']), answer: e(['accepted', 'declined', 'needs_install', 'dismissed']) },
  'push.permission': { result: e(['granted', 'denied', 'dismissed']) },
  'push.toggled': { enabled: b },
  // 點推播打開 App：落在哪個畫面；start：warm＝App 開著、自己換頁，cold＝重新打開。不記通知 ID
  'push.open': { screen: e(TRACK_SCREENS), start: e(['cold', 'warm']) },
  // 回報問題／給建議送出：類型與幾張截圖，不記文字
  // 公開分享頁（14）：公開一筆、把公開連結傳出去（channel：copy、share）、停止公開。不記是哪一筆；看公開頁的訪客沒登入，不記
  'public_share.enabled': {},
  'public_share.shared': { channel: e(['copy', 'share']) },
  'public_share.stopped': {},
  // 作者處理「想加入」：產生邀請或略過（不記名字）
  'join_request.handled': { action: e(['invite', 'dismiss']) },
  'feedback.sent': { kind: e(['bug', 'idea']), screenshots: i(3) },
  // 動態：看完了（最下面出現「你已經看完朋友最近的分享了」）、點了「有新的分享」
  'feed.end_reached': {},
  'feed.new_loaded': {},
  // 時節卡：卡片出現在動態的畫面上（同一張一天算一次）、從哪裡點進去、看以前的月份。不記是哪個月
  'seasonal.shown': {},
  'seasonal.opened': { entry: e(['feed', 'push']) },
  'seasonal.past_opened': { from: e(['switch', 'all_months']) },
  // 打開食材的介紹；不記是哪一樣
  'seasonal.item_opened': {},
  // 點延伸閱讀；不記是哪一樣、哪一篇
  'seasonal.link_opened': {},
  // 新手引導（步驟代碼：歡迎、安裝、看邀請者的紀錄、加認識的人、收尾）
  'onboarding.step': {
    step: e(['vision', 'install', 'inviter_cooks', 'find_friends', 'done']),
    action: e(['start', 'complete', 'skip']),
  },
  // 設定：只記改了哪一項，不記值
  'settings.changed': { key: e(['default_visibility', 'share_wish_default', 'notify', 'theme', 'analytics', 'feed_order', 'suggest_me', 'show_suggestions']) },
  'error': { kind: e(['photo_upload', 'link_fetch', 'permission', 'network']) },
} as const satisfies Record<string, Record<string, PropSpec>>;

export type TrackEventName = keyof typeof TRACK_EVENTS;
export const TRACK_EVENT_NAMES = Object.keys(TRACK_EVENTS) as TrackEventName[];

type PropValue<P> = P extends { kind: 'enum'; values: readonly (infer V)[] }
  ? V
  : P extends { kind: 'int' }
    ? number
    : P extends { kind: 'bool' }
      ? boolean
      : never;

type OptionalKeys<S> = { [K in keyof S]: S[K] extends { optional: true } ? K : never }[keyof S];
export type TrackProps<N extends TrackEventName> = {
  [K in Exclude<keyof (typeof TRACK_EVENTS)[N], OptionalKeys<(typeof TRACK_EVENTS)[N]>>]: PropValue<(typeof TRACK_EVENTS)[N][K]>;
} & { [K in OptionalKeys<(typeof TRACK_EVENTS)[N]>]?: PropValue<(typeof TRACK_EVENTS)[N][K]> };

// 一個事件在線上的樣子（手機 → `track` 函式）
export interface TrackWireEvent {
  name: string;
  sessionId: string;
  screen?: string;
  props?: Record<string, string | number | boolean>;
  at: string; // ISO 8601
}

export interface TrackBatch {
  appVersion: string;
  platform: TrackPlatform;
  installed: boolean;
  events: TrackWireEvent[];
  // 載入與操作速度（perf.ts）。舊版 App 不帶
  buildId?: string;
  vitals?: PerfSample[];
}

export const TRACK_MAX_BATCH = 50;
export const TRACK_MAX_APP_VERSION_LENGTH = 32;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isTrackEventName(name: unknown): name is TrackEventName {
  return typeof name === 'string' && Object.hasOwn(TRACK_EVENTS, name);
}

function propOk(spec: PropSpec, value: unknown): boolean {
  switch (spec.kind) {
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value);
    case 'int':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= spec.max;
    case 'bool':
      return typeof value === 'boolean';
  }
}

// 通過回傳整理好的事件（只留白名單的欄位），不合格回傳 null。`now` 用來擋掉時間亂填的事件
export function validateEvent(raw: unknown, now: number): TrackWireEvent | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const ev = raw as Record<string, unknown>;
  if (!isTrackEventName(ev.name)) return null;
  if (typeof ev.sessionId !== 'string' || !UUID.test(ev.sessionId)) return null;
  if (ev.screen !== undefined && !(typeof ev.screen === 'string' && (TRACK_SCREENS as readonly string[]).includes(ev.screen))) return null;
  if (typeof ev.at !== 'string') return null;
  const at = Date.parse(ev.at);
  // 不收未來超過 5 分鐘、或超過 24 小時前的事件（手機時間不準，或不是正常送出的）
  if (Number.isNaN(at) || at > now + 5 * 60_000 || at < now - 24 * 3_600_000) return null;

  const spec: Record<string, PropSpec> = TRACK_EVENTS[ev.name];
  const props = ev.props === undefined ? {} : ev.props;
  if (typeof props !== 'object' || props === null || Array.isArray(props)) return null;
  const given = props as Record<string, unknown>;
  const keys = Object.keys(given);
  const declared = Object.keys(spec);
  if (keys.some((k) => !Object.hasOwn(spec, k))) return null;
  for (const key of declared) {
    const s = spec[key];
    if (!s) return null;
    if (!Object.hasOwn(given, key)) {
      if (s.kind !== 'bool' && s.optional) continue;
      return null;
    }
    if (!propOk(s, given[key])) return null;
  }
  const out: TrackWireEvent = { name: ev.name, sessionId: ev.sessionId, at: new Date(at).toISOString() };
  if (ev.screen !== undefined) out.screen = ev.screen as string;
  if (keys.length > 0) out.props = Object.fromEntries(keys.map((k) => [k, given[k] as string | number | boolean]));
  return out;
}

// 整批：回傳通過的事件與被丟掉的數量（超過一批上限的也算丟掉）。整批的欄位不合格回傳 null。
// 量測（vitals、buildId）格式不對只丟掉量測，不算進 dropped，也不影響事件
export function validateBatch(raw: unknown, now: number): { batch: Required<TrackBatch>; dropped: number } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.appVersion !== 'string' || body.appVersion.length === 0 || body.appVersion.length > TRACK_MAX_APP_VERSION_LENGTH) return null;
  if (typeof body.platform !== 'string' || !(TRACK_PLATFORMS as readonly string[]).includes(body.platform)) return null;
  if (typeof body.installed !== 'boolean') return null;
  if (!Array.isArray(body.events)) return null;
  const events: TrackWireEvent[] = [];
  let dropped = Math.max(0, body.events.length - TRACK_MAX_BATCH);
  for (const raw of body.events.slice(0, TRACK_MAX_BATCH)) {
    const ev = validateEvent(raw, now);
    if (ev) events.push(ev);
    else dropped += 1;
  }
  return {
    batch: {
      appVersion: body.appVersion,
      platform: body.platform as TrackPlatform,
      installed: body.installed,
      events,
      buildId: cleanBuildId(body.buildId),
      vitals: validatePerfSamples(body.vitals),
    },
    dropped,
  };
}
