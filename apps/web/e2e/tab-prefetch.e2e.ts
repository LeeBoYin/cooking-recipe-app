import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, publishCook } from './db.ts';
import { loginToApp, onPhone, tab } from './ui.ts';

// 想做、我的菜、我和朋友的清單
const LISTS = [/rpc\/my_wish_list/, /rpc\/my_dishes/, /rpc\/my_friend_cards/, /rpc\/my_wish_collections/, /rpc\/friend_suggestions/, /rpc\/my_sent_friend_requests/, /rpc\/my_friend_code/, /rest\/v1\/cooks\?/];

/** 之後資料庫的讀取一直不回來：畫面靠的是已經讀好的 */
const hang = (page: Page) => page.route('**/rest/v1/**', () => undefined);

test('在動態時先在背景讀好其他主頁的清單，不載照片；切過去馬上有內容', async ({ page }) => {
  const an = createUser('小安');
  const mei = createUser('阿美');
  befriend(mei, an);
  publishCook(an, '滷肉');
  addWish(an, '味噌湯');
  const thumbs: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes(`users/${an.id}/`) && r.url().includes('_thumb')) thumbs.push(r.url());
  });
  await loginToApp(page, an);
  const read = Promise.all(LISTS.map((url) => page.waitForResponse((r) => url.test(r.url()) && r.request().method() !== 'OPTIONS')));
  await page.goto('/');
  await read;
  expect(thumbs).toEqual([]);
  await hang(page);

  await tab(page, t('tab.wish')).click();
  await expect(page.getByText('味噌湯', { exact: true })).toBeVisible({ timeout: 2000 });
  await tab(page, t('tab.mine')).click();
  await expect(page.getByRole('link', { name: '滷肉', exact: true })).toBeVisible({ timeout: 2000 });
  await tab(page, t('tab.me')).click();
  await expect(page.getByRole('link', { name: /^阿美/ })).toBeVisible({ timeout: 2000 });
});

test('重開 App 馬上點想做：雲端回來前就看得到上次的清單，重讀失敗也留著', async ({ page }) => {
  const an = createUser('小安');
  addWish(an, '味噌湯');
  await loginToApp(page, an);
  // 從動態打開才會在背景讀想做；還沒進過想做頁也存得到
  await page.goto('/');
  await expect.poll(() => onPhone(page)).toContain('味噌湯');

  let fail = false;
  await page.route('**/rest/v1/rpc/my_wish_list*', (route) => (fail ? route.abort() : undefined));
  await page.goto('/wishes');
  await expect(page.getByText('味噌湯', { exact: true })).toBeVisible();

  fail = true;
  await page.reload();
  await expect(page.getByText('味噌湯', { exact: true })).toBeVisible();
  await page.waitForTimeout(2500); // 等重試也失敗
  await expect(page.getByText('味噌湯', { exact: true })).toBeVisible();
  await expect(page.getByText(t('wish.loadError'))).toHaveCount(0);
});
