import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser } from './db.ts';
import { loginToApp, pickPhoto } from './ui.ts';

// 副標題超過上限：寫出原因、其他欄位照常存、不能用舊的副標題發佈；改短就能發佈
test('副標題太長：說明原因，其他欄位照常存，改短才能發佈', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);

  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();

  const subtitle = page.getByLabel(t('record.write.subtitle'));
  const field = t('record.write.field.subtitle');
  const inline = page.getByText(t('record.write.tooLong', { field, over: 1 }));
  await page.getByLabel(t('record.write.dishName')).fill('蘿蔔雞湯');
  await subtitle.fill('最近Threads有點流行的文學系季節料理');
  await expect(inline).toBeVisible();
  const failed = page.getByText(t('record.write.saveFailed'), { exact: true });
  await expect(failed).toBeVisible();

  // 做法照常存進草稿，副標題不送
  const saved = page.waitForResponse((r) => r.url().includes('/rpc/save_cook') && (r.request().postData() ?? '').includes('滾十分鐘'));
  await page.getByLabel(t('record.write.body')).fill('滾十分鐘');
  const res = await saved;
  expect(res.status()).toBe(200);
  expect((res.request().postDataJSON() as { p_fields: object }).p_fields).not.toHaveProperty('subtitle');

  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(inline).toHaveCount(2);
  await expect(page.getByText(t('record.celebrate.title'))).toBeHidden();

  await subtitle.fill('文學系季節料理');
  await expect(failed).toBeHidden();
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible();
});
