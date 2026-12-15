import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, feedRecapSeenAt, publishCook, rewindFeedRecap } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 出現條件（幾則、誰的、看得到嗎）由 pgTAP 測；這裡確認畫面上出現、回到動態還在、看過就沒有了
test('沒看過的朋友紀錄夠多時，動態最上面出現近況卡片', async ({ page }) => {
  const viewer = createUser('小安');
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  befriend(mei, viewer);
  befriend(jie, viewer);
  for (const title of ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋', '麻婆豆腐']) publishCook(mei, title);
  publishCook(jie, '紅燒肉');
  rewindFeedRecap(viewer);
  const before = feedRecapSeenAt(viewer);

  await loginToApp(page, viewer);
  const card = page.getByRole('complementary', { name: t('feed.recap.two', { first: jie.name, second: mei.name }) });
  await expect(card).toBeVisible();
  await expect(card.getByRole('link')).toHaveCount(6);
  // 畫出來之後才記「看到這裡」
  await expect.poll(() => feedRecapSeenAt(viewer)).toBeGreaterThan(before);

  await card.getByRole('link', { name: t('feed.recap.photo', { name: jie.name, dish: '紅燒肉' }) }).click();
  await expect(page.getByRole('heading', { level: 2, name: '紅燒肉' })).toBeVisible();
  await page.goBack();
  await expect(card).toBeVisible();

  // 重新打開：已經看過了
  await page.reload();
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  await expect(page.getByText('紅燒肉').first()).toBeVisible();
  await expect(card).toHaveCount(0);
});
