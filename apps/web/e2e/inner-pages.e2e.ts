// 內頁的程式不在啟動檔裡（features/shell/innerPages.tsx）：背景先下載、還沒到時顯示骨架、下載失敗不影響目前的畫面
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, publishCook } from './db.ts';
import { loginToApp, tab } from './ui.ts';

const BUNDLE = /\/assets\/innerPagesBundle-[^/]+\.js$/;

test('停在動態就會在背景下載；點進內頁直接是內容，不先閃骨架', async ({ page }) => {
  const me = createUser('小安');
  const loaded = page.waitForResponse(BUNDLE);
  await loginToApp(page, me);
  await loaded;
  await expect(page.locator('.skeleton')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  // 設定頁的內容不用等資料：換頁之後任何一刻都不該有骨架
  await page.evaluate(() => {
    const seen = { count: 0 };
    Object.assign(window, { __skeleton: seen });
    new MutationObserver(() => { seen.count += document.querySelectorAll('.skeleton').length; }).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: t('settings.title') }).click();
  await expect(page.getByRole('heading', { name: t('settings.title') })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __skeleton: { count: number } }).__skeleton.count)).toBe(0);
});

test('從內頁直接打開：程式還沒到時有返回與骨架，到了就是內容', async ({ page }) => {
  const me = createUser('小安');
  const cook = publishCook(me, '番茄炒蛋', { body: '少放一點糖' });
  await loginToApp(page, me);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(BUNDLE, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/cook/${cook}`);
  await expect(page.getByRole('button', { name: t('common.back') })).toBeVisible();
  await expect(page.locator('.skeleton').first()).toBeVisible();
  release();
  await expect(page.getByText('少放一點糖')).toBeVisible();
});

test('背景下載失敗：動態照常，點進內頁時再試', async ({ page }) => {
  const me = createUser('小安');
  let tries = 0;
  await page.route(BUNDLE, (route) => (++tries === 1 ? route.abort() : route.continue()));
  await loginToApp(page, me);
  await expect.poll(() => tries).toBe(1);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  await page.getByRole('button', { name: t('settings.title') }).click();
  await expect(page.getByRole('heading', { name: t('settings.title') })).toBeVisible();
});
