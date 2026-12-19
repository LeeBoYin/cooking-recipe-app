import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, giveDish, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

// 從想做按「我做了」寫完、標成做過了，由 wish.e2e.ts 測
test('早就想做的，動態與紀錄頁都寫「你也想做」；看了才收進來的只在紀錄頁寫，動態卡片不加那一行', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  // 小安早就想做蒜頭雞湯，阿美後來做了；三杯雞是看了阿美的才想做
  const early = publishCook(mei, '蒜頭雞湯');
  addWish(an, '蒜頭雞湯', { dishId: giveDish(early) });
  const seen = publishCook(mei, '三杯雞');

  await loginToApp(page, an);
  const alsoWish = (dish: string) =>
    page.getByRole('article').filter({ hasText: dish }).getByRole('link', { name: t('feed.cook.alsoWish') });
  await expect(alsoWish('蒜頭雞湯')).toBeVisible();
  await expect(alsoWish('三杯雞')).toHaveCount(0);

  await page.goto(`/cook/${early}`);
  await expect(page.getByText(t('cook.friend.alsoWish', { date: '' }).split('・')[0] ?? '')).toBeVisible();
  // 只是同名、不是同一個來源：還可以把阿美這一個做法收進來
  await expect(page.getByRole('button', { name: t('cook.friend.wish'), exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: t('cook.friend.alreadyWish') })).toBeHidden();

  await page.goto(`/cook/${seen}`);
  await page.getByRole('button', { name: t('cook.friend.wish'), exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('wish.save'), exact: true }).click();
  await expect(page.getByText(t('wish.saved'))).toBeVisible();
  await expect(page.getByText(t('cook.friend.fromThis'))).toBeVisible();
  await expect(page.getByRole('button', { name: t('cook.friend.alreadyWish') })).toBeVisible();

  // 動態上不加「你也想做這道」：是自己剛做的事
  await page.goto('/');
  await expect(alsoWish('蒜頭雞湯')).toBeVisible();
  await expect(alsoWish('三杯雞')).toHaveCount(0);
});
