// 產品數據裡一列讀哪一個匯總（14 第四節）。segment 空字串是事件的全站次數；
// 有 segment 的是要看屬性的分段列（private.rollup_event_segments）。

export interface MetricRowDef<Id extends string> {
  id: Id;
  metric: string;
  segment: string;
}

function row<Id extends string>(id: Id, event: string, segment = ''): MetricRowDef<Id> {
  return { id, metric: `event:${event}`, segment };
}

const step = <Id extends string>(id: Id, name: string, action: string) => row(id, 'onboarding.step', `step:${name}:${action}`);

// 新手引導：只列實際會發生的（只有加認識的人、安裝這兩步能按略過）
export const ONBOARDING_ROWS = [
  step('inviter_cooks.start', 'inviter_cooks', 'start'),
  step('inviter_cooks.complete', 'inviter_cooks', 'complete'),
  step('find_friends.start', 'find_friends', 'start'),
  step('find_friends.complete', 'find_friends', 'complete'),
  step('find_friends.skip', 'find_friends', 'skip'),
  step('install.start', 'install', 'start'),
  step('install.complete', 'install', 'complete'),
  step('install.skip', 'install', 'skip'),
  step('done.start', 'done', 'start'),
  step('done.complete', 'done', 'complete'),
] as const;

// 功能使用次數：一個動作一列
export const FEATURE_ROWS = [
  row('push_ask', 'push.ask'),
  row('push_enabled', 'push.toggled', 'enabled:true'),
  row('push_open', 'push.open'),
  row('seasonal_shown', 'seasonal.shown'),
  row('seasonal_opened', 'seasonal.opened'),
  row('footprint_shared', 'footprint.shared', 'result:done'),
  row('cook_card_shared', 'cook_card.shared', 'result:done'),
  row('profile_card_shared', 'profile_card.shared', 'result:done'),
  row('invite_card_shown', 'invite_card.shown'),
  row('invite_created', 'invite.created'),
  row('invite_shared', 'invite.shared'),
  row('prompt_card_shown', 'prompt_card.shown'),
  row('prompt_card_closed', 'prompt_card.closed'),
] as const;

// 一個功能一組：從出現、點開到做完
export const FEATURE_GROUPS: readonly { id: 'push' | 'seasonal' | 'invite' | 'image' | 'prompt'; rows: readonly (typeof FEATURE_ROWS)[number]['id'][] }[] = [
  { id: 'push', rows: ['push_ask', 'push_enabled', 'push_open'] },
  { id: 'seasonal', rows: ['seasonal_shown', 'seasonal_opened'] },
  { id: 'invite', rows: ['invite_card_shown', 'invite_created', 'invite_shared'] },
  { id: 'image', rows: ['footprint_shared', 'cook_card_shared', 'profile_card_shared'] },
  { id: 'prompt', rows: ['prompt_card_shown', 'prompt_card_closed'] },
];

export const SITE_METRICS = [
  'users_registered',
  'cook_authors_ratio',
  'cooks_published',
  'wishes_added',
  'continue_cooks',
  'adopt_cooks',
  'friendships_accepted',
  'comments',
  'reactions',
  'ai_cost_usd',
] as const;

// 菜名怎麼對到一道菜（14〈AI 整理〉）
export const DISH_MATCH = {
  cooks: ['cooks_dish_exact', 'cooks_dish_suffix', 'cooks_dish_ai', 'cooks_dish_admin', 'cooks_dish_none'],
  wishes: ['wishes_dish_exact', 'wishes_dish_suffix', 'wishes_dish_other', 'wishes_dish_none'],
} as const;

// 漏斗：發紀錄、想做（新手引導要分步驟，用 ONBOARDING_ROWS）
export const FUNNELS = [
  { id: 'cook', events: ['cook.start', 'cook.photos_picked', 'cook.publish'] },
  { id: 'wish', events: ['wish.add', 'wish.marked_done', 'wish.cooked'] },
] as const;
