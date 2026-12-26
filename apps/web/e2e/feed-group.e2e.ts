import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, feedRecapSeenAt, feedSeenPost, publishCook, rewindFeedRecap, type User } from './db.ts';
import { loginToApp } from './ui.ts';

// 同一天的分享收成一張（02 G）。分組的規則由單元測試測；這裡確認畫面上收合、點進去再返回、補發後重新載入

const cards = (page: Page) => page.getByRole('article');
const group = (page: Page, text: string) => cards(page).filter({ hasText: text });
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));
const dish = (user: User, title: string, isNew = false) =>
  `${t('feed.wish.titleFrom', { name: user.name, dish: title })}${isNew ? t('feed.group.newSuffix') : ''}`;

// 清掉手機上存的上次動態再重新整理：新的直接畫出來，不經過「有新的分享」
async function reload(page: Page) {
  await page.evaluate(() => indexedDB.deleteDatabase('zhusha-last-screen'));
  await page.reload();
}

function friends(): [User, User] {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  return [mei, an];
}

test('收成照片牆：新的排前面、加小點；點進去再返回停在原位；補發後重新載入整張更新', async ({ page }) => {
  const [mei, an] = friends();
  // 幾天前的舊紀錄：打開一次記下看到哪裡，也讓頁面長得可以捲
  for (let i = 1; i <= 4; i++) publishCook(mei, `舊菜${i}`, { daysAgo: 9 - i });
  await loginToApp(page, an);
  await expect(cards(page)).toHaveCount(4);
  await expect.poll(() => feedSeenPost(an)).not.toBe('');

  const [, , latest] = ['三杯雞', '蔥油餅', '滷肉飯'].map((title) => publishCook(mei, title));
  await reload(page);
  const what = t('feed.group.cooks', { n: 3 });
  const card = group(page, what);
  await expect(card).toContainText(t('feed.group.new', { n: 3 }));
  await expect(cards(page)).toHaveCount(5);
  await expect(card.getByRole('link', { name: dish(mei, '滷肉飯', true) })).toBeVisible();
  await expect(card.getByTestId('group-new-dot')).toHaveCount(3);
  // 第一排一張大的、第二排兩張
  const [big, left, right] = await Promise.all(
    ['滷肉飯', '蔥油餅', '三杯雞'].map(async (title) => (await card.getByRole('link', { name: dish(mei, title, true) }).boundingBox())!),
  );
  expect(big!.width).toBeGreaterThan(left!.width * 1.9);
  expect(left!.y).toBeGreaterThan(big!.y);
  expect(right!.y).toBe(left!.y);
  // 收合卡片露出來就記到最新那一則（紅點熄）
  await expect.poll(() => feedSeenPost(an)).toBe(latest);

  await page.evaluate(() => window.scrollTo(0, 120));
  const y = await scrollY(page);
  await card.getByRole('link', { name: dish(mei, '蔥油餅', true) }).click();
  await expect(page.getByRole('heading', { level: 2, name: '蔥油餅' })).toBeVisible();
  await page.goBack();
  // 回來還是新的
  await expect(card.getByTestId('group-new-dot')).toHaveCount(3);
  await expect.poll(() => scrollY(page)).toBe(y);

  // 又補了一道：重新載入後排第一，之前看過的不再是新的
  publishCook(mei, '番茄炒蛋');
  await reload(page);
  const after = group(page, t('feed.group.cooks', { n: 4 }));
  await expect(after).toContainText(t('feed.group.new', { n: 1 }));
  await expect(after.getByRole('link').filter({ has: page.getByTestId('group-new-dot') })).toHaveAccessibleName(dish(mei, '番茄炒蛋', true));
  await expect(cards(page).first()).toContainText(t('feed.group.cooks', { n: 4 }));
});

test('想做收成清單，和料理紀錄各收各的；點了進單一動態頁', async ({ page }) => {
  const [mei, an] = friends();
  for (const title of ['三杯雞', '蔥油餅', '滷肉飯']) publishCook(mei, title);
  for (const title of ['薑母鴨', '佛跳牆', '麻油雞']) addWish(mei, title, { shared: true });
  await loginToApp(page, an);
  await expect(cards(page)).toHaveCount(2);
  const wishes = group(page, t('feed.group.wishes', { n: 3 }));
  await expect(wishes.getByRole('listitem')).toHaveCount(3);
  await expect(group(page, t('feed.group.cooks', { n: 3 })).getByRole('link', { name: dish(mei, '三杯雞') })).toBeVisible();
  // 第一次打開：還沒記過看到哪裡，不標新的
  await expect(page.getByTestId('group-new-dot')).toHaveCount(0);

  await wishes.getByRole('link', { name: '佛跳牆' }).click();
  await expect(page).toHaveURL(/\/post\//);
  await page.goBack();
  await expect(wishes).toBeVisible();
});

test('同一天的跨兩頁：下一頁到了才收成一張', async ({ page }) => {
  const [mei, an] = friends();
  // 一頁 20 則：最舊那一天的 3 筆只有 1 筆在第一頁
  for (const title of ['三杯雞', '蔥油餅', '滷肉飯']) publishCook(mei, title, { daysAgo: 40 });
  for (let i = 1; i <= 19; i++) publishCook(mei, `第${i}道菜`, { daysAgo: 30 - i });
  await loginToApp(page, an);
  await expect(cards(page)).toHaveCount(19);
  // 還沒捲到下面：那一天的先不畫
  await page.locator('[data-keep]').last().scrollIntoViewIfNeeded();
  await expect(cards(page)).toHaveCount(20);
  await expect(cards(page).last()).toContainText(t('feed.group.cooks', { n: 3 }));
});

test('近況卡片要放的都在同一張收合卡片裡：不放，一樣記下看到這裡', async ({ page }) => {
  const [mei, an] = friends();
  for (const title of ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋', '麻婆豆腐', '紅燒肉']) publishCook(mei, title);
  rewindFeedRecap(an);
  const before = feedRecapSeenAt(an);
  await loginToApp(page, an);
  await expect(group(page, t('feed.group.cooks', { n: 6 }))).toBeVisible();
  await expect.poll(() => feedRecapSeenAt(an)).toBeGreaterThan(before);
  await expect(page.getByRole('complementary', { name: t('feed.recap.one', { first: mei.name }) })).toHaveCount(0);
});
