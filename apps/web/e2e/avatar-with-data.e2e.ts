import { expect, test, type Page } from '@playwright/test';
import { addComment, befriend, createUser, giveAvatar, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

// 攔下大頭貼的讀取：直接讀 photos 資料表的、和批次讀 avatar_paths 的各自計數
function countAvatarReads(page: Page) {
  const reads = { photos: [] as string[], batches: [] as string[][] };
  void page.route('**/rest/v1/photos*', (route) => {
    if (route.request().url().includes('owner_type=eq.avatar')) reads.photos.push(route.request().url());
    return route.continue();
  });
  void page.route('**/rest/v1/rpc/avatar_paths', (route) => {
    reads.batches.push((route.request().postDataJSON() as { p_user_ids: string[] }).p_user_ids);
    return route.continue();
  });
  return reads;
}

test('打開動態：大頭貼跟著卡片一起來，作者不再各讀一次', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const lin = createUser('小林');
  const an = createUser('小安');
  for (const f of [mei, jie, lin]) befriend(f, an);
  giveAvatar(mei);
  giveAvatar(jie);
  publishCook(mei, '蒜頭雞湯');
  publishCook(jie, '三杯雞');
  publishCook(lin, '滷肉飯'); // 小林沒有大頭貼

  const reads = countAvatarReads(page);
  await loginToApp(page, an);
  const cards = page.getByRole('article');
  await expect(cards).toHaveCount(3);
  // 卡片出現的當下，有大頭貼的作者已經是圖，沒有的是名字的第一個字（不是晚一點才換）
  const avatarsNow = await page.getByRole('article').first().page().evaluate(() => document.querySelectorAll('article span.rounded-full img').length);
  expect(avatarsNow).toBe(2);
  await expect(cards.filter({ hasText: '滷肉飯' }).locator('span.rounded-full').first()).toContainText('小');

  await page.waitForTimeout(1000);
  // 三位作者不各發一次請求：直接讀 photos 的是 0 次，批次讀（自己的頭像）最多 1 次，而且沒有作者的人在裡面
  expect(reads.photos).toHaveLength(0);
  expect(reads.batches.length).toBeLessThanOrEqual(1);
  for (const ids of reads.batches) {
    for (const author of [mei, jie, lin]) expect(ids).not.toContain(author.id);
  }
});

test('好友清單：大頭貼跟著清單一起來', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(jie, an);
  giveAvatar(mei);
  giveAvatar(jie);

  const reads = countAvatarReads(page);
  await loginToApp(page, an);
  await page.goto('/me');
  await expect(page.getByText(mei.name)).toBeVisible();
  await expect(page.getByText(jie.name)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('span.rounded-full img').length)).toBeGreaterThanOrEqual(2);
  expect(reads.photos).toHaveLength(0);
  for (const ids of reads.batches) {
    for (const f of [mei, jie]) expect(ids).not.toContain(f.id);
  }
});

test('沒有跟著資料帶的列表（留言）：同時要的人合成批次請求', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const lin = createUser('小林');
  const an = createUser('小安');
  for (const f of [mei, jie, lin]) befriend(f, an);
  befriend(mei, jie);
  befriend(mei, lin);
  befriend(jie, lin);
  for (const f of [mei, jie, lin]) giveAvatar(f);
  const cook = publishCook(mei, '蒜頭雞湯');
  addComment(jie, cook, '好香喔');
  addComment(lin, cook, '想吃');

  const reads = countAvatarReads(page);
  await loginToApp(page, an);
  await page.goto(`/cook/${cook}`);
  await expect(page.getByText('好香喔')).toBeVisible();
  await expect(page.getByText('想吃')).toBeVisible();
  await page.waitForTimeout(800);
  // 作者與留言的人合成批次請求，不各讀一次 photos；每個人最多被問一次
  expect(reads.photos).toHaveLength(0);
  const asked = reads.batches.flat();
  expect(new Set(asked).size).toBe(asked.length);
  expect(reads.batches.length).toBeLessThanOrEqual(2);
});
