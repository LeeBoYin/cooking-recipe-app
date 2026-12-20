import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, sql } from './db.ts';
import { loginToApp, tab } from './ui.ts';

test('送出的邀請與可能認識的人：「我和朋友」頁一列入口，點了到「加好友」頁最上面；安裝入口在設定頁', async ({ page }) => {
  const viewer = createUser('小安');
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const known = createUser('小林');
  const asked = createUser('阿明');
  befriend(mei, viewer);
  befriend(jie, viewer);
  befriend(mei, known);
  befriend(jie, known);
  sql(`insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
values (least('${viewer.id}'::uuid, '${asked.id}'::uuid), greatest('${viewer.id}'::uuid, '${asked.id}'::uuid), 'pending', '${viewer.id}', 'friend_code');`);

  await loginToApp(page, viewer);
  await tab(page, t('tab.me')).click();
  await expect(page.getByText(mei.name)).toBeVisible();
  await expect(page.getByText(asked.name)).toHaveCount(0);
  await expect(page.getByText(known.name)).toHaveCount(0);
  await expect(page.getByRole('button', { name: t('settings.install') })).toHaveCount(0);

  await page.getByRole('button', { name: t('friends.others.both') }).click();
  await expect(page).toHaveURL(/\/add-friend$/);
  await expect(page.getByText(asked.name)).toBeInViewport();
  await expect(page.getByText(known.name, { exact: true })).toBeInViewport();

  await page.goto('/settings');
  await page.getByRole('button', { name: t('settings.install') }).click();
  await expect(page.getByRole('dialog', { name: t('onboarding.install.title') })).toBeVisible();
});
