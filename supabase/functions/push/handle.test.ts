import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { runPush, type Rpc } from './handle.ts';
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
    return Promise.resolve({ data: fn === 'push_prepare' ? data : null, error: null });
  };
  return { rpc, calls };
}

Deno.test('文字：和通知中心一樣，且點了去對的地方', () => {
  assertEquals(buildMessage(prepared(), NID), { title: '煮啥', body: '小明想做你的紅燒肉', url: '/cook/p1', tag: NID });
  assertEquals(buildMessage(prepared({ type: 'comment', actor_names: ['阿傑', '小華'], actor_count: 3 }), NID)?.body, '阿傑、小華等人在你的紅燒肉留言');
  assertEquals(buildMessage(prepared({ type: 'friend_request', actor_names: [], post_id: null, post_kind: null, post_title: null }), NID), {
    title: '煮啥', body: '一位朋友想加你好友', url: '/me#friends', tag: NID,
  });
  assertEquals(buildMessage(prepared({ type: 'wish_your_cook', post_kind: 'wish' }), NID)?.url, '/');
  assertEquals(buildMessage(prepared({ type: 'unknown' }), NID), null);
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
