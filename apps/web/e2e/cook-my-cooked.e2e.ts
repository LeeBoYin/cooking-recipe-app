import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, giveDish, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

// 菜名一模一樣才算同一道（標點不算），所以用標點分辨是誰的

test('自己做過同一道菜：動態與紀錄頁寫「你也做過這道」，點了進自己的那一筆；做過好幾次時打開面板', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  // 小安先做過，阿美後來才做同一道
  const mine = publishCook(an, '蒜頭雞湯！');
  const dishId = giveDish(mine);
  const cook = publishCook(mei, '蒜頭雞湯');
  giveDish(cook);

  await loginToApp(page, an);
  // 動態的紀錄卡：新資訊，所以多一行；只有一筆，直接進自己的那一筆
  const hint = page.getByRole('link', { name: t('feed.cook.alsoCooked') });
  await expect(hint).toBeVisible();
  await expect(hint).toHaveAttribute('href', `/cook/${mine}`);

  await page.goto(`/cook/${cook}`);
  await expect(page.getByText(t('cook.friend.alsoCooked', { date: '' }).split('・')[0] ?? '')).toBeVisible();
  // 沒有「我也想做」，不寫次數
  await expect(page.getByRole('button', { name: t('cook.friend.wish'), exact: true })).toBeHidden();
  await page.getByRole('link', { name: new RegExp(t('cook.friend.alsoCooked', { date: '' }).split('・')[0] ?? '') }).click();
  await expect(page).toHaveURL(new RegExp(`/cook/${mine}$`));

  // 又做了一次：點了打開面板列出每一筆；還有一則同一道的想做，做過優先，不再提醒「你也想做」
  giveDish(publishCook(an, '蒜頭雞湯。'));
  addWish(an, '蒜頭雞湯', { dishId });
  await page.goto('/');
  await page.getByRole('button', { name: t('feed.cook.alsoCooked') }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('蒜頭雞湯！', { exact: true })).toBeVisible();
  await expect(sheet.getByText('蒜頭雞湯。', { exact: true })).toBeVisible();
  await expect(page.getByText(t('feed.cook.alsoWish'))).toHaveCount(0);
});
