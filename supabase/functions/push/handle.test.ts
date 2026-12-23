import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { runPush, runSeasonalPush, type Rpc } from './handle.ts';
import { buildMessage, type PreparedPush } from './messages.ts';

const NID = '0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const keys = { publicKey: 'p', privateKey: 'k', subject: 'https://example.test' };

const prepared = (over: Partial<PreparedPush> = {}): PreparedPush => ({
  type: 'wish_your_cook',
  actor_names: ['小明'],
  actor_count: 1,
  post_id: 'p1',
  post_kind: 'cook',
  post_title: '紅燒肉',
  subscriptions: [
    { id: 's1', endpoint: 'https://a.test/1', p256dh: 'x', auth: 'y' },
    { id: 's2', endpoint: 'https://a.test/2', p256dh: 'x', auth: 'y' },
    { id: 's3', endpoint: 'https://a.test/3', p256dh: 'x', auth: 'y' },
  ],
  ...over,
});

function fakeRpc(data: unknown) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc: Rpc = (fn, args) => {
    calls.push({ fn, args });
    return Promise.resolve({ data: fn.startsWith('push_prepare') ? data : null, error: null });
  };
  return { rpc, calls };
}

Deno.test('文字：和通知中心一樣，且點了去對的地方', () => {
  assertEquals(buildMessage(prepared(), NID), { title: '小明想做你的紅燒肉', body: '', url: '/cook/p1', tag: NID });
  assertEquals(buildMessage(prepared({ type: 'comment', actor_names: ['阿傑', '小華'], actor_count: 3 }), NID)?.title, '阿傑、小華等人在你的紅燒肉留言');
  assertEquals(buildMessage(prepared({ type: 'friend_request', actor_names: [], post_id: null, post_kind: null, post_title: null }), NID), {
    title: '一位朋友想加你好友', body: '', url: '/me#friends', tag: NID,
  });
  assertEquals(buildMessage(prepared({ post_kind: 'wish', post_title: '薑母鴨' }), NID), { title: '小明也想做薑母鴨', body: '', url: '/post/p1', tag: NID });
  assertEquals(buildMessage(prepared({ type: 'unknown' }), NID), null);
});

Deno.test('請朋友來看：文字與點了去哪裡', () => {
  assertEquals(buildMessage(prepared({ type: 'look_invite', actor_names: ['阿美'] }), NID), {
    title: '阿美做了紅燒肉，請你來看看', body: '', url: '/cook/p1', tag: NID,
  });
});

Deno.test('文字：英文的名字、菜名和中文之間有空格', () => {
  assertEquals(buildMessage(prepared({ actor_names: ['Alex Chen'], post_title: 'Pasta' }), NID)?.title, 'Alex Chen 想做你的 Pasta');
  assertEquals(buildMessage(prepared({ type: 'comment', actor_names: ['阿傑', 'Amy'], actor_count: 3 }), NID)?.title, '阿傑、Amy 等人在你的紅燒肉留言');
});

Deno.test('點了去哪裡：和通知中心共用同一套規則', () => {
  const url = (over: Partial<PreparedPush>) => buildMessage(prepared(over), NID)?.url;
  assertEquals(url({ type: 'continued_your_cook', target_cook_id: 'c9' }), '/cook/c9');
  assertEquals(url({ type: 'adopted_your_cook', target_cook_id: 'c9' }), '/cook/c9');
  assertEquals(url({ type: 'continued_your_cook' }), '/cook/p1'); // 舊通知沒有 target_cook_id
  assertEquals(url({ type: 'comment' }), '/cook/p1#comments');
  assertEquals(url({ type: 'comment_reply', post_kind: 'wish' }), '/post/p1#comments');
  assertEquals(url({ type: 'thread_reply' }), '/cook/p1#comments');
  assertEquals(buildMessage(prepared({ type: 'thread_reply', actor_names: ['小明'], actor_count: 1 }), NID)?.title, '小明也在紅燒肉的留言裡回覆了');
  assertEquals(url({ type: 'comment', post_kind: 'member_joined', post_title: null }), '/post/p1#comments');
  assertEquals(url({ type: 'reaction' }), '/cook/p1');
  assertEquals(url({ type: 'reaction', post_kind: 'wish' }), '/post/p1');
});

Deno.test('反應通知的文案；歡迎卡片沒有菜名', () => {
  assertEquals(buildMessage(prepared({ type: 'reaction', actor_names: ['阿傑', '小華'], actor_count: 3 }), NID)?.title, '阿傑、小華等人對你的紅燒肉按了反應');
  assertEquals(buildMessage(prepared({ type: 'reaction', post_kind: 'member_joined', post_title: null }), NID)?.title, '小明對你的歡迎卡片按了反應');
  assertEquals(buildMessage(prepared({ type: 'comment', post_kind: 'member_joined', post_title: null }), NID)?.title, '小明在你的歡迎卡片留言');
});

Deno.test('反應通知帶累積的 emoji：照反應列順序、最多 5 個、全取消退回「按了反應」', () => {
  const title = (kinds: string[] | null | undefined) =>
    buildMessage(prepared({ type: 'reaction', actor_names: ['阿傑'], reaction_kinds: kinds }), NID)?.title;
  assertEquals(title(['warm', 'yummy']), '阿傑對你的紅燒肉按了 😋 🥰');
  assertEquals(title(['yummy', 'want_to_learn', 'amazing', 'fire', 'drooling', 'love']), '阿傑對你的紅燒肉按了 😋 🤤 🤩 👏 ❤️ …');
  assertEquals(title(['not_a_kind']), '阿傑對你的紅燒肉按了反應');
  assertEquals(title([]), '阿傑對你的紅燒肉按了反應');
  assertEquals(title(null), '阿傑對你的紅燒肉按了反應');
  assertEquals(title(undefined), '阿傑對你的紅燒肉按了反應');
  // 其他類型不受影響
  assertEquals(buildMessage(prepared({ type: 'comment', reaction_kinds: ['yummy'] }), NID)?.title, '小明在你的紅燒肉留言');
});

