import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, installCardState, readyForInstallCard } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 測試的瀏覽器是 Android（Pixel 7）、沒有從主畫面打開、也不會給系統的安裝提示：走手動教學
test('加到主畫面的小卡：怎麼加看到手動教學，關掉後不再出現', async ({ page }) => {
  const viewer = createUser('小安');
  const mei = createUser('阿美');
  befriend(mei, viewer);
  readyForInstallCard(viewer, mei);

  const loaded = page.waitForResponse((r) => r.url().includes('/rpc/prompt_card'));
  await loginToApp(page, viewer);
  await loaded;
  // 卡片比動態晚回來時不插進去：離開再回到動態，讀好的卡片才一定在
  await tab(page, t('tab.me')).click();
  await expect(page).toHaveURL(/\/me$/);
  await tab(page, t('tab.feed')).click();
  const card = page.getByRole('complementary', { name: t('feed.promptCard.install.title') });
  await expect(card).toBeVisible();
  await expect.poll(() => installCardState(viewer)).toBe('1:true');

  await card.getByRole('button', { name: t('feed.promptCard.install.how') }).click();
  const sheet = page.getByRole('dialog', { name: t('onboarding.install.title') });
  await expect(sheet.getByText(t('onboarding.install.android.2'))).toBeVisible();
  await expect(sheet.getByText(t('onboarding.install.android.chrome.1'))).toBeVisible();
  // 沒有「關閉」按鈕：點背景關
  await page.mouse.click(20, 20);
  await expect(card).toHaveCount(0);
  await expect.poll(() => installCardState(viewer)).toBe('1:false');

  const asked = page.waitForResponse((r) => r.url().includes('/rpc/prompt_card'));
  await page.reload();
  await asked;
  await expect(card).toHaveCount(0);
});
