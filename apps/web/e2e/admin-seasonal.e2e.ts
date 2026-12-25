// 後台的時節卡（02 N）：兩步驟驗證 → 草稿列表 → 預覽卡片與內頁 → 改文字 → 拿掉、放回延伸閱讀 → 操作紀錄。
// 只放草稿（使用者看不到），不影響其他測試的動態。
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import '../src/i18n/admin.ts';
import { openAdmin } from './admin.ts';
import { sql } from './db.ts';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

const clean = () => sql(`delete from public.seasonal_cards where year = 2090; delete from public.seasonal_links where year = 2090;`);

test.beforeAll(() => {
  clean();
  sql(`insert into public.seasonal_cards (year, month, status, source, title, body)
    values (2090, 1, 'draft', 'template', '1 月的當季食材', '1 月到了。');
    insert into public.seasonal_links (year, month, item_name, url, title, source, published_month, position)
    values (2090, 1, '高麗菜', 'https://www.agriharvest.tw/archives/e2e-admin', '冬天的高麗菜特別甜', 'agriharvest', '2025-03', 1),
      (2090, 2, '高麗菜', 'https://www.agriharvest.tw/archives/e2e-admin', '冬天的高麗菜特別甜', 'agriharvest', '2025-03', 1)`);
});
test.afterAll(clean);

test('管理員看草稿的樣子、改標題與短文', async ({ page }) => {
  await openAdmin(page, '/admin/seasonal');

  const item = page.getByRole('listitem').filter({ hasText: t('admin.seasonal.month', { year: 2090, month: 1 }) });
  await expect(item.getByText(t('admin.seasonal.source.template'))).toBeVisible();
  await item.getByRole('button', { name: t('admin.seasonal.open') }).click();

  const title = item.getByLabel(t('admin.seasonal.field.title'));
  await title.fill('冬天的蘿蔔');
  await item.getByLabel(t('admin.seasonal.field.body')).fill('新年快樂。這個月的蘿蔔最甜。');
  // 預覽跟著輸入走
  await expect(item.getByRole('heading', { name: '冬天的蘿蔔' })).toBeVisible();
  await item.getByRole('button', { name: t('admin.seasonal.preview.page') }).click();
  await expect(item.getByRole('heading', { name: t('seasonal.days') })).toBeVisible();
  await expect(item.getByRole('heading', { name: t('seasonal.items') })).toBeVisible();
  // 預覽的食材一樣能點
  await item.getByRole('button', { name: /高麗菜/ }).click();
  await expect(page.getByRole('dialog', { name: '高麗菜' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await item.getByRole('button', { name: t('admin.seasonal.preview.card') }).click();

  await item.getByRole('button', { name: t('admin.seasonal.save') }).click();
  await expect(item.getByRole('status')).toHaveText(t('admin.seasonal.saved'));
  await expect(item.getByText(t('admin.seasonal.edited'), { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('admin-seasonal.png'), fullPage: true });
  expect(sql(`select title || '|' || status from public.seasonal_cards where year = 2090`)).toBe('冬天的蘿蔔|draft');

  // 拿掉、放回延伸閱讀：已經排好的 2 月是同一篇，要一起
  const hidden = () => sql(`select string_agg((hidden_at is not null)::text, ',' order by month) from public.seasonal_links where year = 2090`);
  await expect(item.getByRole('link', { name: '冬天的高麗菜特別甜' })).toHaveAttribute('target', '_blank');
  await item.getByRole('button', { name: t('admin.seasonal.links.hide') }).click();
  await expect(item.getByText(t('admin.seasonal.links.hidden'), { exact: true })).toBeVisible();
  expect(hidden()).toBe('true,true');
  await item.getByRole('button', { name: t('admin.seasonal.links.restore') }).click();
  await expect(item.getByRole('button', { name: t('admin.seasonal.links.hide') })).toBeVisible();
  expect(hidden()).toBe('false,false');

  await page.getByRole('link', { name: t('admin.nav.system') }).click();
  await page.getByRole('link', { name: t('admin.nav.logs') }).click();
  await expect(page.getByText(t('admin.action.seasonal_card.update')).first()).toBeVisible();
  await expect(page.getByText(t('admin.action.seasonal_link.restore')).first()).toBeVisible();
});
