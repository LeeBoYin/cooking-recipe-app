import { deflateSync } from 'node:zlib';
import { expect, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import '../src/i18n/inner.ts'; // 測試裡也查得到內頁的文字
import { PASSWORD, type User } from './db.ts';

export async function login(page: Page, user: User) {
  await page.goto('/login');
  await page.getByLabel(t('signIn.email')).fill(user.email);
  await page.getByLabel(t('signIn.password')).fill(PASSWORD);
  await page.getByRole('button', { name: t('signIn.submit'), exact: true }).click();
}

/** 登入並等到底部分頁出現 */
export async function loginToApp(page: Page, user: User) {
  await login(page, user);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
}

export const tab = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true });
// 「我和朋友」：有好友邀請、有人想加入、有可能認識的人時名稱會多讀一句，而且可能在點之前才換，所以只看開頭
export const meTab = (page: Page) => page.getByRole('navigation').getByRole('link', { name: new RegExp(`^${t('tab.me')}`) });

// 1×1 的 PNG：內容不重要，App 會照常轉成三種尺寸的 WebP 上傳
export const PHOTO = {
  name: 'dish.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
    'base64',
  ),
};

/** 指定大小的 PNG（預設純色）：App 會照常轉成 WebP、裁成選的比例；測比例要用到不同方向的照片。
 * split：左半邊與右半邊不同顏色，測裁切露出的是不是對的部位 */
export function photoFile(
  width: number,
  height: number,
  name = `dish-${width}x${height}.png`,
  split?: { left: [number, number, number]; right: [number, number, number] },
) {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 位元深度
  ihdr[9] = 2; // RGB
  const row = split
    ? Buffer.concat([
        Buffer.from([0]),
        ...Array.from({ length: width }, (_, x) => Buffer.from(x < width / 2 ? split.left : split.right)),
      ])
    : Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0xc8)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return { name, mimeType: 'image/png', buffer: png };
}

/** 按下會打開系統照片選擇器的按鈕，一次選好幾張指定的照片 */
export async function pickPhotos(page: Page, open: () => Promise<void>, files: ReturnType<typeof photoFile>[]) {
  const chooser = page.waitForEvent('filechooser');
  await open();
  await (await chooser).setFiles(files);
}

/** 按下會打開系統照片選擇器的按鈕，選一張照片 */
export async function pickPhoto(page: Page, open: () => Promise<void>) {
  const chooser = page.waitForEvent('filechooser');
  await open();
  await (await chooser).setFiles(PHOTO);
}

/** 手機上存的上次的畫面（整個資料庫的內容轉成文字）；沒有是空字串 */
export const onPhone = (page: Page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'zhusha-last-screen')) return '';
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('zhusha-last-screen');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const rows = await new Promise<unknown[]>((resolve) => {
      const all = db.transaction('last').objectStore('last').getAll();
      all.onsuccess = () => resolve(all.result);
    });
    db.close();
    return rows.length ? JSON.stringify(rows) : '';
  });

export type Point = { x: number; y: number };

/** 兩指觸控（Playwright 只有單指，用 CDP 送）：touch(左指, 右指) 把兩指移到新位置，第一次是按下；lift() 一起放開。
 * 瀏覽器會照順序一指一個 pointer 事件，和真機一樣 */
export async function twoFingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  let down = false;
  return {
    touch: async (a: Point, b: Point) => {
      const type = down ? 'touchMove' : 'touchStart';
      down = true;
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ ...a, id: 1 }, { ...b, id: 2 }] });
    },
    lift: async () => {
      down = false;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
  };
}
