// 時節卡（02 G）：動態裡的卡片 → 內頁 → 上下個月與所有月份；設定裡的推播開關。
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, sql } from './db.ts';
import { loginToApp } from './ui.ts';

// 發佈的時節卡會出現在那個月以前加入的每個人的動態，可能讓別的測試多出卡片：這一支排在其他測試之後（playwright.config.ts），跑完清掉。
test.describe.configure({ mode: 'serial' });

const clean = () =>
  sql(`
delete from public.posts where id in (select id from public.seasonal_cards where year = 2026 and month in (1, 2));
delete from public.seasonal_cards where year = 2026 and month in (1, 2);
delete from public.calendar_days where date = '2026-01-05';
`);

test.afterAll(clean);

test.beforeAll(() => {
  // 發佈 2026 年 1、2 月；日曆給 1 月的一個節氣
  sql(`
insert into public.calendar_days (date, solar_term, solar_term_at, lunar_month, lunar_day, lunar_leap, day_off)
values ('2026-01-05', '小寒', '16:23', 11, 17, false, false)
on conflict (date) do nothing;
select private.publish_seasonal_card('2026-01-01 00:00+00');
select private.publish_seasonal_card('2026-02-01 00:00+00');
`);
});

test('從動態點進時節卡，換月份與看所有月份', async ({ page }) => {
  const user = createUser('時節');
  // 動態從加入的那個月開始放時節卡：讓這個人 1 月就加入（加入時間平常改不了，這個連線先不跑觸發器）
  sql(`
set session_replication_role = replica;
update public.user_profiles set created_at = '2026-01-01 00:00+08' where user_id = '${user.id}';
`);
  await loginToApp(page, user);

  // 還沒有自己的紀錄：時節卡之外，空畫面的入口照樣在
  await expect(page.getByRole('button', { name: t('add.record'), exact: true })).toBeVisible();

  await page.locator('a[href="/seasonal/2026/1"]').click();
  await expect(page.getByRole('heading', { name: t('seasonal.days') })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: '小寒' })).toBeVisible();
  await expect(page.getByRole('heading', { name: t('seasonal.items') })).toBeVisible();

  // 進內頁的轉場還在播時點不到
  await expect(page.locator('html')).not.toHaveAttribute('data-vt');
  await page.getByRole('button', { name: t('seasonal.next') }).click();
  await expect(page).toHaveURL(/\/seasonal\/2026\/2$/);
  await expect(page.getByRole('button', { name: t('seasonal.prev') })).toBeVisible();

  await page.getByRole('button', { name: t('seasonal.allMonths') }).click();
  await page.getByRole('button', { name: t('seasonal.monthLabel', { month: 1 }), exact: true }).click();
  await expect(page).toHaveURL(/\/seasonal\/2026\/1$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 換了幾個月份都在同一頁，返回一次就回到動態
  await expect(page.locator('html')).not.toHaveAttribute('data-vt');
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
});

test('設定裡可以關掉時節卡的推播', async ({ page }) => {
  const user = createUser('時節');
  await loginToApp(page, user);
  await page.goto('/settings');
  await page.getByRole('button', { name: t('settings.notify.kinds') }).click();
  const box = page.getByRole('checkbox', { name: t('settings.notify.seasonalCard') });
  await expect(box).toBeChecked();
  await page.getByText(t('settings.notify.seasonalCard')).click();
  await expect(box).not.toBeChecked();
  await expect.poll(() => sql(`select notify ->> 'seasonal_card' from public.user_settings where user_id = '${user.id}'`)).toBe('false');
});
