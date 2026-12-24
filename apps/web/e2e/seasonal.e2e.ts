// 時節卡（02 G）：動態裡的卡片 → 內頁 → 上下個月與所有月份；設定裡的推播開關。
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { back, recordWatchers } from './back.ts';
import { createUser, sql } from './db.ts';
import { loginToApp } from './ui.ts';

// 發佈的時節卡會出現在那個月以前加入的每個人的動態，可能讓別的測試多出卡片：這一支排在其他測試之後（playwright.config.ts），跑完清掉。
test.describe.configure({ mode: 'serial' });

const clean = () =>
  sql(`
delete from public.posts where id in (select id from public.seasonal_cards where year = 2026 and month in (1, 2));
delete from public.seasonal_cards where year = 2026 and month in (1, 2);
delete from public.calendar_days where date = '2026-01-05';
delete from public.seasonal_links where year = 2026 and month in (1, 2);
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
insert into public.seasonal_links (year, month, item_name, url, title, source, published_month, position, hidden_at) values
  (2026, 1, '高麗菜', 'https://www.agriharvest.tw/archives/e2e-1', '冬天的高麗菜特別甜', 'agriharvest', '2025-03', 1, null),
  (2026, 1, '高麗菜', 'https://kmweb.moa.gov.tw/e2e-2', '高麗菜的百變神功', 'kmweb', null, 2, null),
  (2026, 1, '高麗菜', 'https://www.foodnext.net/e2e-3', '拿掉的那篇', 'foodnext', null, 3, now());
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

test('食材卡片點開看介紹，返回關閉；沒有介紹的不能點', async ({ page }) => {
  const user = createUser('時節');
  await recordWatchers(page);
  await loginToApp(page, user);
  await page.goto('/seasonal/2026/1');
  await expect(page.getByText(t('seasonal.itemsHint'))).toBeVisible();
  await page.getByRole('button', { name: /高麗菜/ }).click();

  const sheet = page.getByRole('dialog', { name: '高麗菜' });
  await expect(sheet.getByText(t('seasonal.guide.pick'))).toBeVisible();
  await expect(sheet.getByRole('heading', { name: t('seasonal.guide.makes') })).toBeVisible();
  // 字典裡這一樣有照片，抽屜不顯示
  await expect(sheet.locator('img, figure')).toHaveCount(0);

  // 延伸閱讀：拿掉的不出現，用新分頁打開
  await expect(sheet.getByRole('heading', { name: t('seasonal.guide.links') })).toBeVisible();
  await expect(sheet.getByRole('link')).toHaveCount(2);
  const first = sheet.getByRole('link', { name: /冬天的高麗菜特別甜/ });
  await expect(first).toContainText('農傳媒・2025 年 3 月');
  await expect(first).toHaveAttribute('href', 'https://www.agriharvest.tw/archives/e2e-1');
  await expect(first).toHaveAttribute('target', '_blank');
  await expect(first).toHaveAttribute('rel', 'noopener noreferrer');

  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/seasonal\/2026\/1$/);

  // 沒有文章的食材：整個區塊不出現
  await page.getByRole('button', { name: /白蘿蔔/ }).click();
  await expect(page.getByRole('dialog', { name: '白蘿蔔' }).getByRole('heading', { name: t('seasonal.guide.makes') })).toBeVisible();
  await expect(page.getByRole('heading', { name: t('seasonal.guide.links') })).toHaveCount(0);

  // 沒有介紹的食材：不是按鈕，也沒有箭頭。字典之後每一樣都會有介紹，所以在這裡把豌豆莢的拿掉
  await page.route('**/rest/v1/dict_ingredient_guides*', async (route) => {
    const response = await route.fetch();
    const rows = (await response.json()) as { data: { name: string } }[];
    await route.fulfill({ response, json: rows.filter((row) => row.data.name !== '豌豆莢') });
  });
  await page.goto('/seasonal/2026/2');
  const card = page.getByRole('listitem').filter({ hasText: '豌豆莢' });
  await expect(card).toBeVisible();
  // 同一頁有介紹的已經變成按鈕，才看得出沒有的那張真的沒有
  await expect(page.getByRole('button', { name: /白蘿蔔/ })).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
  await expect(card.locator('svg')).toHaveCount(1); // 只剩食材的插圖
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
