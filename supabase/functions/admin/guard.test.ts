import { assertEquals } from 'jsr:@std/assert@1';
import { jwtClaims, mapDbError, parseRequest, uuidV7 } from './guard.ts';

function jwt(payload: unknown): string {
  const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${enc({ alg: 'none' })}.${enc(payload)}.sig`;
}

Deno.test('jwtClaims：讀出 sub 與 aal', () => {
  assertEquals(jwtClaims(`Bearer ${jwt({ sub: 'u1', aal: 'aal2' })}`)?.aal, 'aal2');
  assertEquals(jwtClaims(`bearer ${jwt({ sub: 'u1' })}`)?.aal, null);
  assertEquals(jwtClaims(null), null);
  assertEquals(jwtClaims('Bearer abc'), null);
  assertEquals(jwtClaims('Bearer a.%%%.c'), null);
});

Deno.test('uuidV7：格式與時間', () => {
  const id = uuidV7(0x0123456789ab);
  assertEquals(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id), true);
  assertEquals(id.startsWith('01234567-89ab-7'), true);
});

const ID = '019a9f00-0000-7000-8000-000000000001';

Deno.test('parseRequest：產生邀請', () => {
  assertEquals(parseRequest({ action: 'create_invite', note: ' hi ' }), {
    ok: true,
    value: { action: 'create_invite', note: 'hi', plan: 'free', befriendInviter: true },
  });
  assertEquals(parseRequest({ action: 'create_invite', plan: 'pro' }).ok, false);
  assertEquals(parseRequest({ action: 'create_invite', note: 'x'.repeat(101) }).ok, false);
  assertEquals(parseRequest({ action: 'create_invite', befriendInviter: 'yes' }).ok, false);
});

Deno.test('parseRequest：其他動作', () => {
  assertEquals(parseRequest({ action: 'list_users' }).ok, true);
  assertEquals(parseRequest({ action: 'revoke_invite', inviteId: 'x' }).ok, false);
  assertEquals(parseRequest({ action: 'revoke_invite', inviteId: ID }).ok, true);
  assertEquals(parseRequest({ action: 'extend_invite', inviteId: ID, days: 61 }).ok, false);
  assertEquals(parseRequest({ action: 'extend_invite', inviteId: ID, days: 7 }).ok, true);
  assertEquals(parseRequest({ action: 'set_user_status', userId: ID, status: 'banned' }).ok, false);
  assertEquals(parseRequest({ action: 'set_user_status', userId: ID, status: 'suspended' }).ok, true);
  assertEquals(parseRequest({ action: 'update_config' }).ok, false);
  assertEquals(parseRequest({ action: 'update_config', maxUsers: 0 }).ok, false);
  assertEquals(parseRequest({ action: 'update_config', maxUsers: 40 }).ok, true);
  assertEquals(parseRequest({ action: 'update_config', inviteQuota: 101 }).ok, false);
  assertEquals(parseRequest({ action: 'update_config', inviteQuota: 0 }).ok, true);
  assertEquals(parseRequest({ action: 'list_audit_logs', limit: 500 }).ok, false);
  assertEquals(parseRequest({ action: 'list_audit_logs', before: 'not a date' }).ok, false);
  assertEquals(parseRequest({ action: 'read_recipes' }).ok, false);
  assertEquals(parseRequest(null).ok, false);
});

Deno.test('mapDbError', () => {
  assertEquals(mapDbError('invite_capacity'), { error: 'invite_capacity', status: 409 });
  assertEquals(mapDbError('boom with private data'), { error: 'server_error', status: 500 });
  assertEquals(mapDbError(undefined), { error: 'server_error', status: 500 });
});

Deno.test('parseRequest：方案與 AI 設定', () => {
  const uid = '019a9f00-0000-7000-8000-0000000000aa';
  assertEquals(parseRequest({ action: 'get_ai_models' }).ok, true);
  assertEquals(parseRequest({ action: 'set_user_plan', userId: uid, plan: 'plus' }).ok, true);
  assertEquals(parseRequest({ action: 'set_user_plan', userId: uid, plan: 'vip' }).ok, false);
  assertEquals(parseRequest({ action: 'set_user_plan', userId: 'x', plan: 'free' }).ok, false);
  assertEquals(parseRequest({ action: 'update_config', aiEnabled: false }).ok, true);
  assertEquals(parseRequest({ action: 'update_config', aiEnabled: 'no' }).ok, false);
  assertEquals(parseRequest({ action: 'update_config', aiMonthlyBudgetUsd: 12.345 }), {
    ok: true,
    value: { action: 'update_config', maxUsers: null, softDeleteRetentionDays: null, aiEnabled: null, aiMonthlyBudgetUsd: 12.35, inviteQuota: null },
  });
  assertEquals(parseRequest({ action: 'update_config', aiMonthlyBudgetUsd: -1 }).ok, false);
  assertEquals(parseRequest({ action: 'update_config', aiMonthlyBudgetUsd: '18' }).ok, false);
});

Deno.test('parseRequest：AI 用量保護', () => {
  assertEquals(parseRequest({ action: 'get_ai_usage' }).ok, true);
  assertEquals(parseRequest({ action: 'get_ai_usage', month: '2026-09' }), { ok: true, value: { action: 'get_ai_usage', month: '2026-09' } });
  assertEquals(parseRequest({ action: 'get_ai_usage', month: '2026-13' }).ok, false);
  assertEquals(parseRequest({ action: 'get_ai_usage', month: '2026-9' }).ok, false);
  assertEquals(parseRequest({ action: 'get_ai_usage', month: 202609 }).ok, false);
  assertEquals(parseRequest({ action: 'get_ai_protection' }).ok, true);
  assertEquals(parseRequest({ action: 'update_ai_protection', protection: { perMinute: 6 } }).ok, true);
  assertEquals(parseRequest({ action: 'update_ai_protection', protection: [] }).ok, false);
  assertEquals(parseRequest({ action: 'update_ai_protection' }).ok, false);
  assertEquals(parseRequest({ action: 'set_user_fair_use', userId: ID, dailyUsd: 3 }), {
    ok: true,
    value: { action: 'set_user_fair_use', userId: ID, dailyUsd: 3, monthlyUsd: null, clear: false },
  });
  assertEquals(parseRequest({ action: 'set_user_fair_use', userId: ID, clear: true }).ok, true);
  assertEquals(parseRequest({ action: 'set_user_fair_use', userId: ID }).ok, false); // 什麼都沒改
  assertEquals(parseRequest({ action: 'set_user_fair_use', userId: ID, dailyUsd: -1 }).ok, false);
  assertEquals(parseRequest({ action: 'set_user_ai_paused', userId: ID, paused: true }).ok, true);
  assertEquals(parseRequest({ action: 'set_user_ai_paused', userId: ID, paused: 'yes' }).ok, false);
  assertEquals(parseRequest({ action: 'list_ai_alerts' }), { ok: true, value: { action: 'list_ai_alerts', status: 'open', limit: 50, before: null } });
  assertEquals(parseRequest({ action: 'list_ai_alerts', status: 'x' }).ok, false);
  assertEquals(parseRequest({ action: 'resolve_ai_alert', alertId: ID, resolution: 'ai_paused' }).ok, true);
  assertEquals(parseRequest({ action: 'resolve_ai_alert', alertId: ID, resolution: 'nope' }).ok, false);
  assertEquals(mapDbError('alert_not_found'), { error: 'alert_not_found', status: 404 });
});

Deno.test('parseRequest：字典審查與產品數據', () => {
  assertEquals(parseRequest({ action: 'get_overview' }), { ok: true, value: { action: 'get_overview' } });
  assertEquals(parseRequest({ action: 'get_product_metrics' }), { ok: true, value: { action: 'get_product_metrics' } });
  assertEquals(parseRequest({ action: 'get_engagement' }), { ok: true, value: { action: 'get_engagement' } });
  assertEquals(parseRequest({ action: 'list_unmatched_dishes' }), { ok: true, value: { action: 'list_unmatched_dishes', status: 'new' } });
  assertEquals(parseRequest({ action: 'list_unmatched_dishes', status: 'bogus' }).ok, false);
  assertEquals(parseRequest({ action: 'review_dish_name', nameKey: '鹹粥', status: 'seen' }).ok, true);
  assertEquals(parseRequest({ action: 'review_dish_name', nameKey: '', status: 'seen' }).ok, false);
  assertEquals(parseRequest({ action: 'review_dish_name', nameKey: '鹹粥', status: 'all' }).ok, false);
  assertEquals(parseRequest({ action: 'list_disputed_dishes' }), { ok: true, value: { action: 'list_disputed_dishes' } });
  assertEquals(parseRequest({ action: 'correct_dish', name: '香菇鹹粥', dishId: 'savory-congee' }), {
    ok: true,
    value: { action: 'correct_dish', name: '香菇鹹粥', dishId: 'savory-congee' },
  });
  assertEquals(parseRequest({ action: 'correct_dish', name: ' ', dishId: 'savory-congee' }).ok, false);
  assertEquals(parseRequest({ action: 'correct_dish', name: '香菇鹹粥' }).ok, false);
  assertEquals(parseRequest({ action: 'correct_dish', name: '香菇鹹粥', dishId: 'x; drop' }).ok, false);
});

Deno.test('回饋收件匣：狀態、分頁與回覆長度', () => {
  const uid = '01890000-0000-7000-8000-000000000001';
  assertEquals(parseRequest({ action: 'list_feedback' }), { ok: true, value: { action: 'list_feedback', status: 'new', before: null, beforeId: null, limit: 30 } });
  assertEquals(parseRequest({ action: 'list_feedback', status: 'all' }).ok, false);
  assertEquals(parseRequest({ action: 'list_feedback', limit: 101 }).ok, false);
  assertEquals(parseRequest({ action: 'resolve_feedback', feedbackId: uid, reply: '  ' }), { ok: true, value: { action: 'resolve_feedback', feedbackId: uid, reply: null } });
  assertEquals(parseRequest({ action: 'resolve_feedback', feedbackId: uid, reply: '字'.repeat(301) }).ok, false);
  assertEquals(parseRequest({ action: 'resolve_feedback', feedbackId: 'x' }).ok, false);
  assertEquals(mapDbError('feedback_handled'), { error: 'feedback_handled', status: 409 });
});

Deno.test('效能：天數、平台、有沒有裝到主畫面', () => {
  assertEquals(parseRequest({ action: 'get_perf' }), { ok: true, value: { action: 'get_perf', days: 7, platform: null, installed: null } });
  assertEquals(parseRequest({ action: 'get_perf', days: 30, platform: 'ios', installed: false }), {
    ok: true,
    value: { action: 'get_perf', days: 30, platform: 'ios', installed: false },
  });
  assertEquals(parseRequest({ action: 'get_perf', days: 90 }).ok, false);
  assertEquals(parseRequest({ action: 'get_perf', platform: 'windows' }).ok, false);
  assertEquals(parseRequest({ action: 'get_perf', installed: 'yes' }).ok, false);
});

Deno.test('錯誤紀錄：天數只有 7 與 30', () => {
  assertEquals(parseRequest({ action: 'mark_errors_seen' }), { ok: true, value: { action: 'mark_errors_seen' } });
  assertEquals(parseRequest({ action: 'list_errors' }), { ok: true, value: { action: 'list_errors', days: 7, criticalOnly: false } });
  assertEquals(parseRequest({ action: 'list_errors', days: 30, criticalOnly: true }), {
    ok: true,
    value: { action: 'list_errors', days: 30, criticalOnly: true },
  });
  assertEquals(parseRequest({ action: 'list_errors', days: 90 }).ok, false);
  assertEquals(parseRequest({ action: 'list_errors', criticalOnly: 'yes' }).ok, false);
});

Deno.test('時節卡：拿掉或放回延伸閱讀', () => {
  const link = '01890000-0000-7000-8000-000000000001';
  assertEquals(parseRequest({ action: 'seasonal_link_set_hidden', linkId: link, hidden: true }), {
    ok: true,
    value: { action: 'seasonal_link_set_hidden', linkId: link, hidden: true },
  });
  assertEquals(parseRequest({ action: 'seasonal_link_set_hidden', linkId: link }).ok, false);
  assertEquals(parseRequest({ action: 'seasonal_link_set_hidden', linkId: 'x', hidden: false }).ok, false);
  assertEquals(mapDbError('seasonal_link_not_found'), { error: 'seasonal_link_not_found', status: 404 });
});

Deno.test('時節卡：標題與短文的長度', () => {
  const card = '01890000-0000-7000-8000-000000000001';
  assertEquals(parseRequest({ action: 'seasonal_cards' }), { ok: true, value: { action: 'seasonal_cards' } });
  assertEquals(parseRequest({ action: 'seasonal_card_update', cardId: card, title: ' 冬至 ', body: ' 吃湯圓 ' }), {
    ok: true,
    value: { action: 'seasonal_card_update', cardId: card, title: '冬至', body: '吃湯圓' },
  });
  assertEquals(parseRequest({ action: 'seasonal_card_update', cardId: card, title: '  ', body: 'x' }).ok, false);
  assertEquals(parseRequest({ action: 'seasonal_card_update', cardId: card, title: '字'.repeat(21), body: 'x' }).ok, false);
  assertEquals(parseRequest({ action: 'seasonal_card_update', cardId: card, title: 'x', body: '字'.repeat(151) }).ok, false);
  assertEquals(mapDbError('seasonal_card_not_found'), { error: 'seasonal_card_not_found', status: 404 });
});
