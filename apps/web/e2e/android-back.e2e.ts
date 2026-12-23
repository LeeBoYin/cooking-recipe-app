import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, publishCook } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// Android 的返回（ui/backLayers.ts）。Playwright 按不到系統的返回鍵：記下 App 開的 CloseWatcher，
// 用瀏覽器的 requestClose() 關掉目前那一個，走的是和返回鍵同一條路。
declare class NativeWatcher extends EventTarget {
  requestClose(): void;
  destroy(): void;
}
type Win = { closeWatchers?: Set<{ requestClose: () => void }>; CloseWatcher: new () => NativeWatcher };

const recordWatchers = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Win;
    const alive = (w.closeWatchers = new Set());
    w.CloseWatcher = class extends w.CloseWatcher {
      constructor() {
        super();
        alive.add(this);
        this.addEventListener('close', () => alive.delete(this));
      }
      override destroy() {
        alive.delete(this);
        super.destroy();
      }
    };
  });

const watching = (page: Page) => page.evaluate(() => (window as unknown as Win).closeWatchers?.size ?? 0);
/** 按一次返回；沒有人接（會離開 App）就失敗 */
async function back(page: Page) {
  await expect.poll(() => watching(page)).toBe(1);
  await page.evaluate(() => [...((window as unknown as Win).closeWatchers ?? [])][0]?.requestClose());
}

test.beforeEach(({ page }) => recordWatchers(page));

test('分頁首頁：先關面板，再回動態，在動態才離開 App', async ({ page }) => {
  await loginToApp(page, createUser('小安'));
  expect(await watching(page)).toBe(0);

  await tab(page, t('tab.wish')).click();
  await expect(page).toHaveURL(/\/wishes$/);
  await page.getByRole('button', { name: t('tab.add'), exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();

  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/wishes$/);

  // 接鍵盤的 Android：Esc 不當成返回
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100); // 沒有事情發生，沒有東西可以等
  await expect(page).toHaveURL(/\/wishes$/);

  await back(page);
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => watching(page)).toBe(0);
});

test('內頁開著面板：只關面板，留在那一頁', async ({ page }) => {
  const me = createUser('小安');
  publishCook(me, '三杯雞');
  await loginToApp(page, me);
  await page.getByText('三杯雞').first().click();
  await page.getByRole('button', { name: t('cook.more') }).click();
  await expect(page.getByRole('dialog')).toBeVisible();

  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/cook\//);
  // 接下來的返回照瀏覽紀錄退，不用 App 接
  await expect.poll(() => watching(page)).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
});

test('從外面直接打開內頁：返回換成動態', async ({ page, context }) => {
  const me = createUser('小安');
  const cook = publishCook(me, '三杯雞');
  await loginToApp(page, me);
  const opened = await context.newPage();
  await recordWatchers(opened);
  await opened.goto(`/cook/${cook}`);
  await expect(opened.getByRole('heading', { level: 2, name: '三杯雞' })).toBeVisible();

  await back(opened);
  await expect(opened).toHaveURL(/\/$/);
  await expect(tab(opened, t('tab.feed'))).toBeVisible();
  await expect.poll(() => watching(opened)).toBe(0);
});

test.describe('不是 Android', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' });

  test('完全不接返回', async ({ page }) => {
    await loginToApp(page, createUser('小安'));
    await tab(page, t('tab.wish')).click();
    await expect(page).toHaveURL(/\/wishes$/);
    await page.getByRole('button', { name: t('tab.add'), exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await watching(page)).toBe(0);
  });
});
