import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 點推播（或分享連結）時 App 沒開：在新的分頁直接打開內頁，這一頁是第一筆瀏覽紀錄。
// 返回鍵和系統的上一頁（iPhone 左滑）都要回到動態，不能卡在內頁。
test('從外面直接打開一筆紀錄：返回鍵與上一頁都回到動態', async ({ page }) => {
  const viewer = createUser('看的人');
  const mei = createUser('阿美');
  befriend(mei, viewer);
  const cookId = publishCook(mei, '三杯雞');
  await loginToApp(page, viewer);

  // 左上角的返回鍵
  const cold = await page.context().newPage();
  await cold.goto(`/cook/${cookId}#comments`);
  await expect(cold.getByRole('heading', { level: 2, name: '三杯雞' })).toBeVisible();
  await expect(cold).toHaveURL(new RegExp(`/cook/${cookId}#comments$`));
  await cold.getByRole('button', { name: t('common.back') }).click();
  await expect(tab(cold, t('tab.feed'))).toBeVisible();
  await expect(cold).toHaveURL(/\/$/);
  await cold.close();

  // 系統的上一頁（等同 iPhone 從左邊滑回去）
  const swipe = await page.context().newPage();
  await swipe.goto(`/cook/${cookId}`);
  await expect(swipe.getByRole('heading', { level: 2, name: '三杯雞' })).toBeVisible();
  await swipe.goBack();
  await expect(tab(swipe, t('tab.feed'))).toBeVisible();
  await expect(swipe).toHaveURL(/\/$/);
  await swipe.close();
});
