import { expect, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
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

// 1×1 的 PNG：內容不重要，App 會照常轉成三種尺寸的 WebP 上傳
export const PHOTO = {
  name: 'dish.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
    'base64',
  ),
};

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
