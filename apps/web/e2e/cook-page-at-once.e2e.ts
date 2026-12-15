import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, continueFrom, createUser, publishCook, softDeleteCook } from './db.ts';
import { loginToApp } from './ui.ts';

// 每個畫面影格記一次：做法那一段（有就記它離頁面頂端多遠）與「接著…做」那一行在不在。
// 進頁之後做法的位置不能變，而且做法出現時那一行一定已經在（不是晚到再把做法往下推）
async function recordFrames(page: Page, bodyText: string, originHref: string) {
  await page.addInitScript(
    ({ bodyText, originHref }) => {
      const frames: { top: number | null; origin: boolean }[] = [];
      (window as unknown as { __frames: typeof frames }).__frames = frames;
      const tick = () => {
        const body = Array.from(document.querySelectorAll('*')).find((e) => e.children.length === 0 && e.textContent === bodyText);
        frames.push({
          top: body ? Math.round(body.getBoundingClientRect().top + window.scrollY) : null,
          origin: !!document.querySelector(`a[href="${originHref}"]`),
        });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { bodyText, originHref },
  );
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: { top: number | null; origin: boolean }[] }).__frames);

test('接著朋友做的紀錄：「接著…做」那一行和做法一起出現，做法的位置不再被往下推', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(jie, an);
  befriend(mei, jie);
  const source = publishCook(jie, '紅燒肉', { body: '阿傑的做法。' });
  const cook = publishCook(mei, '我的紅燒肉', { body: '先炒糖色，再下肉。', photoCount: 2 });
  continueFrom(cook, source);

  // 其餘的資料只讀一次（一個資料庫函式），不再各自讀
  const reads = { extras: 0, uses: 0, history: 0, wish: 0, cooked: 0 };
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('/rpc/cook_page_extras')) reads.extras += 1;
    if (url.includes('/rpc/cook_uses')) reads.uses += 1;
    if (url.includes('/rpc/version_history')) reads.history += 1;
    if (url.includes('/rpc/cook_my_wish')) reads.wish += 1;
    if (url.includes('/rpc/cook_my_cooked')) reads.cooked += 1;
  });

  await loginToApp(page, an);
  await recordFrames(page, '先炒糖色，再下肉。', `/cook/${source}`);
  await page.goto(`/cook/${cook}`);
  await expect(page.getByText('先炒糖色，再下肉。')).toBeVisible();
  const origin = page.getByRole('link', { name: t('origin.continue', { name: jie.name, dish: '紅燒肉' }) });
  await expect(origin).toBeVisible();
  await page.waitForTimeout(1000);

  const all = await frames(page);
  const withBody = all.filter((f) => f.top !== null);
  expect(withBody.length).toBeGreaterThan(5);
  // 做法出現的每一個影格，「接著…做」那一行都已經在
  expect(withBody.every((f) => f.origin)).toBe(true);
  // 做法的位置從頭到尾一樣
  expect(new Set(withBody.map((f) => f.top)).size).toBe(1);

  expect(reads).toEqual({ extras: 1, uses: 0, history: 0, wish: 0, cooked: 0 });
});

test('接著一筆我看不到的紀錄做：只寫「一位朋友」，不漏菜名與名字', async ({ page }) => {
  const mei = createUser('阿美');
  const carol = createUser('卡蘿');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(mei, carol);
  const hidden = publishCook(carol, '祕密佛跳牆');
  const cook = publishCook(mei, '我的佛跳牆', { body: '慢慢燉。' });
  continueFrom(cook, hidden);

  await loginToApp(page, an);
  await page.goto(`/cook/${cook}`);
  await expect(page.getByText('慢慢燉。')).toBeVisible();
  await expect(page.getByText(t('origin.continueUnknown'))).toBeVisible();
  const text = await page.locator('main, body').first().innerText();
  expect(text).not.toContain('祕密佛跳牆');
  expect(text).not.toContain(carol.name);
});

test('來源已刪除：行為和以前一樣，寫「一位朋友」', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(jie, an);
  befriend(mei, jie);
  const source = publishCook(jie, '會被刪的菜');
  const cook = publishCook(mei, '接著做的菜', { body: '照著做。' });
  continueFrom(cook, source);
  softDeleteCook(source);

  await loginToApp(page, an);
  await page.goto(`/cook/${cook}`);
  await expect(page.getByText('照著做。')).toBeVisible();
  await expect(page.getByText(t('origin.continueUnknown'))).toBeVisible();
  expect(await page.locator('body').innerText()).not.toContain('會被刪的菜');
});

test('從動態按下去先讀，點進去其餘的資料不再讀第二次', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, '蒜頭雞湯', { photoCount: 1, body: '最後煮滾後收小火。' });

  let extras = 0;
  page.on('request', (req) => {
    if (req.url().includes('/rpc/cook_page_extras')) extras += 1;
  });

  await loginToApp(page, an);
  const link = page.getByRole('article').filter({ hasText: '蒜頭雞湯' }).getByRole('link').filter({ hasText: '蒜頭雞湯' });
  await expect(link).toBeVisible();
  expect(extras).toBe(0);
  const box = (await link.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(() => extras).toBe(1);
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`/cook/${cook}$`));
  await expect(page.getByText('最後煮滾後收小火。')).toBeVisible();
  expect(extras).toBe(1);
});
