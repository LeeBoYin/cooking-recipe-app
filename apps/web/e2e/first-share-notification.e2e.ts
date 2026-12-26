import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, draftCook, sql } from './db.ts';
import { loginToApp } from './ui.ts';

// 朋友第一次分享的通知（02 K〈朋友第一次分享〉）

test('朋友第一次分享：通知中心有一則，點了到那一筆；設定裡有這一類的開關', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cookId = draftCook(mei, '番茄炒蛋');
  sql(`update public.cooks set status = 'published', published_at = now() where id = '${cookId}'`);

  await loginToApp(page, an);
  await page.getByRole('button', { name: new RegExp(`^(${t('notifications.bell')}|${t('notifications.hasNew')})`) }).click();
  await page.getByRole('button', { name: /阿美\S*\s*第一次分享料理：\s*番茄炒蛋/ }).click();
  await expect(page).toHaveURL(new RegExp(`/cook/${cookId}`));

  await page.goto('/settings');
  await page.getByRole('button', { name: new RegExp(t('settings.notify.kinds')) }).click();
  const box = page.getByRole('checkbox', { name: t('settings.notify.firstShare') });
  await expect(box).toBeChecked();
  await page.getByText(t('settings.notify.firstShare'), { exact: true }).click();
  await expect(box).not.toBeChecked();
  await expect.poll(() => sql(`select notify ->> 'first_share' from public.user_settings where user_id = '${an.id}'`)).toContain('false');
  await page.screenshot({ path: 'test-results/first-share-settings.png', fullPage: true });
});
