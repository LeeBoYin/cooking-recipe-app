import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, giveDish, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

// 菜名一模一樣才算同一道（標點不算），所以用標點分辨是誰的

test('紀錄卡：好友也做過同一道菜，和「你」合成一行，點了打開名單再進各自的紀錄；私人的不會漏出來', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  const hua = createUser('小華');
  const jie = createUser('阿傑');
  befriend(mei, an);
  befriend(an, hua);
  befriend(an, jie);
  const cook = publishCook(mei, '蒜頭雞湯');
  giveDish(cook);
  const huaCook = publishCook(hua, '蒜頭雞湯！');
  giveDish(huaCook);
  // 只有自己看得到的不能漏出來
  giveDish(publishCook(jie, '蒜頭雞湯～', { visibility: 'private' }));

  await loginToApp(page, an);
  // 只有小華：他的名字，沒有阿傑
  const line = page.getByRole('button', { name: t('feed.cook.friendsAlsoCooked', { who: hua.name }) });
  await expect(line).toBeVisible();
  await line.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('蒜頭雞湯！', { exact: true })).toBeVisible();
  await expect(sheet.getByText('蒜頭雞湯～')).toBeHidden();
  await sheet.getByRole('link', { name: /蒜頭雞湯！/ }).click();
  await expect(page).toHaveURL(new RegExp(`/cook/${huaCook}$`));

  // 自己也做過：「你和小華也做過這道」，名單裡有自己的那一筆
  giveDish(publishCook(an, '蒜頭雞湯。'));
  await page.goto('/');
  await page.getByRole('button', { name: t('feed.cook.friendsAlsoCooked', { who: `你和${hua.name}` }) }).click();
  const sheet2 = page.getByRole('dialog');
  await expect(sheet2.getByText('蒜頭雞湯。', { exact: true })).toBeVisible();
  await expect(sheet2.getByText('蒜頭雞湯！', { exact: true })).toBeVisible();
});

test('想做卡：同一道菜的好友也算，加上你；私藏的想做不算', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  const hua = createUser('小華');
  const jie = createUser('阿傑');
  befriend(mei, an);
  befriend(an, hua);
  befriend(an, jie);
  const cook = publishCook(mei, '蒜頭雞湯');
  const dishId = giveDish(cook);
  addWish(mei, '蒜頭雞湯', { dishId, shared: true });
  addWish(hua, '蒜頭雞湯', { dishId, shared: true });
  // 私藏的：不能漏出來
  addWish(jie, '蒜頭雞湯', { dishId, shared: false });

  await loginToApp(page, an);
  await expect(page.getByText(t('wish.companions.also', { who: hua.name }))).toBeVisible();
  await expect(page.getByText(jie.name, { exact: false }).first()).toBeHidden();

  // 自己也想做同一道：「你和小華也想做這道」
  addWish(an, '蒜頭雞湯', { dishId });
  await page.goto('/');
  await expect(page.getByText(t('wish.companions.also', { who: `你和${hua.name}` }))).toBeVisible();
});
