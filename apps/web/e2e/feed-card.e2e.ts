import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addComment, addWish, befriend, createUser, giveDish, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

test('動態的紀錄卡：圓點跟著照片、菜名只寫一次、「看全部」在留言最下面', async ({ page }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(mei, jie);
  befriend(jie, an);
  const cook = publishCook(mei, '蒜頭雞湯', { photoCount: 4, body: '最後煮滾後收小火，過一下真的會變濃。' });
  addWish(an, '蒜頭雞湯', { dishId: giveDish(cook) });
  addWish(jie, '薑母鴨', { shared: true });
  for (const text of ['第一則', '第二則', '第三則']) addComment(jie, cook, text);

  await loginToApp(page, an);
  const card = page.getByRole('article').filter({ hasText: '蒜頭雞湯' });
  await expect(card.getByText('蒜頭雞湯')).toHaveCount(1);
  await expect(card.getByText(t('feed.cook.made'))).toBeVisible();
  await expect(card.getByText(t('feed.cook.firstShare'))).toBeVisible();

  // 照片：右上角沒有頁碼，滑到下一張時目前的張數跟著變
  await expect(card.getByText('1 / 4')).toHaveCount(0);
  await expect(card.getByText(t('cook.photoOf', { index: 1, total: 4 }))).toBeAttached();
  await card.locator('.snap-x').evaluate((el) => el.scrollTo({ left: el.clientWidth }));
  await expect(card.getByText(t('cook.photoOf', { index: 2, total: 4 }))).toBeAttached();

  // 留言：「看全部」是預覽的最後一行
  const preview = card.getByRole('button', { name: t('social.previewAll', { n: 3 }) });
  await expect(preview.locator('> span').last()).toHaveText(t('social.previewAll', { n: 3 }));
});

test('動態的紀錄卡：內文畫面上最多兩行，還有內容才接「…更多」，點了進紀錄頁', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const long = '先把雞腿肉煎到兩面金黃，再放蒜頭和薑片一起炒香。'.repeat(6);
  // 分散在不同天：同一天的會收成一張卡片
  publishCook(mei, '短的', { body: '第一行寫完。\n第二行也寫完。', daysAgo: 3 });
  publishCook(mei, '三行的', { body: '以前沒有煮過的滋味。\n噌放得偏少。\n最後才下絲瓜。', daysAgo: 2 });
  publishCook(mei, '一大段的', { body: long, daysAgo: 1 });
  publishCook(mei, '列點的', { body: `- 蛋兩顆\n- ${long}` });
  await loginToApp(page, an);

  const card = (title: string) => page.getByRole('article').filter({ has: page.getByText(title, { exact: true }) });
  const more = (title: string) => card(title).getByText(t('feed.cook.more'), { exact: true });
  const summary = (title: string) => more(title).locator('xpath=ancestor::div[1]');

  await expect(card('短的').getByText('第二行也寫完。')).toBeVisible();
  await expect(more('短的')).toBeHidden();

  // 換行很短：緊接在第二行的最後一個字後面，不是靠到最右邊
  await expect(more('三行的')).toBeVisible();
  const text = (await card('三行的').getByText('噌放得偏少。').boundingBox())!;
  const label = (await more('三行的').boundingBox())!;
  expect(Math.abs(label.x - (text.x + text.width))).toBeLessThan(2);

  for (const title of ['一大段的', '列點的']) {
    await expect(more(title)).toBeVisible();
    const box = (await summary(title).boundingBox())!;
    const at = (await more(title).boundingBox())!;
    // 兩行高（14px × 1.6 × 2），「…更多」在第二行、沒有超出右邊
    expect(Math.abs(box.height - 44.8)).toBeLessThan(1);
    expect(at.y).toBeGreaterThan(box.y + box.height / 2 - 2);
    expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    expect(at.x).toBeGreaterThan(box.x + box.width / 2);
  }

  // 畫面變窄（轉向、小手機）時重新量
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: size.height });
  await expect(more('一大段的')).toBeVisible();
  // 視窗變窄後要等下一次排版才會移好，所以重試到位置更新
  await expect(async () => {
    const narrow = (await summary('一大段的').boundingBox())!;
    const at = (await more('一大段的').boundingBox())!;
    expect(at.x + at.width).toBeLessThanOrEqual(narrow.x + narrow.width + 0.5);
  }).toPass({ timeout: 10_000 });
  await page.setViewportSize(size);

  await more('一大段的').click();
  await expect(page).toHaveURL(/\/cook\//);
  // 換頁的瞬間動態還在，等它離開才看紀錄頁的全文
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByText(long)).toBeVisible();
});
