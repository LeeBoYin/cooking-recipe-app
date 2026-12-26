import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, publishCook } from './db.ts';
import { loginToApp, meTab, tab } from './ui.ts';

const historyLength = (page: Page) => page.evaluate(() => window.history.length);
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** 一個看得到很多張朋友紀錄卡片的帳號 */
async function openLongFeed(page: Page) {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  // 分散在不同天：同一天的會收成一張卡片
  for (let i = 1; i <= 8; i += 1) publishCook(mei, `第${i}道菜`, { photoCount: 1, daysAgo: 9 - i });
  await loginToApp(page, an);
  await expect(page.getByRole('article')).toHaveCount(8);
}

async function scrollTo(page: Page, y: number) {
  const nav = page.getByRole('navigation');
  // 往下捲會收起分頁列：等它真的收起（App 已經看過這個位置），再往上捲一點讓它出現。
  // 只等畫格不夠：裝了假時鐘時，App 可能還沒處理第一次捲動，兩次就被當成只往下捲
  await page.evaluate((top) => window.scrollTo(0, top), y);
  await expect(nav).toHaveAttribute('inert');
  await page.evaluate(() => window.scrollBy(0, -40));
  await expect(nav).not.toHaveAttribute('inert');
  return scrollY(page);
}

test('切分頁再回來，捲動位置還在；切分頁不留瀏覽紀錄', async ({ page }) => {
  await openLongFeed(page);
  const length = await historyLength(page);
  const y = await scrollTo(page, 900);
  expect(y).toBeGreaterThan(500);

  // 第一次進的分頁在最上面
  await meTab(page).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect.poll(() => scrollY(page)).toBe(0);

  await tab(page, t('tab.feed')).click();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => scrollY(page)).toBe(y);
  await expect(page.getByRole('navigation')).not.toHaveAttribute('inert');

  await tab(page, t('tab.wish')).click();
  await tab(page, t('tab.mine')).click();
  await tab(page, t('tab.feed')).click();
  await expect.poll(() => scrollY(page)).toBe(y);
  expect(await historyLength(page)).toBe(length);

  // 已經在這個分頁再點一次：回到最上面
  await tab(page, t('tab.feed')).click();
  await expect.poll(() => scrollY(page)).toBe(0);
  expect(await historyLength(page)).toBe(length);
});

test('進內頁再返回，還原原本的位置', async ({ page }) => {
  await openLongFeed(page);
  await scrollTo(page, 900);
  const link = page.getByRole('article').filter({ hasText: '第3道菜' }).getByRole('link').filter({ hasText: '第3道菜' });
  await link.scrollIntoViewIfNeeded();
  const y = await scrollY(page);
  await link.click();
  await expect(page.getByRole('heading', { level: 2, name: '第3道菜' })).toBeVisible();
  await page.getByRole('button', { name: t('common.back') }).click();
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(y);
});

test('回到分頁時清單還沒讀回來：等內容長出來再捲到原本的位置', async ({ page }) => {
  // 時間照走、之後可以快轉；要在打開 App 之前裝，快取的清除計時才吃得到
  await page.clock.install();
  const an = createUser('小安');
  for (let i = 1; i <= 30; i += 1) publishCook(an, `拿手菜${i}號`);
  await loginToApp(page, an);
  // 從別的主頁打開：不會先在背景讀好，快取照平常的時間清掉
  await page.goto('/me');
  await tab(page, t('tab.mine')).click();
  await expect(page.getByRole('link', { name: '拿手菜1號', exact: true })).toBeVisible();
  const y = await scrollTo(page, 500);
  expect(y).toBeGreaterThan(200);
  await meTab(page).click();
  await expect(page).toHaveURL(/\/me$/);

  // 模擬快取已經清掉、網路又慢：我的菜的快取過了保存時間，回來時要重讀
  await page.clock.fastForward('10:00');
  await page.route('**/rest/v1/rpc/my_dishes*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await tab(page, t('tab.mine')).click();
  // 快取真的清掉了：清單還沒回來
  await expect(page).toHaveURL(/\/dishes$/);
  await expect(page.getByRole('link', { name: '拿手菜1號', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '拿手菜1號', exact: true })).toHaveCount(1);
  await expect.poll(() => scrollY(page)).toBe(y);
});

test('在別的分頁待很久再回到想做：不用等重讀，馬上停在原本的位置', async ({ page }) => {
  await page.clock.install();
  const an = createUser('小安');
  for (let i = 1; i <= 30; i += 1) addWish(an, `想做${i}號`);
  await loginToApp(page, an);
  await tab(page, t('tab.wish')).click();
  await expect(page.getByText('想做1號', { exact: true })).toBeVisible();
  const y = await scrollTo(page, 900);
  expect(y).toBeGreaterThan(500);
  await meTab(page).click();
  await expect(page).toHaveURL(/\/me$/);

  await page.clock.fastForward('10:00');
  // 想做的重讀一直不回來：畫面靠的是留著的那一份
  await page.route('**/rest/v1/rpc/my_wish_list*', () => undefined);
  await tab(page, t('tab.wish')).click();
  await expect(page.getByText('想做1號', { exact: true })).toHaveCount(1);
  await expect.poll(() => scrollY(page)).toBe(y);
});

test('在別的分頁待很久再回到動態：內容還在，馬上停在原本的位置', async ({ page }) => {
  await page.clock.install();
  await openLongFeed(page);
  const y = await scrollTo(page, 900);
  await meTab(page).click();
  await expect(page).toHaveURL(/\/me$/);

  await page.clock.fastForward('10:00');
  // 動態的重讀一直不回來：畫面靠的是留著的那一份
  await page.route('**/rest/v1/rpc/feed_page*', () => undefined);
  await tab(page, t('tab.feed')).click();
  await expect(page.getByRole('article')).toHaveCount(8);
  await expect.poll(() => scrollY(page)).toBe(y);
});
