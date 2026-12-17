import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp, tab } from './ui.ts';

const historyLength = (page: Page) => page.evaluate(() => window.history.length);
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** 一個看得到很多張朋友紀錄卡片的帳號 */
async function openLongFeed(page: Page) {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  for (let i = 1; i <= 8; i += 1) publishCook(mei, `第${i}道菜`, { photoCount: 1 });
  await loginToApp(page, an);
  await expect(page.getByRole('article')).toHaveCount(8);
}

async function scrollTo(page: Page, y: number) {
  // 往下捲會收起分頁列：往上捲一點讓它出現。兩次捲動要隔開畫格，不然會被當成只往下捲
  await page.evaluate(async (top) => {
    const nextFrame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    window.scrollTo(0, top);
    await nextFrame();
    window.scrollBy(0, -40);
    await nextFrame();
  }, y);
  await expect(page.getByRole('navigation')).not.toHaveAttribute('inert');
  return scrollY(page);
}

test('切分頁再回來，捲動位置還在；切分頁不留瀏覽紀錄', async ({ page }) => {
  await openLongFeed(page);
  const length = await historyLength(page);
  const y = await scrollTo(page, 900);
  expect(y).toBeGreaterThan(500);

  // 第一次進的分頁在最上面
  await tab(page, t('tab.me')).click();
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
  await openLongFeed(page);
  const y = await scrollTo(page, 900);
  await tab(page, t('tab.me')).click();
  await expect(page).toHaveURL(/\/me$/);

  // 模擬快取已經清掉、網路又慢：動態的快取過了保存時間，回來時要重讀
  await page.clock.fastForward('10:00');
  await page.route('**/rest/v1/rpc/feed_page*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await tab(page, t('tab.feed')).click();
  // 快取真的清掉了：先是骨架，還沒有卡片
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByRole('article')).toHaveCount(8);
  await expect.poll(() => scrollY(page)).toBe(y);
});
