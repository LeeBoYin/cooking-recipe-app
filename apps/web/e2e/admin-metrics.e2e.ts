// 後台的數據（02 N、14 第四節）：社群與參與有好壞的判斷、圖看得到數字、滑過與鍵盤看別的時間點；
// 功能頁選月份、引導分步驟、功能使用次數、菜名比對預設收合；手機寬度不左右捲。
import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import '../src/i18n/admin.ts';
import { openAdmin } from './admin.ts';
import { befriend, createUser, publishCook, sql } from './db.ts';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

// 這個檔案的測試共用下面寫進資料庫的數字：放在同一個 worker 依序跑，不然兩邊會搶著寫入與刪除
test.describe.configure({ mode: 'default' });

// 用一個不會和匯總撞到的未來月份，跑完刪掉
const clean = () => sql(`delete from public.product_metrics_monthly where month in ('2089-12', '2090-01');`);

test.beforeAll(() => {
  clean();
  sql(`insert into public.product_metrics_monthly (month, metric, segment, value, sample_size) values
    ('2089-12', 'event:onboarding.step', 'step:install:skip', 8, 2),
    ('2090-01', 'event:onboarding.step', 'step:install:skip', 3, 2),
    ('2090-01', 'event:push.toggled', 'enabled:true', 4, 2),
    ('2090-01', 'cooks_dish_exact', '', 7, 7)`);
});
test.afterAll(clean);

const item = (page: Page, text: string) => page.getByRole('main').getByRole('listitem').filter({ hasText: text });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('功能：看引導步驟、功能使用次數，可以換月份；菜名比對要點開', async ({ page }) => {
  await openAdmin(page, '/admin/features');
  const skip = item(page, t('admin.metrics.step.install.skip'));
  await expect(skip).toContainText('3');
  await expect(item(page, t('admin.metrics.feature.push_enabled').split('：')[1]!)).toContainText('4');
  await page.getByLabel(t('admin.metrics.month')).selectOption('2089-12');
  await expect(skip).toContainText('8');
  await page.getByLabel(t('admin.metrics.month')).selectOption('2090-01');

  const exact = item(page, t('admin.metrics.name.cooks_dish_exact'));
  await expect(exact).toBeHidden();
  await page.getByText(t('admin.metrics.dishMatch.title')).click();
  await expect(exact).toContainText('7');
});

test('社群與參與：從總覽的摘要點進去；圖用鍵盤看別的時間點；手機不左右捲', async ({ page }) => {
  const [a, b] = [createUser('阿美'), createUser('阿傑')];
  befriend(a, b);
  publishCook(a, '番茄炒蛋');
  sql(`insert into public.product_events (analytics_id, session_id, name, screen, app_version, platform, installed, at)
    select analytics_id, gen_random_uuid(), 'app.open', 'home', '1.0', 'ios', true, now() - make_interval(days => d)
    from public.analytics_identities, unnest(array[0, 1, 2]) d where user_id = '${a.id}'`);

  await openAdmin(page, '/admin');
  const main = page.getByRole('main');
  await main.getByRole('link', { name: t('admin.summary.title') }).click();
  await expect(page).toHaveURL('/admin/metrics');
  for (const id of ['active', 'join', 'community', 'interaction', 'retention'] as const) {
    await expect(main.getByRole('heading', { name: t(`admin.engage.${id}.title`) })).toBeVisible();
  }
  await expect(item(page, t('admin.engage.item.installed')).filter({ hasText: /\d+%（\d+／\d+）/ })).toBeVisible();

  // 好壞：最上面有摘要，每一塊有狀態的文字，判斷的依據點開看得到出處
  await expect(main.getByRole('heading', { name: t('admin.signal.title') })).toBeVisible();
  const push = item(page, t('admin.signal.name.push')).filter({ hasText: /不錯|普通|留意|太少/ }).last();
  await expect(push).toBeVisible();
  const basis = main.getByText(t('admin.signal.basis.push'));
  await expect(basis).toBeHidden();
  await main.getByText(t('admin.signal.basis'), { exact: true }).nth(1).click();
  await expect(basis).toBeVisible();

  const chart = main.getByRole('slider', { name: t('admin.engage.trend.dau') });
  const latest = await chart.getAttribute('aria-valuetext');
  await chart.press('ArrowLeft');
  await expect(chart).not.toHaveAttribute('aria-valuetext', latest!);
  await main.getByRole('button', { name: t('admin.engage.kind.wau') }).click();
  await expect(main.getByRole('slider', { name: t('admin.engage.trend.wau') })).toBeVisible();

  await main.getByText(t('admin.engage.table.weekly')).click();
  await expect(main.getByRole('table').getByRole('row')).toHaveCount(13);

  await page.setViewportSize({ width: 360, height: 780 });
  expect(await fits(page)).toBe(true);
  await page.goto('/admin/features');
  await expect(page.getByLabel(t('admin.metrics.month'))).toBeVisible();
  expect(await fits(page)).toBe(true);
});
