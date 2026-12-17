// public/push-sw.js 不經過打包，直接讀原始碼、放進假的 Service Worker 環境跑
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUSH_ID_PARAM, parsePushOpen } from './pushOpen.ts';
import source from '../../public/push-sw.js?raw';

const ORIGIN = 'https://tsu-siann.today';
const ID = '0193b2c4-5d6e-7f80-9a1b-2c3d4e5f6071';

type Reply = { postMessage: (data: unknown) => void };
function fakeWindow({ url = `${ORIGIN}/`, replies = true, focus = async () => undefined as unknown, navigate = async () => undefined as unknown } = {}) {
  return {
    url,
    focus: vi.fn(focus),
    navigate: vi.fn(navigate),
    postMessage: vi.fn((_data: unknown, [port]: [Reply]) => {
      if (replies) port.postMessage('ok');
    }),
  };
}
type FakeWindow = ReturnType<typeof fakeWindow>;

async function click(windows: FakeWindow[], { url = '/cook/a#comments' as string | undefined, tag = ID as string | undefined } = {}) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const openWindow = vi.fn(async () => undefined);
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (handlers[type] = fn),
    clients: { matchAll: async () => windows, openWindow },
    registration: {},
  };
  new Function('self', source)(self);
  const close = vi.fn();
  let done: Promise<unknown> = Promise.resolve();
  handlers.notificationclick!({ notification: { close, tag, data: { url } }, waitUntil: (p: Promise<unknown>) => (done = p) });
  await vi.runAllTimersAsync();
  await done;
  expect(close).toHaveBeenCalled();
  return { openWindow };
}

describe('點推播（Service Worker）', () => {
  const COLD = `${ORIGIN}/cook/a?${PUSH_ID_PARAM}=${ID}#comments`;

  beforeEach(() => {
    vi.useFakeTimers();
    // 立刻送達的假通道：真的 MessageChannel 不歸假時鐘管
    vi.stubGlobal('MessageChannel', class {
      port1: { onmessage: ((e: unknown) => void) | null } = { onmessage: null };
      port2: Reply = { postMessage: (data) => this.port1.onmessage?.({ data }) };
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('App 回覆了：叫到前面，不換網址也不開新視窗；訊息是 App 看得懂的格式', async () => {
    const w = fakeWindow();
    const { openWindow } = await click([w]);
    expect(w.focus).toHaveBeenCalled();
    expect(w.navigate).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
    expect(parsePushOpen(w.postMessage.mock.calls[0]![0], ORIGIN)).toMatchObject({ path: '/cook/a#comments', id: ID });
  });

  it('叫不到前面，但 App 回覆了：一樣由 App 換頁', async () => {
    const w = fakeWindow({ focus: async () => Promise.reject(new Error('no')) });
    const { openWindow } = await click([w]);
    expect(w.navigate).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('沒回覆（舊版 App）：換網址，通知 ID 加在網址上', async () => {
    const w = fakeWindow({ replies: false });
    const { openWindow } = await click([w]);
    expect(w.navigate).toHaveBeenCalledWith(COLD);
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('叫到前面一直沒結果也會往下走', async () => {
    const w = fakeWindow({ replies: false, focus: () => new Promise(() => undefined) });
    await click([w]);
    expect(w.navigate).toHaveBeenCalledWith(COLD);
  });

  it('換網址失敗：試下一個視窗，都不行才開新視窗', async () => {
    const fail = async () => Promise.reject(new Error('no'));
    const a = fakeWindow({ replies: false, navigate: fail });
    const b = fakeWindow({ replies: false, navigate: fail });
    const { openWindow } = await click([a, b]);
    expect(b.postMessage).not.toHaveBeenCalled();
    expect(b.navigate).toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith(COLD);
  });

  it('App 沒開：開新視窗；沒有通知 ID 就不加參數', async () => {
    expect((await click([])).openWindow).toHaveBeenCalledWith(COLD);
    expect((await click([], { tag: '', url: '/me#friends' })).openWindow).toHaveBeenCalledWith(`${ORIGIN}/me#friends`);
  });
});