Deno.test('每台裝置都送，結果回報給資料庫', async () => {
  const { rpc, calls } = fakeRpc(prepared());
  const order = ['ok', 'gone', 'failed'] as const;
  let i = 0;
  const summary = await runPush(NID, { rpc, keys, send: () => Promise.resolve(order[i++]) });
  assertEquals(summary, { sent: 1, gone: 1, failed: 1 });
  assertEquals(calls[1], { fn: 'push_report', args: { p_results: [{ id: 's1', status: 'ok' }, { id: 's2', status: 'gone' }, { id: 's3', status: 'failed' }] } });
});

Deno.test('送出去的內容只有文案、暱稱、菜名', async () => {
  const { rpc } = fakeRpc(prepared({ subscriptions: [{ id: 's1', endpoint: 'https://a.test/1', p256dh: 'x', auth: 'y' }] }));
  let payload: unknown;
  await runPush(NID, { rpc, keys, send: (_t, p) => { payload = p; return Promise.resolve('ok'); } });
  assertEquals(Object.keys(payload as object).sort(), ['body', 'tag', 'title', 'url']);
});

Deno.test('沒有該送的：不送、不回報', async () => {
  const { rpc, calls } = fakeRpc(null);
  const summary = await runPush(NID, { rpc, keys, send: () => Promise.reject(new Error('不該送')) });
  assertEquals(summary.skipped, 'nothing_to_send');
  assertEquals(calls.length, 1);
});

Deno.test('通知編號不對就拒絕', async () => {
  const { rpc } = fakeRpc(null);
  await assertRejects(() => runPush('nope', { rpc, keys }), Error, 'bad_request');
  await assertRejects(() => runPush(undefined, { rpc, keys }), Error, 'bad_request');
});

Deno.test('煮啥有狀況（給系統管理員）：列出哪幾件，點了去後台總覽', () => {
  const base = { type: 'system_alert', actor_names: [], actor_count: 0, post_id: null, post_kind: null, post_title: null };
  assertEquals(buildMessage(prepared({ ...base, alert_codes: ['cron_failed', 'backup_stale'] }), NID), {
    title: '煮啥有狀況：排程失敗、備份超過 2 天沒成功',
    body: '',
    url: '/admin',
    tag: NID,
  });
  assertEquals(buildMessage(prepared({ ...base, alert_codes: null }), NID)?.title, '煮啥有狀況要你看一下');
});

Deno.test('時節卡的草稿好了（給系統管理員）：哪個月；程式版本要註明；點了去後台的時節卡', () => {
  const base = { type: 'seasonal_draft', actor_names: [], actor_count: 0, post_id: null, post_kind: null, post_title: null };
  assertEquals(buildMessage(prepared({ ...base, seasonal: { year: 2027, month: 1, source: 'ai' } }), NID), {
    title: '1 月的時節卡草稿好了',
    body: '',
    url: '/admin/seasonal',
    tag: NID,
  });
  assertEquals(buildMessage(prepared({ ...base, seasonal: { year: 2027, month: 1, source: 'template' } }), NID)?.title, '1 月的時節卡草稿好了（程式寫的簡單版本）');
});

Deno.test('時節卡底下的回覆：說是時節卡', () => {
  const m = buildMessage(prepared({ type: 'comment_reply', actor_names: ['小明'], actor_count: 1, post_kind: 'seasonal', post_title: null }), NID);
  assertEquals([m?.title, m?.url], ['小明回覆了你在時節卡的留言', '/post/p1#comments']);
});

Deno.test('每月的時節卡：標題是卡片的標題，送給每一支手機，失效的回報', async () => {
  const sub = (id: string) => ({ id, endpoint: `https://a.test/${id}`, p256dh: 'x', auth: 'y' });
  const { rpc, calls } = fakeRpc({ year: 2027, month: 1, title: '最冷的時候', subscriptions: [sub('s1'), sub('s2')] });
  const payloads: unknown[] = [];
  const summary = await runSeasonalPush(NID, { rpc, keys, send: (t, p) => { payloads.push(p); return Promise.resolve(t.endpoint.endsWith('s2') ? 'gone' : 'ok'); } });
  assertEquals(summary, { sent: 1, gone: 1, failed: 0 });
  assertEquals(payloads[0], { title: '最冷的時候', body: '', url: '/seasonal/2027/1', tag: NID });
  assertEquals(calls.map((c) => c.fn), ['push_prepare_seasonal', 'push_report']);
});

Deno.test('每月的時節卡：還沒發佈、沒有人要收就不送；編號不對就拒絕', async () => {
  for (const data of [null, { year: 2027, month: 1, title: 'x', subscriptions: [] }]) {
    const { rpc, calls } = fakeRpc(data);
    assertEquals((await runSeasonalPush(NID, { rpc, keys })).skipped, 'nothing_to_send');
    assertEquals(calls.length, 1);
  }
  await assertRejects(() => runSeasonalPush('nope', { rpc: fakeRpc(null).rpc, keys }), Error, 'bad_request');
});

Deno.test('回報的回覆：固定一句話，點了去「你的回報」', () => {
  assertEquals(buildMessage(prepared({ type: 'feedback_reply', actor_names: [], post_id: null, post_kind: null, post_title: null, feedback_id: 'f1' }), NID), {
    title: '煮啥回覆了你的回報',
    body: '',
    url: '/feedback/f1',
    tag: NID,
  });
});
