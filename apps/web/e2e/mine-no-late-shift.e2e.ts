import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, draftCook, publishCook } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 把符合的請求卡住，直到 release()。時間點（誰先誰後）用卡住回應來控制，不靠請求分成幾批或固定等待
async function hold(page: Page, url: string | RegExp) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await gate;
    await route.continue();
  });
  return { release };
}

const nextFrames = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test('「我的菜」草稿列比照片牆晚到：照片牆等草稿列，一起出現，第一格的位置不變', async ({ page }) => {
  const viewer = createUser('小安');
  publishCook(viewer, '滷肉飯');
  draftCook(viewer, '寫到一半的菜');

  const drafts = await hold(page, /\/rest\/v1\/cooks\?.*status=eq\.draft/);
  await loginToApp(page, viewer);

  // 每一幀記下第一格的位置，與草稿列有沒有出現
  await page.evaluate(
    ({ tileName, draftName }) => {
      const log: { tile: number | null; draft: boolean }[] = [];
      (window as unknown as { __log: typeof log }).__log = log;
      const tick = () => {
        const tile = document.querySelector(`a[aria-label="${tileName}"]`);
        const draft = [...document.querySelectorAll('button, a, [role=button]')].some((e) => e.textContent?.includes(draftName));
        log.push({ tile: tile ? Math.round(tile.getBoundingClientRect().top) : null, draft });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { tileName: '滷肉飯', draftName: t('mine.drafts') },
  );

  const published = page.waitForResponse((r) => /\/rest\/v1\/cooks\?.*status=eq\.published/.test(r.url()));
  await tab(page, t('tab.mine')).click();
  await published;
  await nextFrames(page);

  // 照片牆的資料已經回來，草稿還沒：不畫照片牆、也沒有草稿列，只有骨架
  await expect(page.getByRole('link', { name: '滷肉飯' })).toHaveCount(0);
  await expect(page.locator('.skeleton').first()).toBeVisible();

  drafts.release();
  await expect(page.getByRole('link', { name: '滷肉飯' })).toBeVisible();
  await expect(page.getByText(t('mine.drafts'))).toBeVisible();
  await nextFrames(page);

  const log = await page.evaluate(() => (window as unknown as { __log: { tile: number | null; draft: boolean }[] }).__log);
  const withTile = log.filter((x) => x.tile !== null);
  expect(withTile.length).toBeGreaterThan(0);
  // 第一格一出現，草稿列就在了；之後位置沒有動過
  expect(withTile.every((x) => x.draft)).toBe(true);
  expect(new Set(withTile.map((x) => x.tile)).size).toBe(1);
});

test('「我的菜」沒有草稿：不留空白，照片牆在切換列正下方', async ({ page }) => {
  const viewer = createUser('小安');
  publishCook(viewer, '滷肉飯');
  await loginToApp(page, viewer);
  await tab(page, t('tab.mine')).click();
  const tile = page.getByRole('link', { name: '滷肉飯' });
  await expect(tile).toBeVisible();
  await expect(page.getByText(t('mine.drafts'))).toHaveCount(0);
  const [tabs, first] = await Promise.all([page.getByRole('tablist', { name: t('mine.view.label') }).boundingBox(), tile.boundingBox()]);
  // 切換列到第一個月份標題、照片格之間只有幾十 px，沒有多出一塊草稿列的高度
  expect(first!.y - (tabs!.y + tabs!.height)).toBeLessThan(80);
});

test('點「拼一張」，程式還在下載：看得到同形的骨架，不是空白', async ({ page }) => {
  const viewer = createUser('小安');
  publishCook(viewer, '滷肉飯');

  const chunk = await hold(page, /\/assets\/FootprintPage[^/]*\.js/);
  await loginToApp(page, viewer);
  await tab(page, t('tab.mine')).click();
  await page.getByRole('button', { name: t('card.footprint.pageTitle') }).click();

  await expect(page).toHaveURL(/\/mine\/footprint$/);
  // 返回列在，預覽框與切換列是骨架（真的頁面有 tablist）
  await expect(page.getByText(t('card.footprint.pageTitle'))).toBeVisible();
  await expect(page.locator('.skeleton').first()).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCount(0);

  chunk.release();
  await expect(page.getByRole('tablist', { name: t('card.range.label') })).toBeVisible();
  await expect(page.locator('.skeleton')).toHaveCount(0);
});

test('打開自己的紀錄時先在背景下載「做成圖卡」的程式，點下去不用等', async ({ page }) => {
  const viewer = createUser('小安');
  const cook = publishCook(viewer, '滷肉飯');
  const loaded = page.waitForRequest((r) => /\/assets\/CookCardPage[^/]*\.js/.test(r.url()));
  await loginToApp(page, viewer);
  await page.goto(`/cook/${cook}`);
  await loaded;
});
