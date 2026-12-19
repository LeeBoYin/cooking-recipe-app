import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, feedSeenPost, publishCook, type User } from './db.ts';
import { loginToApp, onPhone, tab } from './ui.ts';

// 底部列 Home 的新動態紅點（02 G〈新動態紅點〉）

const dot = (page: Page) => page.getByTestId('feed-dot');
const card = (page: Page, title: string) => page.getByRole('article').filter({ hasText: title });
const yOf = async (page: Page, title: string) => Math.round((await card(page, title).boundingBox())!.y);
const hint = (page: Page) => page.getByRole('button', { name: t('feed.new') });
const statusRead = (page: Page) => page.waitForResponse((r) => r.url().includes('/rpc/feed_status'));
const feedRead = (page: Page) => page.waitForResponse((r) => r.url().includes('/rpc/feed_page'));
const scrollToCard = (page: Page, title: string) =>
  card(page, title).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 200));

// 阿美有 8 筆舊紀錄的動態，小安打開過一次（起點記下來了）
async function opened(page: Page): Promise<[User, User]> {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  for (let i = 1; i <= 8; i++) publishCook(mei, `第${i}道菜`);
  await page.clock.install();
  await loginToApp(page, an);
  await expect(page.getByRole('article')).toHaveCount(8);
  await expect.poll(() => feedSeenPost(an)).not.toBe('');
  await expect(dot(page)).toHaveCount(0);
  return [mei, an];
}

test('在別的分頁亮紅點：點 Home 停在原位、浮出提示；點提示看到最新卡片才熄', async ({ page }) => {
  const [mei, an] = await opened(page);
  const start = feedSeenPost(an);
  await scrollToCard(page, '第4道菜');
  // 往下捲時底部列會收起：往回捲一點讓它出來
  await expect(page.getByRole('navigation')).toHaveAttribute('inert');
  await page.evaluate(() => window.scrollBy(0, -80));
  await expect(page.getByRole('navigation')).not.toHaveAttribute('inert');
  const y = await yOf(page, '第4道菜');
  await tab(page, t('tab.me')).click();
  await expect(page).toHaveURL(/\/me$/);

  const cookId = publishCook(mei, '剛發佈的菜');
  // 每分鐘查一次；也超過了開 App 那段不重讀的時間
  await page.clock.fastForward('01:05');
  await expect(dot(page)).toBeVisible();

  const reread = feedRead(page);
  await tab(page, t('tab.feedNew')).click();
  await expect(hint(page)).toBeVisible();
  await (await reread).finished();
  await expect(hint(page)).toBeVisible();
  await expect(card(page, '剛發佈的菜')).toHaveCount(0);
  await expect.poll(() => yOf(page, '第4道菜')).toBe(y);
  await page.clock.runFor(2000);
  await expect(dot(page)).toBeVisible();
  expect(feedSeenPost(an)).toBe(start);

  await hint(page).click();
  await expect(card(page, '剛發佈的菜')).toBeVisible();
  await expect(dot(page)).toHaveCount(0);
  await expect.poll(() => feedSeenPost(an)).toBe(cookId);

  // 等手機上存的上次畫面更新好再重新打開
  await page.clock.runFor(2000);
  await expect.poll(() => onPhone(page)).toContain('剛發佈的菜');
  const status = statusRead(page);
  await page.reload();
  await (await status).finished();
  await expect(card(page, '剛發佈的菜')).toBeVisible();
  await expect(dot(page)).toHaveCount(0);
});

test('停在動態頁下方：紅點亮著；捲回最上面但沒點提示不熄', async ({ page }) => {
  const [mei, an] = await opened(page);
  const start = feedSeenPost(an);
  await scrollToCard(page, '第4道菜');
  publishCook(mei, '剛發佈的菜');
  await page.clock.fastForward('01:05');
  await expect(dot(page)).toBeVisible();
  await expect(hint(page)).toBeVisible();

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.clock.runFor(2000);
  await expect(card(page, '剛發佈的菜')).toHaveCount(0);
  await expect(dot(page)).toBeVisible();
  expect(feedSeenPost(an)).toBe(start);
});

test('新卡片載入了、但在畫面外或被面板蓋住：不熄；出現在畫面上才熄', async ({ page }) => {
  const [mei, an] = await opened(page);
  const start = feedSeenPost(an);
  await tab(page, t('tab.me')).click();
  await expect(page).toHaveURL(/\/me$/);
  const cookId = publishCook(mei, '剛發佈的菜');
  // 之後自己發了幾筆：朋友那一張排在畫面下面
  for (let i = 1; i <= 4; i++) publishCook(an, `我的第${i}道`);

  // 重新打開在別的分頁，再進動態：第一次載入就含新卡片，但它不在畫面上
  await page.evaluate(() => indexedDB.deleteDatabase('zhusha-last-screen'));
  await page.reload();
  await expect(dot(page)).toBeVisible();
  await tab(page, t('tab.feedNew')).click();
  await expect(card(page, '剛發佈的菜')).toHaveCount(1);
  await page.clock.runFor(2000);
  await expect(dot(page)).toBeVisible();
  expect(feedSeenPost(an)).toBe(start);

  // 開著「＋」面板捲過去：蓋住了不算
  await page.getByRole('button', { name: t('tab.add') }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await scrollToCard(page, '剛發佈的菜');
  await page.clock.runFor(2000);
  expect(feedSeenPost(an)).toBe(start);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await scrollToCard(page, '剛發佈的菜');
  await expect.poll(() => feedSeenPost(an)).toBe(cookId);
  await expect(dot(page)).toHaveCount(0);
});
