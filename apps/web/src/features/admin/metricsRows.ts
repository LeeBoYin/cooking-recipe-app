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

// 新手引導：只列實際會發生的（只有安裝那一步能按略過）
export const ONBOARDING_ROWS = [
  step('inviter_cooks.start', 'inviter_cooks', 'start'),
  step('inviter_cooks.complete', 'inviter_cooks', 'complete'),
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
  row('invite_card_shown', 'invite_card.shown'),
  row('invite_created', 'invite.created'),
  row('invite_shared', 'invite.shared'),
  row('prompt_card_shown', 'prompt_card.shown'),
  row('prompt_card_closed', 'prompt_card.closed'),
] as const;
