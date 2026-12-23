// push 的處理流程（和 Deno.serve 分開，才能單獨測試）。兩種：一則通知（runPush）、每月的時節卡（runSeasonalPush）。
// 向資料庫要這則通知該送什麼、送給哪些裝置（push_prepare）→ 逐台送 → 回報結果（push_report，失效的訂閱由資料庫刪）。
// 紀錄只有數量，不含任何使用者的文字或訂閱的網址。
import { type PushOutcome, type PushTarget, sendPush, type VapidKeys } from '../_shared/webpush.ts';
import { buildMessage, buildSeasonalMessage, type PreparedPush, type PreparedSeasonalPush, type PushMessage, type PushSubscriptionRow } from './messages.ts';

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string } | null }>;

export interface PushDeps {
  rpc: Rpc;
  keys: VapidKeys;
  send?: (target: PushTarget, payload: unknown, keys: VapidKeys) => Promise<PushOutcome>;
}

export interface PushSummary {
  sent: number;
  gone: number;
  failed: number;
  skipped?: 'nothing_to_send';
}

const NOTHING: PushSummary = { sent: 0, gone: 0, failed: 0, skipped: 'nothing_to_send' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function runPush(notificationId: unknown, deps: PushDeps): Promise<PushSummary> {
  if (typeof notificationId !== 'string' || !UUID.test(notificationId)) throw new Error('bad_request');
  const prepared = await deps.rpc('push_prepare', { p_notification_id: notificationId });
  if (prepared.error) throw new Error(`push_prepare:${prepared.error.code ?? 'unknown'}`);
  const p = prepared.data as PreparedPush | null;
  const message = p ? buildMessage(p, notificationId) : null;
  if (!p || !message) return NOTHING;
  return await sendAll(p.subscriptions, message, deps);
}

// 時節卡：同一段內容送給每一個沒關掉的人（push_prepare_seasonal 已經過濾）
export async function runSeasonalPush(cardId: unknown, deps: PushDeps): Promise<PushSummary> {
  if (typeof cardId !== 'string' || !UUID.test(cardId)) throw new Error('bad_request');
  const prepared = await deps.rpc('push_prepare_seasonal', { p_card_id: cardId });
  if (prepared.error) throw new Error(`push_prepare_seasonal:${prepared.error.code ?? 'unknown'}`);
  const p = prepared.data as PreparedSeasonalPush | null;
  if (!p || p.subscriptions.length === 0) return NOTHING;
  return await sendAll(p.subscriptions, buildSeasonalMessage(p, cardId), deps);
}

async function sendAll(subscriptions: PushSubscriptionRow[], message: PushMessage, deps: PushDeps): Promise<PushSummary> {
  const send = deps.send ?? ((t, payload, k) => sendPush(t, payload, k));
  const results = await Promise.all(
    subscriptions.map(async (s) => ({ id: s.id, status: await send({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, message, deps.keys) })),
  );
  const reported = await deps.rpc('push_report', { p_results: results });
  if (reported.error) throw new Error(`push_report:${reported.error.code ?? 'unknown'}`);
  return {
    sent: results.filter((r) => r.status === 'ok').length,
    gone: results.filter((r) => r.status === 'gone').length,
    failed: results.filter((r) => r.status === 'failed').length,
  };
}
