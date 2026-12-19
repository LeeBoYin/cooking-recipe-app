import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, giveDish, publishCook, setBio } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 「我」頁的朋友卡片（02 I〈朋友卡片〉）：一人一張，上面頭像、暱稱、自我介紹（沒寫時是加入煮啥的時間），下面 0～2 行摘要

test('朋友卡片：內容、點擊的去向、沒有摘要的朋友只有上面一列、排序照資料庫', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(jie, an);
  setBio(mei, '週末才下廚的人');
  // 阿美做過一道小安想做的，之後又發了另一道
  const shared = publishCook(mei, '蒜頭雞湯');
  addWish(an, '蒜頭雞湯', { dishId: giveDish(shared) });
  const latest = publishCook(mei, '蛋炒飯');

  await loginToApp(page, an);
  await tab(page, t('tab.me')).click();
  const cards = page.locator('#friends > ul > li');
  await expect(cards).toHaveCount(2);

  // 有摘要的在前：阿美的卡片有自我介紹、兩行摘要
  const meiCard = cards.nth(0);
  await expect(meiCard.getByText('週末才下廚的人')).toBeVisible();
  const between = meiCard.getByRole('link', { name: new RegExp(`${mei.name}，${t('friends.card.they_cooked_i_want')}.*：蒜頭雞湯`) });
  const recent = meiCard.getByRole('link', { name: new RegExp(`${mei.name}，${t('friends.card.cooked')}.*：蛋炒飯`) });
  await expect(between).toBeVisible();
  await expect(recent).toBeVisible();
  // 照他的時間排，和我有關的不會排到前面
  await expect(meiCard.getByRole('listitem').first().getByRole('link')).toHaveAccessibleName(/蛋炒飯/);
  for (const link of [between, recent]) expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  // 沒有任何摘要的朋友：只有上面一列；沒寫自我介紹時寫加入煮啥的時間
  const jieCard = cards.nth(1);
  await expect(jieCard.getByText(jie.name)).toBeVisible();
  await expect(jieCard.getByText(t('friends.card.joined', { month: new Date().getMonth() + 1 }))).toBeVisible();
  await expect(jieCard.getByRole('list')).toHaveCount(0);

  // 去向：他做過的 → 他的紀錄
  await between.click();
  await expect(page).toHaveURL(new RegExp(`/cook/${shared}$`));
  await page.goBack();
  await recent.click();
  await expect(page).toHaveURL(new RegExp(`/cook/${latest}$`));
  await page.goBack();
  // 頭像與名字 → 他的頁面
  await page.locator('#friends > ul > li').first().getByRole('link', { name: new RegExp(mei.name) }).first().click();
  await expect(page).toHaveURL(new RegExp(`/people/${mei.id}$`));
});

test('朋友卡片：想做的那一行進他的想做動態，可以直接留言', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const mine = publishCook(an, '清燉牛肉湯');
  const wish = addWish(mei, '清燉牛肉湯', { dishId: giveDish(mine), sourceCookId: mine, shared: true });

  await loginToApp(page, an);
  await tab(page, t('tab.me')).click();
  await page.getByRole('link', { name: new RegExp(`${mei.name}，${t('friends.card.i_cooked_they_want')}.*：清燉牛肉湯`) }).click();
  await expect(page).toHaveURL(new RegExp(`/post/${wish}$`));
  await expect(page.getByRole('textbox')).toBeVisible();
});

test('朋友卡片：選項、長菜名與長自我介紹、深色的無障礙檢查', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  setBio(mei, '很長很長的自我介紹，'.repeat(8));
  publishCook(mei, '很長很長很長很長很長很長很長很長很長很長的菜名');

  await loginToApp(page, an);
  await tab(page, t('tab.me')).click();
  await expect(page.getByRole('link', { name: new RegExp(mei.name) }).first()).toBeVisible();
  await page.getByRole('button', { name: t('friends.more', { name: mei.name }) }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  // 沒有橫向捲動
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
});
