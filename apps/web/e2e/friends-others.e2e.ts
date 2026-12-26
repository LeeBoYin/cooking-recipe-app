import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, sql } from './db.ts';
import { loginToApp, tab } from './ui.ts';

test('送出的邀請與可能認識的人：「我和朋友」頁直接列出可能認識的人，送出的邀請點了到「加好友」頁最上面；安裝入口在設定頁', async ({ page }) => {
  const viewer = createUser('小安');
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const known = createUser('小林');
  const asked = createUser('阿明');
  befriend(mei, viewer);
  befriend(jie, viewer);
  befriend(mei, known);
  befriend(jie, known);
  befriend(mei, asked);
  sql(`insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
values (least('${viewer.id}'::uuid, '${asked.id}'::uuid), greatest('${viewer.id}'::uuid, '${asked.id}'::uuid), 'pending', '${viewer.id}', 'friend_code');`);

  await loginToApp(page, viewer);
  await tab(page, t('tab.mePeople')).click();
  await expect(page.getByRole('link', { name: new RegExp(`^${mei.name}`) })).toBeVisible();
  await expect(page.getByText(asked.name)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: t('friends.suggestions.title') })).toBeVisible();
  await expect(page.getByRole('button', { name: t('friends.suggestions.addName', { name: known.name }) })).toBeVisible();
  await expect(page.getByRole('button', { name: t('settings.install') })).toHaveCount(0);

  await page.getByRole('button', { name: t('friends.sent.title') }).click();
  await expect(page).toHaveURL(/\/add-friend$/);
  await expect(page.getByText(asked.name)).toBeInViewport();
  // 送出的邀請也寫出共同好友，點了開個人小卡
  const sentCard = page.getByRole('button', { name: new RegExp(`^${asked.name}`) });
  await expect(sentCard).toContainText(t('friends.suggestions.mutual', { names: mei.name }));
  await expect(page.getByText(t('friends.sent.hint'))).toBeVisible();
  await sentCard.click();
  const person = page.getByRole('dialog', { name: asked.name });
  await expect(person.getByText(t('friends.suggestions.sent'))).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(person).toHaveCount(0);
  await expect(page.getByText(known.name, { exact: true })).toBeInViewport();
  // 兩位一樣多時照暱稱排，名字有亂數尾碼，所以只看「的朋友」那一行有這兩個人
  const card = page.getByRole('button', { name: new RegExp(`^${known.name}`) });
  await expect(card).toContainText(mei.name);
  await expect(card).toContainText(jie.name);
  await page.getByRole('button', { name: t('friends.suggestions.dismiss', { name: known.name }) }).click();
  await expect(page.getByText(known.name, { exact: true })).toHaveCount(0);

  await page.goto('/settings');
  await page.getByRole('button', { name: t('settings.install') }).click();
  await expect(page.getByRole('dialog', { name: t('onboarding.install.title') })).toBeVisible();
});
