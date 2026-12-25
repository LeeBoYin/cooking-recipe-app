// 後台的總覽與 6 頁（02 N）：待處理的每一項點得到對的頁、都處理完了、處理一項後導覽的數字重讀、
// 錯誤紀錄、使用者的「⋯」、產生邀請、手機寬度的導覽。
import { randomBytes } from 'node:crypto';
import { newId } from '@zhusha/core';
import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import '../src/i18n/admin.ts';
import { openAdmin } from './admin.ts';
import { createUser, publishCook, sql } from './db.ts';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

const nav = (page: Page) => page.getByRole('navigation', { name: t('admin.title') });
const navLink = (page: Page, name: string) => nav(page).getByRole('link', { name });

// 改掉總覽回來的統計：本機資料庫是大家共用的，「什麼都沒有」和「很多」用真的資料做不出來
async function mockOverview(page: Page, patch: Record<string, unknown>) {
  await page.route('**/functions/v1/admin', async (route) => {
    if (route.request().postDataJSON()?.action !== 'get_overview') return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { data: Record<string, unknown> };
    await route.fulfill({ response, json: { data: { ...body.data, ...patch } } });
  });
}

test('待處理的每一項點得到對的頁；處理完導覽跟著更新', async ({ page }) => {
  const tag = randomBytes(3).toString('hex');
  const user = createUser('回報的人');
  const dish = `${tag}怪怪湯`;
  const kind = `e2e_${tag}`;
  // 下個月的草稿：本機已經有就用原本的
  const month = sql(`select to_char((now() at time zone 'Asia/Taipei')::date + interval '1 month', 'YYYY-MM')`);
  const [y, m] = month.split('-').map(Number);
  const card = sql(`insert into public.seasonal_cards (year, month, status, source, title, body)
    values (${y}, ${m}, 'draft', 'template', '測試的草稿', '測試的短文。') on conflict (year, month) do nothing returning id`);
  sql('update public.app_config set errors_seen_at = null where id');
  sql(`insert into public.feedback (id, user_id, kind, message, app_version, platform, installed)
      values ('${newId()}', '${user.id}', 'bug', '${tag} 打不開', '1.0', 'ios', true);
    insert into public.ai_usage_alerts (user_id, kind, dedupe_key) values ('${user.id}', 'rate_limited', '${tag}');
    insert into public.error_logs (source, kind, location, severity, app_version, platform, count, analytics_id)
      values ('client', '${kind}', '/feed', 'critical', '1.0', 'ios', 2, gen_random_uuid()), ('client', '${kind}', '/feed', 'critical', '1.0', 'ios', 3, gen_random_uuid());`);
  // 兩個人寫過的菜名。用真的紀錄匯總：別的測試也會重新匯總，直接寫進匯總表會被洗掉
  for (const name of ['阿美', '阿傑']) publishCook(createUser(name), dish);
  sql('select private.refresh_unmatched_dish_names()');
  try {
    await openAdmin(page, '/admin');
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: t('admin.todo.feedback') })).toBeVisible();
    await expect(main.getByRole('progressbar')).toHaveCount(4);
    await page.screenshot({ path: test.info().outputPath('admin-overview.png'), fullPage: true });

    const targets = [
      { link: t('admin.health.title'), url: '/admin/errors', page: t('admin.nav.system'), tab: t('admin.nav.errors') },
      { link: t('admin.todo.feedback'), url: '/admin/feedback', page: t('admin.nav.feedback'), tab: null },
      { link: t('admin.todo.seasonal', { month: m! }), url: '/admin/seasonal', page: t('admin.nav.content'), tab: t('admin.nav.seasonal') },
      { link: t('admin.todo.dishes'), url: '/admin/dictionary', page: t('admin.nav.content'), tab: t('admin.nav.dictionary') },
      { link: t('admin.todo.alerts'), url: '/admin/ai', page: t('admin.nav.system'), tab: t('admin.nav.ai') },
      { link: t('admin.summary.title'), url: '/admin/metrics', page: t('admin.nav.data'), tab: t('admin.nav.metrics') },
    ];
    for (const target of targets) {
      await main.getByRole('link', { name: target.link }).click();
      await expect(page).toHaveURL(target.url);
      await expect(navLink(page, target.page)).toHaveAttribute('aria-current', 'page');
      if (target.tab) {
        await expect(page.getByRole('navigation', { name: target.page }).getByRole('link', { name: target.tab })).toHaveAttribute('aria-current', 'page');
      }
      await navLink(page, t('admin.nav.overview')).click();
      await expect(page).toHaveURL('/admin');
    }

    // 錯誤紀錄：不同分析 ID 的同一種合成一列；最上面列出目前的狀況。
    // 上面從待處理點進去時已經算看過，清掉才看得到第一次打開的樣子
    sql('update public.app_config set errors_seen_at = null where id');
    await navLink(page, t('admin.nav.system')).click();
    const row = page.getByRole('listitem').filter({ hasText: kind });
    await expect(row).toHaveCount(1);
    await expect(row.getByText(t('admin.errors.count', { n: 5 }))).toBeVisible();
    await expect(row.getByText(t('admin.errors.critical'))).toBeVisible();
    // 打開就算看過：這一次仍列出原本的狀況
    await expect(page.getByRole('alert').filter({ hasText: t('admin.health.new_critical') })).toBeVisible();
    await expect.poll(() => sql('select errors_seen_at is not null from public.app_config')).toBe('t');
    await page.screenshot({ path: test.info().outputPath('admin-errors.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: test.info().outputPath('admin-errors-mobile.png') });
    await page.setViewportSize({ width: 1280, height: 900 });

    // 看過錯誤紀錄之後，總覽不再列嚴重錯誤；回到錯誤紀錄也不列，清單還在
    await navLink(page, t('admin.nav.overview')).click();
    await expect(page.getByRole('main').getByRole('progressbar')).toHaveCount(4);
    await expect(page.getByRole('main').getByText(t('admin.health.new_critical'))).toHaveCount(0);
    await navLink(page, t('admin.nav.system')).click();
    await expect(row).toHaveCount(1);
    await expect(page.getByText(t('admin.health.new_critical'))).toHaveCount(0);

    // 標成已看過：導覽的數字馬上重讀，不等一分鐘
    await navLink(page, t('admin.nav.content')).click();
    await page.getByRole('link', { name: t('admin.nav.dictionary') }).click();
    const reread = page.waitForRequest((r) => r.url().includes('/functions/v1/admin') && r.postDataJSON()?.action === 'get_overview');
    await page.getByRole('listitem').filter({ hasText: dish }).getByRole('button', { name: t('admin.dict.action.seen') }).click();
    await reread;
  } finally {
    if (card) sql(`delete from public.seasonal_cards where id = '${card}'`);
    sql(`delete from public.error_logs where kind = '${kind}';
      delete from public.ai_usage_alerts where user_id = '${user.id}';
      delete from public.feedback where user_id = '${user.id}'`);
  }
});

