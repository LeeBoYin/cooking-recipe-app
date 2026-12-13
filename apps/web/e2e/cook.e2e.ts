import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser } from './db.ts';
import { loginToApp, pickPhoto, tab } from './ui.ts';

test('發一筆紀錄：選照片、寫菜名、發佈', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);

  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible();

  await tab(page, t('tab.feed')).click();
  await expect(page.getByText('番茄炒蛋').first()).toBeVisible();
  await tab(page, t('tab.mine')).click();
  await expect(page.getByRole('link', { name: '番茄炒蛋' })).toBeVisible();
});
