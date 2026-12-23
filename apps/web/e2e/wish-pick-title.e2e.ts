import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, createUser } from './db.ts';
import { loginToApp, pickPhoto } from './ui.ts';

test('寫紀錄時從想做挑：菜名空著就帶入，填過的不動', async ({ page }) => {
  const user = createUser('小安');
  addWish(user, '蒜頭雞湯');
  await loginToApp(page, user);

  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();

  const title = page.getByLabel(t('record.write.dishName'));
  const pick = async () => {
    await page.getByRole('button', { name: t('record.sources.addWish') }).click();
    await page.getByRole('dialog').getByRole('button', { name: /蒜頭雞湯/ }).click();
  };
  await pick();
  await expect(title).toHaveValue('蒜頭雞湯');

  await page.getByRole('button', { name: t('record.sources.remove') }).click();
  await title.fill('阿嬤的雞湯');
  await pick();
  await expect(title).toHaveValue('阿嬤的雞湯');
});
