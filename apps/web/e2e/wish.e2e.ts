import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp, pickPhoto, tab } from './ui.ts';

test('新增想做，做出來之後標成做過了', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);

  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('button', { name: t('add.wish') }).click();
  // .invalid 一定解析不到：抓不到卡片也能收，測試不靠外面的網站
  // 網址欄空著才有提示，一開始填就收起
  await expect(page.getByText(t('wish.link.hint'))).toBeVisible();
  await page.getByLabel(t('wish.link.label'), { exact: true }).fill('https://recipe.invalid/soup');
  await expect(page.getByText(t('wish.link.hint'))).toBeHidden();
  await page.getByRole('button', { name: t('wish.link.add') }).click();
  await page.getByLabel(t('wish.title.label')).fill('味噌湯');
  await page.getByRole('dialog').getByRole('button', { name: t('wish.add.save'), exact: true }).click();
  await expect(page.getByText(t('wish.add.saved'))).toBeVisible();

  await tab(page, t('tab.wish')).click();
  await expect(page.getByText('味噌湯').first()).toBeVisible();
  await page.getByRole('button', { name: t('wish.cook'), exact: true }).click();
  await page.getByRole('button', { name: t('wish.cookSheet.write') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await expect(page.getByLabel(t('record.write.dishName'))).toHaveValue('味噌湯');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  // 想做第一次做出來：專屬慶祝畫面停住，按了才回動態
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
});

test('想做朋友的菜，做出來時寫是從誰的哪一道看到的；英文菜名和中文之間有空格', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const source = publishCook(mei, 'BLT');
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
  // 拿掉自動接上的出處：不是接著朋友做，播想做做到了
  await page.getByRole('button', { name: t('record.sources.remove') }).first().click();
  await expect(page.getByText(t('record.sources.continueOf', { name: mei.name, dish: 'BLT' }))).toHaveCount(0);
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(
    page.getByText(`${t('record.moment.fromCookBefore', { name: mei.name })} BLT ${t('record.moment.fromCookAfter')}`),
  ).toBeVisible();
});
