import { newId } from '@zhusha/core';
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, sql } from './db.ts';
import { loginToApp } from './ui.ts';

// 草稿列表先說清楚幾天沒修改會刪；快到期的那篇寫出日期，剛寫的不寫
test('草稿列表寫出期限，快到期的那篇寫出哪一天之後刪', async ({ page }) => {
  const user = createUser('小安');
  sql(`insert into public.cooks (id, user_id, title, cooked_on, updated_at) values
    ('${newId()}', '${user.id}', '剛寫的湯', current_date, now()),
    ('${newId()}', '${user.id}', '放很久的滷肉', current_date, now() - interval '25 days');`);
  await loginToApp(page, user);
  await page.goto('/drafts');

  await expect(page.getByText(t('drafts.expiryRule', { days: 30 }))).toBeVisible();
  const soon = /\d+ 月 \d+ 日後會自動刪除/;
  await expect(page.getByRole('button', { name: /放很久的滷肉/ })).toContainText(soon);
  await expect(page.getByRole('button', { name: /剛寫的湯/ })).not.toContainText(soon);
});
