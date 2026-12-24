// 後台的產品數據（02 N、14 第四節）：引導分步驟、功能使用次數、菜名比對預設收合。
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import '../src/i18n/admin.ts';
import { openAdmin } from './admin.ts';
import { sql } from './db.ts';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

// 用一個不會和匯總撞到的未來月份，跑完刪掉
const clean = () => sql(`delete from public.product_metrics_monthly where month = '2090-01';`);

test.beforeAll(() => {
  clean();
  sql(`insert into public.product_metrics_monthly (month, metric, segment, value, sample_size) values
    ('2090-01', 'event:onboarding.step', 'step:install:skip', 3, 2),
    ('2090-01', 'event:push.toggled', 'enabled:true', 4, 2),
    ('2090-01', 'cooks_dish_exact', '', 7, 7)`);
});
test.afterAll(clean);

test('管理員看引導步驟、功能使用次數，菜名比對要點開', async ({ page }) => {
  await openAdmin(page, '/admin/metrics');

  await expect(page.getByRole('row', { name: new RegExp(t('admin.metrics.step.install.skip')) }).getByRole('cell').first()).toHaveText('3');
  await expect(page.getByRole('row', { name: new RegExp(t('admin.metrics.feature.push_enabled')) }).getByRole('cell').first()).toHaveText('4');

  const exact = page.getByRole('rowheader', { name: t('admin.metrics.name.cooks_dish_exact') });
  await expect(exact).toBeHidden();
  await page.getByText(t('admin.metrics.dishMatch.title')).click();
  await expect(exact).toBeVisible();
});
