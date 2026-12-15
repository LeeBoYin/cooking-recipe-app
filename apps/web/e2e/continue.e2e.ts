import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp, pickPhoto } from './ui.ts';

test('接著做：朋友的紀錄先收進想做，再從想做按「我做了」，朋友收到通知', async ({ page, browser }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const source = publishCook(mei, '紅燒肉');

  await loginToApp(page, an);
  await page.goto(`/cook/${source}`);
  await page.getByRole('button', { name: t('cook.friend.wish'), exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('wish.save'), exact: true }).click();
  await expect(page.getByText(t('wish.saved'))).toBeVisible();
  await page.goto('/wishes');
  await page.getByRole('button', { name: t('wish.cook'), exact: true }).click();
  await page.getByRole('button', { name: t('wish.cookSheet.write') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await expect(page.getByLabel(t('record.write.dishName'))).toHaveValue('紅燒肉');
  // 出處自動接上朋友那一筆
  await expect(page.getByText(t('record.sources.continueOf', { name: mei.name, dish: '紅燒肉' }))).toBeVisible();
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  // 同時是想做做到了與接著朋友做：播接著朋友做
  await expect(page.getByText(t('record.moment.continued', { name: mei.name }))).toBeVisible();
  await expect(page.locator('.moment-flipped')).toHaveCount(1);
  await page.getByRole('button', { name: t('record.moment.done') }).click();
  // 動態的頭像列寫接著誰的哪一道，點了到那一筆
  await expect(page.getByRole('link', { name: t('feed.wish.titleFrom', { name: mei.name, dish: '紅燒肉' }), exact: true })).toBeVisible();

  // 朋友用另一支手機看
  const theirs = await (await browser.newContext()).newPage();
  await loginToApp(theirs, mei);
  await theirs.goto('/notifications');
  await expect(theirs.getByText(t('notifications.continued_your_cook', { who: an.name, dish: '紅燒肉' }))).toBeVisible();
  // 來源作者看到的是「你的」
  await theirs.goto('/');
  await theirs.getByRole('link', { name: t('feed.wish.titleFrom', { name: t('feed.wish.originYou'), dish: '紅燒肉' }), exact: true }).click();
  await expect(theirs).toHaveURL(new RegExp(`/cook/${source}$`));
  await theirs.context().close();
});
