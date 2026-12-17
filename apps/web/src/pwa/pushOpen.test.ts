import { describe, expect, it, vi } from 'vitest';
import { PUSH_OPEN_MESSAGE, capturePushOpen, listenPushOpen, parsePushOpen, pushOpenAction, takeColdPushOpen } from './pushOpen.ts';

const ORIGIN = 'https://tsu-siann.today';
const ID = '0193b2c4-5d6e-7f80-9a1b-2c3d4e5f6071';
const message = (over: Record<string, unknown> = {}) => ({ type: PUSH_OPEN_MESSAGE, url: '/cook/a#comments', id: ID, ...over });

describe('點推播的訊息', () => {
  it('讀出要去的頁面與通知 ID', () => {
    expect(parsePushOpen(message(), ORIGIN)).toEqual({ pathname: '/cook/a', hash: '#comments', path: '/cook/a#comments', id: ID });
  });

  it('通知 ID 沒有或格式不對：照樣打開，只是不標已讀', () => {
    expect(parsePushOpen(message({ id: undefined }), ORIGIN)?.id).toBeNull();
    expect(parsePushOpen(message({ id: 'x' }), ORIGIN)?.id).toBeNull();
  });

  it('別的訊息、別的網站不理', () => {
    for (const data of [null, 'x', {}, message({ type: 'other' }), message({ url: 3 }), message({ url: 'https://evil.example/' }), message({ url: '//evil.example/a' })]) {
      expect(parsePushOpen(data, ORIGIN)).toBeNull();
    }
  });

  it('先回覆才交給畫面；不是給它的訊息不回覆；停止之後不再收', () => {
    const target = new EventTarget();
    const order: string[] = [];
    const port = { postMessage: vi.fn(() => void order.push('reply')) };
    const send = (data: unknown) => target.dispatchEvent(Object.assign(new Event('message'), { data, ports: [port] }));
    const stop = listenPushOpen(target, ORIGIN, (o) => void order.push(o.path));
    send(message());
    expect(order).toEqual(['reply', '/cook/a#comments']);
    send({ type: 'other' });
    stop();
    send(message());
    expect(order).toHaveLength(2);
  });

  it('瀏覽器沒有 Service Worker 時什麼都不做', () => {
    expect(() => listenPushOpen(undefined, ORIGIN, () => undefined)()).not.toThrow();
  });
});

describe('要怎麼換頁', () => {
  const open = parsePushOpen(message(), ORIGIN)!;
  it('別的頁面就前往，已經在那一頁就不多推一筆', () => {
    expect(pushOpenAction(open, '/', () => false)).toBe('push');
    expect(pushOpenAction(open, '/cook/a', () => false)).toBe('refresh');
  });
  it('有還沒儲存的內容先問，並告訴判斷的一方是不是同一頁', () => {
    const unsaved = vi.fn(() => true);
    expect(pushOpenAction(open, '/', unsaved)).toBe('ask');
    expect(unsaved).toHaveBeenLastCalledWith({ samePage: false });
    expect(pushOpenAction(open, '/cook/a', unsaved)).toBe('ask');
    expect(unsaved).toHaveBeenLastCalledWith({ samePage: true });
  });
});

describe('重新打開 App', () => {
  it('讀出通知 ID 並從網址清掉，其他參數、hash 與 state 都留著；只給一次', () => {
    const replaceState = vi.fn();
    capturePushOpen({ href: `${ORIGIN}/cook/a?x=1&push=${ID}#comments` }, { state: null, replaceState });
    expect(replaceState).toHaveBeenCalledWith(null, '', '/cook/a?x=1#comments');
    expect(takeColdPushOpen()).toEqual({ pathname: '/cook/a', id: ID });
    expect(takeColdPushOpen()).toBeNull();
  });

  it('不是點推播打開的，不動網址', () => {
    const replaceState = vi.fn();
    capturePushOpen({ href: `${ORIGIN}/cook/a` }, { state: null, replaceState });
    expect(replaceState).not.toHaveBeenCalled();
    expect(takeColdPushOpen()).toBeNull();
  });
});
