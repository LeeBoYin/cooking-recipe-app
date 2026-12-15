import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addComment, addReaction, befriend, createUser, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

// 攔下 post_social 的請求並計數；fail 的次數內回 500（模擬批次讀失敗）
function countSocialCalls(page: Page, failFirst = 0) {
  const calls: string[][] = [];
  void page.route('**/rest/v1/rpc/post_social', async (route) => {
    const body = route.request().postDataJSON() as { p_post_ids: string[] };
    calls.push(body.p_post_ids);
    if (calls.length <= failFirst) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' });
    return route.continue();
  });
  return calls;
}

test('打開動態：整頁的反應與留言只讀一次，卡片一出來就有留言預覽', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(mei, jie);
  befriend(jie, an);
  const a = publishCook(mei, '蒜頭雞湯');
  const b = publishCook(jie, '三杯雞');
  publishCook(mei, '滷肉飯');
  addReaction(jie, a, 'fire');
  addComment(jie, a, '好香喔');
  addComment(mei, b, '下次一起煮');

  const calls = countSocialCalls(page);
  await loginToApp(page, an);
  const card = page.getByRole('article').filter({ hasText: '蒜頭雞湯' });
  // 卡片出現的時候留言預覽已經在（沒有「晚到把下面頂下去」）
  await expect(card.getByText('好香喔')).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: '三杯雞' }).getByText('下次一起煮')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(3);

  // 再等一下，確認卡片沒有各自再讀一次
  await page.waitForTimeout(1000);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toHaveLength(3);
});

test('批次讀失敗：動態照常出現，各張卡片自己讀', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, '蒜頭雞湯');
  addComment(mei, cook, '好香喔');

  const calls = countSocialCalls(page, 1);
  await loginToApp(page, an);
  const card = page.getByRole('article').filter({ hasText: '蒜頭雞湯' });
  await expect(card.getByText('蒜頭雞湯')).toBeVisible();
  await expect(card.getByText('好香喔')).toBeVisible();
  await expect(card.getByRole('button', { name: t('social.comments', { n: 1 }) })).toBeVisible();
  // 第一次（整頁）失敗，之後各張卡片自己讀
  expect(calls.length).toBeGreaterThanOrEqual(2);
});
