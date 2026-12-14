import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, feedbackOf, resolveFeedback } from './db.ts';
import { loginToApp, pickPhoto } from './ui.ts';

test('回報問題：送出（含截圖）→ 回覆 → 通知 → 你的回報', async ({ page }) => {
  const user = createUser('回報的人');
  await loginToApp(page, user);

  await page.goto('/settings');
  await page.getByRole('button', { name: t('feedback.title') }).click();
  await expect(page.getByRole('button', { name: t('feedback.send') })).toBeDisabled();

  await page.getByRole('textbox', { name: t('feedback.message.label') }).fill('首頁打不開');
  await pickPhoto(page, () => page.getByRole('button', { name: t('feedback.shots.add') }).click());
  await pickPhoto(page, () => page.getByRole('button', { name: t('feedback.shots.add') }).click());
  // 拿掉第一張：剩下的那張重新傳成第 1 張
  await expect(page.getByRole('button', { name: t('feedback.send') })).toBeEnabled();
  await page.getByRole('button', { name: t('feedback.shots.remove', { n: 1 }) }).click();
  await expect(page.getByRole('button', { name: t('feedback.send') })).toBeEnabled();

  // 有內容時返回要先確認
  await page.getByRole('button', { name: t('common.back') }).click();
  await page.getByRole('button', { name: t('feedback.leave.stay') }).click();

  await page.getByRole('button', { name: t('feedback.send') }).click();
  await expect(page.getByText(t('feedback.sent'))).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  expect(feedbackOf(user)).toBe('首頁打不開|1|1');

  resolveFeedback(user, '修好了，請重新整理');
  await page.goto('/notifications');
  await page.getByRole('button', { name: new RegExp(t('notifications.feedback_reply')) }).click();
  await expect(page.getByRole('heading', { name: t('feedback.mine.title') })).toBeVisible();
  await expect(page.getByText('首頁打不開')).toBeVisible();
  await expect(page.getByText('修好了，請重新整理')).toBeVisible();
});