test('什麼都沒有時寫都處理完了；導覽不寫數字', async ({ page }) => {
  await mockOverview(page, { health_problems: [], new_feedback: 0, seasonal_draft: null, unmatched_new: 0, open_ai_alerts: 0 });
  await openAdmin(page, '/admin');
  await expect(page.getByText(t('admin.todo.none'))).toBeVisible();
  await expect(nav(page)).not.toContainText(/\d/);
});

test('手機：數字很大時 6 項也放得下，不用左右捲；快滿了標出來', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await mockOverview(page, {
    health_problems: ['backup_stale', 'cron_failed'],
    new_feedback: 120,
    seasonal_draft: { year: 2027, month: 1, publish_on: '2027-01-01' },
    unmatched_new: 100,
    open_ai_alerts: 100,
    registered_users: 27,
    pending_invites: 1,
    max_users: 30,
  });
  await openAdmin(page, '/admin');
  await expect(navLink(page, t('admin.nav.feedback'))).toContainText('99+');
  await expect(page.getByText(t('admin.capacity.near'))).toHaveCount(1);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(await fits()).toBe(true);
  const last = await navLink(page, t('admin.nav.system')).boundingBox();
  expect(last!.x + last!.width).toBeLessThanOrEqual(360);
  await page.screenshot({ path: test.info().outputPath('admin-overview-mobile.png'), fullPage: true });
  for (const name of [t('admin.nav.friends'), t('admin.nav.content'), t('admin.nav.system')]) {
    await navLink(page, name).click();
    await expect(navLink(page, name)).toHaveAttribute('aria-current', 'page');
    expect(await fits()).toBe(true);
  }
});

test('朋友：從「⋯」停用與恢復；產生邀請連結', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const user = createUser('小華');
  sql(`update public.user_profiles set ai_paused = true where user_id = '${user.id}'`);
  await openAdmin(page, '/admin');
  await navLink(page, t('admin.nav.friends')).click();
  await expect(page).toHaveURL('/admin/users');
  await expect(page.getByLabel(t('admin.settings.maxUsers'))).toHaveValue(sql('select max_users from public.app_config'));

  const row = page.getByRole('listitem').filter({ hasText: user.email });
  const more = row.getByRole('button', { name: t('admin.user.more', { name: user.name }) });
  await expect(row.getByText(t('admin.ai.alerts.paused'))).toBeVisible();
  expect((await row.boundingBox())!.height).toBeLessThan(64); // 手機最多兩行
  await page.screenshot({ path: test.info().outputPath('admin-users-mobile.png') });
  await more.click();
  await page.getByRole('button', { name: t('admin.ai.resume') }).click();
  await expect(row.getByText(t('admin.ai.alerts.paused'))).toHaveCount(0);

  await more.click();
  await page.getByRole('button', { name: t('admin.user.suspend') }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: t('admin.user.suspend') }).click();
  await expect(row.getByText(t('admin.user.status.suspended'))).toBeVisible();
  await more.click();
  await page.getByRole('button', { name: t('admin.user.restore') }).click();
  await expect(row.getByText(t('admin.user.status.suspended'))).toHaveCount(0);

  await page.getByRole('link', { name: t('admin.nav.invites') }).click();
  await expect(page).toHaveURL('/admin/invites');
  const note = `邀請${user.name}`;
  await page.getByLabel(t('admin.invite.note')).fill(note);
  await page.getByRole('button', { name: t('admin.invite.create.submit') }).click();
  await expect(page.getByRole('textbox', { name: t('admin.link.message') })).toHaveValue(/\/invite\//);
  const invite = page.getByRole('listitem').filter({ hasText: note });
  for (const name of [t('admin.invite.regenerate'), t('admin.invite.extend'), t('admin.invite.revoke')]) {
    await expect(invite.getByRole('button', { name })).toBeVisible();
  }
});
