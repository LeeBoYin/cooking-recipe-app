import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, sendFriendRequest } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 底部列「我和朋友」的好友邀請紅點（02 I〈收到的好友邀請〉）

test('有收到的好友邀請時亮紅點，接受之後熄', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  await page.clock.install();
  await loginToApp(page, an);
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);

  sendFriendRequest(mei, an);
  // 每分鐘查一次
  await page.clock.fastForward('01:05');
  await expect(page.getByTestId('requests-dot')).toBeVisible();
  await expect(tab(page, t('tab.meRequests'))).toBeVisible();

  await tab(page, t('tab.meRequests')).click();
  // 進了朋友頁紅點還在：要處理（接受或拒絕）才熄
  await expect(page.getByRole('heading', { name: t('friends.requests.title') })).toBeVisible();
  await expect(page.getByTestId('requests-dot')).toBeVisible();

  await page.getByRole('button', { name: t('friends.requests.accept') }).click();
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);
  await expect(tab(page, t('tab.me'))).toBeVisible();
});

test('邀請那一列只有「確認」，「選項」裡可以刪除邀請，紅點跟著熄', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  sendFriendRequest(mei, an);
  await loginToApp(page, an);
  await tab(page, t('tab.meRequests')).click();
  await expect(page.getByRole('button', { name: t('friends.requests.accept') })).toBeVisible();
  await expect(page.getByRole('button', { name: '刪除', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: t('friends.more', { name: mei.name }) }).click();
  await expect(page.getByRole('button', { name: t('friends.menu.block') })).toBeVisible();
  await page.getByRole('button', { name: t('friends.menu.decline') }).click();
  await expect(page.getByText(t('friends.requests.declined'))).toBeVisible();
  await expect(page.getByRole('heading', { name: t('friends.requests.title') })).toHaveCount(0);
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);
});
