import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp, meTab, PHOTO } from './ui.ts';

// 最窄的手機（320px）：頂端列最擠
test('動態的齒輪進設定、返回回到動態原本的位置（320px 寬，頂端列不擠）', async ({ page }) => {
  const width = 320;
  await page.setViewportSize({ width, height: 700 });
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  // 分散在不同天：同一天的會收成一張卡片
  for (let i = 0; i < 6; i++) publishCook(mei, `第${i}道菜`, { daysAgo: 6 - i });
  await loginToApp(page, an);
  const gear = page.getByRole('button', { name: t('feed.settings') });
  const bell = page.getByRole('button', { name: t('notifications.bell') });
  const mark = page.getByRole('button', { name: t('wordmark.home') });
  await expect(gear).toBeVisible();
  const [g, b, m] = await Promise.all([gear.boundingBox(), bell.boundingBox(), mark.boundingBox()]);
  expect(g?.width).toBeGreaterThanOrEqual(44);
  expect(g?.height).toBeGreaterThanOrEqual(44);
  // 鈴鐺在齒輪右邊、緊接著；字標在左邊，彼此不重疊
  expect(b!.x).toBeGreaterThanOrEqual(g!.x + g!.width - 1);
  expect(g!.x).toBeGreaterThanOrEqual(m!.x + m!.width);
  expect(b!.x + b!.width).toBeLessThanOrEqual(width);

  // 往下捲時頂端列會收起，往上輕輕一捲讓它回來。
  // 要等它滑完才點：還在滑的時候點，Playwright 會自己捲動頁面去搆它，App 記到的就是被捲過的位置
  await expect(page.getByRole('article').first()).toBeVisible();
  const nav = page.getByRole('navigation');
  await page.mouse.wheel(0, 500);
  await expect(nav).toHaveAttribute('inert');
  await page.mouse.wheel(0, -40);
  await expect(nav).not.toHaveAttribute('inert');
  await expect.poll(() => gear.evaluate((el) => el.closest('.nav-motion')!.getAnimations().length)).toBe(0);
  const scrollY = () => page.evaluate(() => window.scrollY);
  const y = await scrollY();
  expect(y).toBe(460);
  await gear.click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole('button', { name: t('common.back') }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(scrollY).toBe(y);
});

test('「我和朋友」選大頭貼：裁切的畫面另外下載，選好照片就打開', async ({ page }) => {
  await loginToApp(page, createUser('阿美'));
  await meTab(page).click();
  await page.locator('input[type=file]').first().setInputFiles(PHOTO);
  await expect(page.getByRole('slider')).toBeVisible();
});
