import { expect, test } from '@playwright/test';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

test('動態卡片按下去（還沒放開）就先讀紀錄，點進去不再讀同一筆', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, '蒜頭雞湯', { photoCount: 2, body: '最後煮滾後收小火。' });

  // 紀錄、照片列與其餘資料（cook_page_extras）的讀取請求（PostgREST 的網址帶 id=eq.<id> / owner_id=eq.<id>）
  const reads = { cook: 0, photos: 0, extras: 0 };
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('/rest/v1/cooks?') && url.includes(`id=eq.${cook}`)) reads.cook += 1;
    if (url.includes('/rest/v1/photos?') && url.includes(`owner_id=eq.${cook}`)) reads.photos += 1;
    if (url.includes('/rpc/cook_page_extras')) reads.extras += 1;
  });

  await loginToApp(page, an);
  const link = page.getByRole('article').filter({ hasText: '蒜頭雞湯' }).getByRole('link').filter({ hasText: '蒜頭雞湯' });
  await expect(link).toBeVisible();
  expect(reads).toEqual({ cook: 0, photos: 0, extras: 0 });

  // 手指按下、不放開：已經發出請求
  const box = (await link.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(() => reads.cook).toBe(1);
  await expect.poll(() => reads.photos).toBe(1);
  await expect.poll(() => reads.extras).toBe(1);

  // 放開（點下去）：進到紀錄頁，同一筆不再讀第二次
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`/cook/${cook}$`));
  await expect(page.getByText('最後煮滾後收小火。')).toBeVisible();
  expect(reads).toEqual({ cook: 1, photos: 1, extras: 1 });
});
