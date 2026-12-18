import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, giveAvatar, publishCook } from './db.ts';
import { loginToApp, tab } from './ui.ts';

test('底部分頁最右邊叫「我和朋友」、用朋友圖示（不是大頭貼）；頁面標題一樣', async ({ page }) => {
  const an = createUser('小安');
  giveAvatar(an);
  await loginToApp(page, an);
  const me = tab(page, t('tab.me'));
  await expect(me).toHaveAccessibleName('我和朋友');
  await expect(me.locator('img')).toHaveCount(0);
  const before = await me.locator('svg path').first().getAttribute('d');
  await me.click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole('heading', { level: 1, name: '我和朋友' })).toBeAttached();
  // 選取中換成實心版
  expect(await me.locator('svg path').first().getAttribute('d')).not.toBe(before);
  // 這一頁沒有設定的齒輪；自己的頭像、編輯照舊
  await expect(page.getByRole('button', { name: t('feed.settings') })).toHaveCount(0);
  await expect(page.getByRole('button', { name: t('me.name.edit') })).toBeVisible();
  await expect(page.getByRole('button', { name: t('me.avatar.change') })).toBeVisible();
});

for (const width of [320, 375]) {
  test(`動態的齒輪進設定、返回回到動態原本的位置（${width}px 寬，頂端列不擠）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    const mei = createUser('阿美');
    const an = createUser('小安');
    befriend(mei, an);
    for (let i = 0; i < 6; i++) publishCook(mei, `第${i}道菜`);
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

    // 等清單排好、捲動停穩；往下捲時頂端列會收起，往上輕輕一捲讓它回來
    await expect(page.getByRole('article').first()).toBeVisible();
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(500);
    await page.mouse.wheel(0, -40);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(460);
    await expect(gear).toBeVisible();
    const y = 460;
    await gear.click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByRole('button', { name: t('common.back') }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
  });
}

test('直接打開 /settings 按返回：去動態', async ({ page }) => {
  await loginToApp(page, createUser('小安'));
  await page.goto('/settings');
  await page.getByRole('button', { name: t('common.back') }).click();
  await expect(page).toHaveURL(/\/$/);
});
