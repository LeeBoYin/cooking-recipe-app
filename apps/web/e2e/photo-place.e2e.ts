import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 照片輪播停在第幾張（從 1 起算）；畫面上只有一個輪播
const shown = (page: Page) =>
  page.locator('.snap-x').evaluate((el) => Math.round(el.scrollLeft / el.clientWidth) + 1);
const swipeTo = async (page: Page, n: number) => {
  await page.locator('.snap-x').evaluate((el, i) => el.scrollTo({ left: i * el.clientWidth, behavior: 'instant' }), n - 1);
  await expect.poll(() => shown(page)).toBe(n);
  // 等 App 處理完這次捲動（圓點跟上）
  await expect(page.locator('.snap-x').locator('xpath=ancestor::*[.//span[contains(@class,"size-1.5")]][1]').locator('span.size-1\\.5').nth(n - 1)).toHaveClass(/bg-ink/);
};
const openCard = (page: Page) => page.getByRole('article').getByText('紅燒肉', { exact: true }).click();
const heading = (page: Page) => page.getByRole('heading', { level: 2, name: '紅燒肉' });
const back = (page: Page) => page.getByRole('button', { name: t('common.back') }).click();

async function openFeed(page: Page) {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, '紅燒肉', { photoCount: 5 });
  await loginToApp(page, an);
  await expect(page.getByRole('article')).toHaveCount(1);
  return { cook, mei };
}

test('動態看到第 3 張：點進去直接是第 3 張；滑到第 5 張再返回，動態停在第 5 張', async ({ page }) => {
  await openFeed(page);
  await swipeTo(page, 3);
  // 進頁之後每個影格記一次輪播的位置：不能先出現第 1 張再跳過去
  await page.evaluate(() => {
    const seen: number[] = [];
    (window as unknown as { __seen: number[] }).__seen = seen;
    const tick = () => {
      const el = document.querySelector('.snap-x');
      if (el && el.clientWidth > 0) seen.push(Math.round(el.scrollLeft / el.clientWidth) + 1);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const seen = () => page.evaluate(() => [...new Set((window as unknown as { __seen: number[] }).__seen.splice(0))]);

  await openCard(page);
  await expect(heading(page)).toBeVisible();
  expect(await shown(page)).toBe(3);
  expect(await seen()).toEqual([3]);

  await swipeTo(page, 5);
  await seen();
  await back(page);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  expect(await shown(page)).toBe(5);
  expect(await seen()).toEqual([5]);

  // 滑回第 1 張也接得上
  await openCard(page);
  await expect(heading(page)).toBeVisible();
  await swipeTo(page, 1);
  await back(page);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  expect(await shown(page)).toBe(1);
});

test('料理頁還在讀的時候滑了照片：讀完停在同一張', async ({ page }) => {
  await openFeed(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/rest/v1/rpc/cook_page_extras*', async (route) => {
    await held;
    await route.continue();
  });
  await openCard(page);
  // 網址比畫面早換：等料理頁的頂端列出現，不然滑到的還是動態的卡片
  await expect(page.getByRole('heading', { level: 1, name: '紅燒肉' })).toBeVisible();
  await expect(heading(page)).toHaveCount(0);
  await swipeTo(page, 4);
  release();
  await expect(heading(page)).toBeVisible();
  expect(await shown(page)).toBe(4);
});

test('從料理頁再往下一層、切到別的分頁，回來都停在同一張', async ({ page }) => {
  const { mei } = await openFeed(page);
  await openCard(page);
  await expect(heading(page)).toBeVisible();
  await swipeTo(page, 4);
  await page.getByRole('button', { name: mei.name }).or(page.getByRole('link', { name: mei.name })).first().click();
  await expect(heading(page)).toHaveCount(0);
  await back(page);
  await expect(heading(page)).toBeVisible();
  expect(await shown(page)).toBe(4);

  await back(page);
  await tab(page, t('tab.me')).click();
  await expect(page).toHaveURL(/\/me$/);
  await tab(page, t('tab.feed')).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  expect(await shown(page)).toBe(4);
});

test('從照片牆點進去從第 1 張開始，也不影響動態停的那一張', async ({ page }) => {
  const mei = createUser('阿美');
  publishCook(mei, '紅燒肉', { photoCount: 5 });
  await loginToApp(page, mei);
  await expect(page.getByRole('article')).toHaveCount(1);
  await swipeTo(page, 3);
  await tab(page, t('tab.mine')).click();
  await page.getByRole('link', { name: '紅燒肉' }).first().click();
  await expect(heading(page)).toBeVisible();
  expect(await shown(page)).toBe(1);
  await swipeTo(page, 2);
  await back(page);
  await tab(page, t('tab.feed')).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  expect(await shown(page)).toBe(3);
});
