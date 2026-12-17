import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, giveDish, publishCook } from './db.ts';
import { loginToApp, pickPhoto, tab } from './ui.ts';

test('你早就想做：朋友後來做了，動態與紀錄頁都看得到，從想做按「我做了」接上自己的想做', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  // 小安先把這道菜放進想做，阿美後來才做
  const dishId = giveDish(publishCook(mei, '蒜頭雞湯'));
  const cook = publishCook(mei, '蒜頭雞湯！');
  giveDish(cook);
  addWish(an, '蒜頭雞湯', { dishId });

  await loginToApp(page, an);
  // 動態的紀錄卡：新資訊，所以多一行
  await expect(page.getByRole('link', { name: t('feed.cook.alsoWish') }).first()).toBeVisible();

  await page.goto(`/cook/${cook}`);
  await expect(page.getByText(t('cook.friend.alsoWish', { date: '' }).split('・')[0] ?? '')).toBeVisible();
  // 只是同名、不是同一個來源：還可以把阿美這一個做法收進來
  await expect(page.getByRole('button', { name: t('cook.friend.wish'), exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: t('cook.friend.alreadyWish') })).toBeHidden();

  // 從想做按「我做了」寫：一併帶那則想做：發佈後標成做過了，播「想做做到了」
  await page.goto('/wishes');
  await page.getByRole('button', { name: t('wish.cook'), exact: true }).click();
  await page.getByRole('button', { name: t('wish.cookSheet.write') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.moment.wishDone', { when: t('record.moment.thisMonth') }))).toBeVisible();
  // 翻面結束後卡片可以再點：翻回想做的縮圖，再點翻回這次的照片
  const flip = page.getByRole('button', { name: t('record.moment.flip') });
  await expect(page.locator('.moment-flipped')).toHaveCount(1);
  await flip.click();
  await expect(page.locator('.moment-flipped')).toHaveCount(0);
  await flip.click();
  await expect(page.locator('.moment-flipped')).toHaveCount(1);
  await page.getByRole('button', { name: t('record.moment.done') }).click();

  await tab(page, t('tab.wish')).click();
  await expect(page.getByText(t('wish.cookedRow')).first()).toBeVisible();
  // 做過了的想做不再算，而且自己接著這筆做過了：紀錄頁不再有想做的提示，也沒有「我也想做」（只留互動）
  await page.goto(`/cook/${cook}`);
  await expect(page.getByText(t('cook.friend.fromThis'))).toBeHidden();
  await expect(page.getByRole('button', { name: t('cook.friend.wish'), exact: true })).toBeHidden();
});

test('看了才收進來：紀錄頁寫「你已收進想做」，動態卡片不加那一行', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, '蒜頭雞湯');
  giveDish(cook);

  await loginToApp(page, an);
  await expect(page.getByRole('link', { name: t('feed.cook.alsoWish') })).toBeHidden();
  await page.goto(`/cook/${cook}`);
  await expect(page.getByText(t('cook.friend.fromThis'))).toBeHidden();
  await page.getByRole('button', { name: t('cook.friend.wish'), exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('wish.save'), exact: true }).click();
  await expect(page.getByText(t('wish.saved'))).toBeVisible();

  await expect(page.getByText(t('cook.friend.fromThis'))).toBeVisible();
  await expect(page.getByRole('button', { name: t('cook.friend.alreadyWish') })).toBeVisible();
  // 動態上不加「你也想做這道」：是自己剛做的事
  await page.goto('/');
  await expect(page.getByText('蒜頭雞湯').first()).toBeVisible();
  await expect(page.getByRole('link', { name: t('feed.cook.alsoWish') })).toBeHidden();
});
