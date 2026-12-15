import { expect, test } from '@playwright/test';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

test('照片網址記在手機：重開 App 沿用同一個網址', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  publishCook(mei, '蒜頭雞湯', { photoCount: 2 });

  await loginToApp(page, an);
  const card = page.getByRole('article').filter({ hasText: '蒜頭雞湯' });
  await expect(card.getByText('蒜頭雞湯')).toBeVisible();
  const stored = () => page.evaluate(() => localStorage.getItem('photo-urls:v1'));
  // 簽好的網址晚一秒內存進手機
  await expect.poll(stored).not.toBeNull();
  const before = JSON.parse((await stored()) as string) as [string, { url: string }][];
  expect(before.length).toBeGreaterThan(0);

  // 重開 App：同一批照片拿到同一個網址
  await page.reload();
  await expect(page.getByRole('article').filter({ hasText: '蒜頭雞湯' }).getByText('蒜頭雞湯')).toBeVisible();
  const after = JSON.parse((await stored()) as string) as [string, { url: string }][];
  const urlOf = (list: [string, { url: string }][]) => Object.fromEntries(list.map(([p, e]) => [p, e.url]));
  const first = urlOf(before);
  for (const [path, url] of Object.entries(urlOf(after))) if (path in first) expect(url).toBe(first[path]);

});
