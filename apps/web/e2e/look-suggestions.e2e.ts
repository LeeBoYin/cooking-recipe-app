import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, firstDish } from './db.ts';
import { loginToApp, pickPhoto } from './ui.ts';

test('請朋友來看：沒掛想做，也把也想做這道菜的朋友排在最上面', async ({ page }) => {
  const an = createUser('小安');
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const hua = createUser('小華');
  for (const f of [hua, mei, jie]) befriend(an, f);
  const dish = firstDish();
  // 阿美、阿傑分享了同一道菜的想做；小華沒有
  addWish(mei, dish.name, { dishId: dish.id, shared: true });
  addWish(jie, dish.name, { dishId: dish.id, shared: true });

  await loginToApp(page, an);
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill(dish.name);
  await page.getByRole('button', { name: t('record.look.row') }).click();

  const sheet = page.getByRole('dialog');
  // 兩位「也想做這道」排在前面，小華沒有說明
  await expect(sheet.getByText(t('record.look.also'))).toHaveCount(2);
  const rows = sheet.getByRole('checkbox');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toHaveAccessibleName(new RegExp(hua.name));

  // 預設都不勾
  await expect(rows.nth(0)).not.toBeChecked();
  await expect(rows.nth(1)).not.toBeChecked();
  // 勾選框是 sr-only，點整列（label）才像真的手指點
  await sheet.locator('label:has(input[type=checkbox])').first().click();
  await expect(rows.nth(0)).toBeChecked();
});
