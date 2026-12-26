import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, feedSeenPost, publishCook, type User } from './db.ts';
import { loginToApp, meTab, onPhone, tab } from './ui.ts';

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
  // 分散在不同天：同一天的會收成一張卡片
  for (let i = 1; i <= 8; i++) publishCook(mei, `第${i}道菜`, { daysAgo: 9 - i });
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
  await meTab(page).click();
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

test('提示往上滑先收起、不載入；離開再回到動態、或又有更新的分享時再出現', async ({ page }) => {
  const [mei, an] = await opened(page);
  const start = feedSeenPost(an);
  publishCook(mei, '剛發佈的菜');
  await page.clock.fastForward('01:05');
  await expect(hint(page)).toBeVisible();
  // 不會自己消失
  await page.clock.runFor(10_000);
  await expect(hint(page)).toBeVisible();

  // 從按鈕上起手往上滑：收起，不會當成按了「更新」
  // 等滑進來的動畫停好（動畫不跟著假時鐘走）
  await expect.poll(async () => Math.round((await hint(page).boundingBox())!.y)).toBe(28);
  const box = (await hint(page).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 15);
  await page.mouse.move(x, y - 45);
  await page.mouse.up();
  await expect(hint(page)).toHaveCount(0);
  await expect(card(page, '剛發佈的菜')).toHaveCount(0);
  await expect(dot(page)).toBeVisible();
  expect(feedSeenPost(an)).toBe(start);
  // 同一則不會馬上又跳出來
  const again = statusRead(page);
  await page.clock.fastForward('01:05');
  await (await again).finished();
  await page.clock.runFor(1000);
  await expect(hint(page)).toHaveCount(0);

  // 又有更新的
  publishCook(mei, '更新的菜');
  await page.clock.fastForward('01:05');
  await expect(hint(page)).toBeVisible();

  // 按 ✕ 收起，離開再回來
  await page.getByRole('status').getByRole('button', { name: t('common.close') }).click();
  await expect(hint(page)).toHaveCount(0);
  await meTab(page).click();
  await expect(page).toHaveURL(/\/me$/);
  await tab(page, t('tab.feedNew')).click();
  await hint(page).click();
  await expect(card(page, '更新的菜')).toBeVisible();
  await expect(card(page, '剛發佈的菜')).toHaveCount(1);
  await expect(hint(page)).toHaveCount(0);
});

test('一般提示來的時候「有新的分享」讓開，提示關掉後再出現', async ({ page }) => {
  const [mei] = await opened(page);
  publishCook(mei, '剛發佈的菜');
  await page.clock.fastForward('01:05');
  await expect(hint(page)).toBeVisible();

  // 讓反應送不出去，跳出一般提示
  await page.route('**/rest/v1/rpc/*reaction*', (r) => r.fulfill({ status: 500, json: { message: 'x' } }));
  await card(page, '第8道菜').getByRole('button', { name: t('reaction.yummy') }).first().click();
  const toast = page.getByRole('status').filter({ hasText: t('social.reactFailed') });
  await expect(toast).toBeVisible();
  // 滑到畫面外讓開
  await expect(hint(page)).not.toBeInViewport();

  await toast.getByRole('button', { name: t('common.close') }).click();
  await expect(toast).toHaveCount(0);
  await expect(hint(page)).toBeInViewport({ ratio: 1 });
});

test('新卡片載入了、但在畫面外或被面板蓋住：不熄；出現在畫面上才熄', async ({ page }) => {
  const [mei, an] = await opened(page);
  const start = feedSeenPost(an);
  await meTab(page).click();
  await expect(page).toHaveURL(/\/me$/);
  const cookId = publishCook(mei, '剛發佈的菜');
  // 之後自己發了幾筆：朋友那一張排在畫面下面
  // 兩筆就好：三筆會收成一張
  for (let i = 1; i <= 2; i++) publishCook(an, `我的第${i}道`);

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
