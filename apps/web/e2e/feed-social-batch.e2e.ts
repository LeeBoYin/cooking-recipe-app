import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addComment, befriend, createUser, publishCook } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 攔下 post_social 的請求並計數
function countSocialCalls(page: Page) {
  const calls: string[][] = [];
  void page.route('**/rest/v1/rpc/post_social', async (route) => {
    calls.push((route.request().postDataJSON() as { p_post_ids: string[] }).p_post_ids);
    return route.continue();
  });
  return calls;
}

// 批次讀失敗時各張卡片自己讀，由 socialQueries.test.ts 測
test('整頁的反應與留言一次讀完：打開動態、過 30 秒回到 App、在最上面再點一次動態分頁，各只讀一次', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(mei, jie);
  befriend(jie, an);
  const a = publishCook(mei, '蒜頭雞湯');
  const b = publishCook(jie, '三杯雞');
  publishCook(mei, '滷肉飯');
  addComment(jie, a, '好香喔');
  addComment(mei, b, '下次一起煮');

  const calls = countSocialCalls(page);
  // 再等一下，確認卡片沒有各自再讀；每次都是整頁 3 則
  const expectWholePage = async (times: number) => {
    await page.waitForTimeout(700);
    expect(calls.map((ids) => ids.length)).toEqual(Array(times).fill(3));
  };
  const card = page.getByRole('article').filter({ hasText: '蒜頭雞湯' });

  await test.step('打開動態：卡片一出來就有留言預覽', async () => {
    await loginToApp(page, an);
    await expect(card.getByText('好香喔')).toBeVisible();
    await expect(page.getByRole('article').filter({ hasText: '三杯雞' }).getByText('下次一起煮')).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(3);
    await expectWholePage(1);
  });

  await test.step('過 30 秒再回到 App', async () => {
    addComment(jie, a, '看起來好好吃');
    // 時間往後推 31 秒（快取都變舊），再模擬從別的 App 切回來
    // （瀏覽器的 visibilitychange 從 document 往上傳到 window，TanStack Query 聽的是 window）
    await page.evaluate(() => {
      const realNow = Date.now.bind(Date);
      Date.now = () => realNow() + 31_000;
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    });
    await expect(card.getByText('看起來好好吃')).toBeVisible();
    await expectWholePage(2);
  });

  await test.step('已經在最上面，再點一次動態分頁（和下拉一樣重新整理）', async () => {
    addComment(jie, a, '我也要做');
    await tab(page, t('tab.feed')).click();
    await expect(card.getByText('我也要做')).toBeVisible();
    await expectWholePage(3);
  });
});
