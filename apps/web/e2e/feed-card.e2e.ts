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
