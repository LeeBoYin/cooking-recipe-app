import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook, requestToJoin, sendFriendRequest, sharePublicly, useUpInvites } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 底部列「我和朋友」的紅點：好友邀請、有人想加入（02 I〈「我和朋友」的紅點〉）

test('有收到的好友邀請時亮紅點，接受之後熄', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  await page.clock.install();
  await loginToApp(page, an);
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);

  sendFriendRequest(mei, an);
  // 每分鐘查一次
  await page.clock.fastForward('01:05');
  await expect(page.getByTestId('requests-dot')).toBeVisible();
  await expect(tab(page, t('tab.meRequests'))).toBeVisible();

  await tab(page, t('tab.meRequests')).click();
  // 進了朋友頁紅點還在：要處理（接受或拒絕）才熄
  await expect(page.getByRole('heading', { name: t('friends.requests.title') })).toBeVisible();
  await expect(page.getByTestId('requests-dot')).toBeVisible();

  await page.getByRole('button', { name: t('friends.requests.accept') }).click();
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);
  await expect(tab(page, t('tab.me'))).toBeVisible();
});

test('邀請那一列只有「確認」，「選項」裡可以刪除邀請，紅點跟著熄', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  sendFriendRequest(mei, an);
  await loginToApp(page, an);
  await tab(page, t('tab.meRequests')).click();
  await expect(page.getByRole('button', { name: t('friends.requests.accept') })).toBeVisible();
  await expect(page.getByRole('button', { name: '刪除', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: t('friends.more', { name: mei.name }) }).click();
  await expect(page.getByRole('button', { name: t('friends.menu.block') })).toBeVisible();
  await page.getByRole('button', { name: t('friends.menu.decline') }).click();
  await expect(page.getByText(t('friends.requests.declined'))).toBeVisible();
  await expect(page.getByRole('heading', { name: t('friends.requests.title') })).toHaveCount(0);
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);
});

test('邀請寫出共同好友，和我圈子重疊最多的在前；點名字開小卡，在小卡確認', async ({ page }) => {
  const an = createUser('小安');
  const hua = createUser('阿華');
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const ming = createUser('小明');
  const stranger = createUser('Amy');
  for (const f of [hua, mei, jie]) befriend(f, an);
  befriend(jie, mei);
  befriend(jie, ming);
  befriend(hua, ming);
  sendFriendRequest(ming, an);
  sendFriendRequest(stranger, an);
  await loginToApp(page, an);
  await tab(page, t('tab.meRequests')).click();

  const line = t('friends.suggestions.mutual', { names: `${jie.name}、${hua.name}` });
  await expect(page.getByText(line)).toBeVisible();
  // 沒有共同好友的那一位
  await expect(page.getByText(t('friends.requests.hint'))).toHaveCount(1);

  await page.getByRole('button', { name: line }).click();
  const card = page.getByRole('dialog', { name: ming.name });
  await expect(card.getByText(line)).toBeVisible();
  await expect(card.getByRole('button', { name: t('friends.suggestions.add') })).toHaveCount(0);
  await card.getByRole('button', { name: t('friends.requests.accept') }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText(t('friends.requests.accepted', { name: ming.name }))).toBeVisible();
  await expect(page.getByRole('button', { name: line })).toHaveCount(0);
});

test('有人想加入時亮紅點，從「我和朋友」的入口進去，都處理完才熄', async ({ page }) => {
  const an = createUser('小安');
  const token = sharePublicly(an, publishCook(an, '三杯雞'));
  await page.clock.install();
  await loginToApp(page, an);
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);

  requestToJoin(token, '阿明');
  requestToJoin(token, 'Amy');
  await page.clock.fastForward('01:05');
  await expect(page.getByTestId('requests-dot')).toBeVisible();
  await tab(page, t('tab.meJoins')).click();

  // 入口只寫人數，不寫陌生人填的名字
  const entry = (count: number) => page.getByRole('button', { name: `${t('friends.joins')} ${count}` });
  await expect(entry(2)).toBeVisible();
  await expect(page.getByText('阿明')).toHaveCount(0);
  await entry(2).click();
  await expect(page).toHaveURL(/\/add-friend#add-new$/);
  await expect(page.getByRole('heading', { name: t('addFriends.new.title') })).toBeInViewport();

  // 看過不會熄；處理掉一個還剩一個
  const row = (name: string) => page.getByText(`${name}${t('addFriends.join.wants')}`);
  await expect(row('阿明')).toBeVisible();
  // 英文名字和中文之間有空格
  await expect(row('Amy ')).toBeVisible();
  await page.getByRole('button', { name: t('addFriends.join.dismiss') }).first().click();
  await expect(row('Amy ')).toHaveCount(0);
  await page.goBack();
  await expect(entry(1)).toBeVisible();
  await expect(page.getByTestId('requests-dot')).toBeVisible();

  await entry(1).click();
  await page.getByRole('button', { name: t('addFriends.join.invite'), exact: true }).click();
  await expect(row('阿明')).toHaveCount(0);
  await page.goBack();
  await expect(tab(page, t('tab.me'))).toBeVisible();
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);
  await expect(page.getByText(t('friends.joins'))).toHaveCount(0);
});

test('邀請名額用完，有人想加入時照樣亮，按「略過」才熄', async ({ page }) => {
  const an = createUser('小安');
  requestToJoin(sharePublicly(an, publishCook(an, '三杯雞')), '阿明');
  useUpInvites(an);
  await loginToApp(page, an);
  await expect(page.getByTestId('requests-dot')).toBeVisible();
  await tab(page, t('tab.meJoins')).click();
  await page.getByRole('button', { name: t('friends.joins') }).click();
  await expect(page.getByText(t('inviteFriends.quotaUsed'), { exact: true })).toBeVisible();
  // 邀請很多時，換頁後會再捲到這一段，剛好在移動中按下會點空：沒出現訊息就再按一次
  await expect(async () => {
    await page.getByRole('button', { name: t('addFriends.join.invite'), exact: true }).click();
    await expect(page.getByText(t('inviteFriends.error.quota_used'))).toBeVisible({ timeout: 2000 });
  }).toPass();
  await page.getByRole('button', { name: t('addFriends.join.dismiss') }).click();
  await expect(page.getByText(t('addFriends.join.wants'))).toHaveCount(0);
  await page.goBack();
  await expect(tab(page, t('tab.me'))).toBeVisible();
  await expect(page.getByTestId('requests-dot')).toHaveCount(0);
});
