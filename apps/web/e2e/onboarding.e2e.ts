import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, friendRequestState, invite, publishCook } from './db.ts';
import { login, loginToApp, meTab, tab } from './ui.ts';

test('新朋友：看邀請者的紀錄、收進想做、走完引導', async ({ page }) => {
  const inviter = createUser('阿美');
  const newcomer = createUser('小新', { onboarded: false });
  invite(inviter, newcomer);
  publishCook(inviter, '紅燒肉', { body: '小火燉九十分鐘' });

  // 產品事件：攔下送出的那一批（本機沒開 Edge Function 也不影響）
  const tracked: { name: string; props?: Record<string, unknown> }[] = [];
  await page.route('**/functions/v1/track', async (route) => {
    const body = route.request().postDataJSON() as { events: typeof tracked } | null;
    if (body) tracked.push(...body.events);
    await route.fulfill({ status: 204 });
  });

  await login(page, newcomer);
  await expect(page.getByRole('heading', { name: t('onboarding.inviter.title', { name: inviter.name }) })).toBeVisible();
  await page.getByRole('button', { name: '紅燒肉' }).click();
  await page.getByRole('button', { name: t('onboarding.inviter.wish'), exact: true }).click();
  await expect(page.getByRole('button', { name: t('onboarding.inviter.wished') })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: t('onboarding.inviter.next') }).click();

  // 測試的瀏覽器是 Android、沒有系統的安裝提示：看到手動教學，可以先跳過
  await expect(page.getByText(t('onboarding.install.android.2'))).toBeVisible();
  await page.getByRole('button', { name: t('onboarding.install.later') }).click();
  await page.getByRole('button', { name: t('onboarding.done.start') }).click();
  await expect(tab(page, t('tab.feed'))).toBeVisible();

  // 按「先在瀏覽器用」記成跳過（事件每 10 秒送一次）
  await expect
    .poll(() => tracked.filter((e) => e.name === 'onboarding.step' && e.props?.step === 'install').map((e) => e.props?.action), { timeout: 15_000 })
    .toEqual(['start', 'skip']);

  // 走完的狀態有存起來，重新整理不會再走一次
  await page.reload();
  await expect(tab(page, t('tab.wish'))).toBeVisible();
  await tab(page, t('tab.wish')).click();
  await expect(page.getByText('紅燒肉').first()).toBeVisible();
});

test('新朋友：引導裡加邀請者的朋友，不認識的不理；動態不馬上再問一次', async ({ page }) => {
  const inviter = createUser('阿美');
  const newcomer = createUser('小新', { onboarded: false });
  const [lin, ming] = [createUser('小林'), createUser('阿明')];
  invite(inviter, newcomer);
  befriend(inviter, lin);
  befriend(inviter, ming);

  await login(page, newcomer);
  // 邀請者沒有紀錄：直接到這一步
  await expect(page.getByRole('heading', { name: t('onboarding.friends.title') })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: lin.name });
  await expect(row).toContainText(t('friends.suggestions.mutual', { names: inviter.name }));
  await expect(page.getByText(ming.name, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: t('onboarding.friends.later') })).toBeVisible();
  await row.getByRole('button', { name: t('friends.suggestions.add'), exact: true }).click();
  await expect(row.getByText(t('friends.suggestions.sent'))).toBeVisible();
  expect(friendRequestState(newcomer, lin)).toBe('pending');
  await page.getByRole('button', { name: t('onboarding.friends.next') }).click();

  await page.getByRole('button', { name: t('onboarding.install.later') }).click();
  const asked = page.waitForResponse((r) => r.url().includes('/rpc/suggestion_card'));
  await page.getByRole('button', { name: t('onboarding.done.start') }).click();
  expect(await (await asked).json()).toEqual([]);
});

test('動態的推薦小卡：好友還少的人直接加朋友的朋友；按右上角的 ✕ 就隱藏，重開也不再出現', async ({ page }) => {
  const viewer = createUser('小安');
  const mei = createUser('阿美');
  const others = ['小林', '阿明', '阿華', '阿傑'].map((n) => createUser(n));
  befriend(mei, viewer);
  for (const o of others) befriend(mei, o);

  const open = async () => {
    const loaded = page.waitForResponse((r) => r.url().includes('/rpc/suggestion_card'));
    await page.goto('/');
    await loaded;
    // 卡片比動態晚回來時不插進去：離開再回到動態，讀好的卡片才一定在
    await meTab(page).click();
    await expect(page).toHaveURL(/\/me$/);
    await tab(page, t('tab.feed')).click();
  };
  await loginToApp(page, viewer);
  await open();
  const card = page.getByRole('complementary', { name: t('feed.suggestionCard.title') });
  await expect(card).toBeVisible();
  await expect(card.getByRole('listitem')).toHaveCount(3);
  // 不認識的逐個按 ✕ 拿掉，下一位補上
  const unknown = others.at(-2)!;
  await card.getByRole('button', { name: t('friends.suggestions.dismiss', { name: unknown.name }) }).click();
  await expect(card.getByText(unknown.name, { exact: true })).toHaveCount(0);
  await expect(card.getByText(others[0]!.name, { exact: true })).toBeVisible();
  await expect(card.getByRole('listitem')).toHaveCount(3);
  // 最晚加入的在前
  const newest = others.at(-1)!;
  await card.getByRole('button', { name: t('friends.suggestions.addName', { name: newest.name }) }).click();
  await expect(card.getByText(t('friends.suggestions.sent'))).toBeVisible();
  expect(friendRequestState(viewer, newest)).toBe('pending');

  const closed = page.waitForResponse((r) => r.url().includes('/rpc/close_suggestion_card'));
  await card.getByRole('button', { name: t('feed.suggestionCard.dismiss') }).click();
  await closed;
  await expect(card).toHaveCount(0);
  await open();
  await expect(card).toHaveCount(0);

  // 「我和朋友」頁照樣列得到其他人
  await meTab(page).click();
  await expect(page.getByText(others[1]!.name, { exact: true })).toBeVisible();
});
