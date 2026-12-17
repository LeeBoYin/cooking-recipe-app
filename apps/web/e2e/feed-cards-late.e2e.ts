import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, feedRecapSeenAt, publishCook, raiseUserLimit, rewindFeedRecap } from './db.ts';
import { loginToApp, onPhone, tab } from './ui.ts';

// 把某個資料庫函式的回應卡住，直到 release()。回傳放開與「等它回來」的函式
async function hold(page: Page, rpc: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/rest/v1/rpc/${rpc}`, async (route) => {
    await gate;
    await route.continue();
  });
  return {
    async releaseAndWait() {
      const done = page.waitForResponse((r) => r.url().includes(`/rpc/${rpc}`));
      release();
      await done;
      // 讓 React 把回來的資料處理完
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    },
  };
}

const top = async (page: Page, text: string) => (await page.getByText(text).first().boundingBox())?.y;

// 時間點（誰先誰後）用卡住回應來控制，不靠請求分成幾批或固定等待
test('近況卡片比動態晚到：動態先出現、卡片不插進去、不算看過；下次打開先畫上次的動態，點「有新的分享」才出現', async ({ page }) => {
  const viewer = createUser('小安');
  const mei = createUser('阿美');
  befriend(mei, viewer);
  for (const title of ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋', '麻婆豆腐', '紅燒肉']) publishCook(mei, title);
  rewindFeedRecap(viewer);
  const before = feedRecapSeenAt(viewer);

  const peek = await hold(page, 'feed_recap_peek');
  await loginToApp(page, viewer);
  const card = page.getByRole('complementary', { name: t('feed.recap.one', { first: mei.name }) });
  await expect(page.getByText('紅燒肉').first()).toBeVisible();
  const y = await top(page, '紅燒肉');

  await peek.releaseAndWait();
  await expect(card).toHaveCount(0);
  expect(await top(page, '紅燒肉')).toBe(y);
  expect(feedRecapSeenAt(viewer)).toBe(before);

  // 沒趕上的沒有算看過：重新打開還在。先畫上次的動態，卡片一樣不插進去，點提示才放，畫出來之後才記下
  await expect.poll(() => onPhone(page)).toContain('紅燒肉');
  await page.reload();
  const hint = page.getByRole('button', { name: t('feed.new') });
  await expect(hint).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(feedRecapSeenAt(viewer)).toBe(before);
  await hint.click();
  await expect(card).toBeVisible();
  await expect.poll(() => feedRecapSeenAt(viewer)).toBeGreaterThan(before);
});

test('邀請朋友卡片比動態晚到：動態先出現、卡片不插進去，下次回到動態才出現', async ({ page }) => {
  raiseUserLimit();
  const viewer = createUser('小安');
  publishCook(viewer, '滷肉飯');

  const invite = await hold(page, 'invite_card');
  await loginToApp(page, viewer);
  const card = page.getByRole('complementary', { name: t('feed.inviteCard.title') });
  await expect(page.getByText('滷肉飯').first()).toBeVisible();
  const y = await top(page, '滷肉飯');

  await invite.releaseAndWait();
  await expect(card).toHaveCount(0);
  expect(await top(page, '滷肉飯')).toBe(y);

  // 重新打開也是先畫上次的動態；離開再回到動態時，卡片已經讀好就放
  await expect.poll(() => onPhone(page)).toContain('滷肉飯');
  await page.reload();
  await expect(page.getByText('滷肉飯').first()).toBeVisible();
  await tab(page, t('tab.me')).click();
  await expect(page).toHaveURL(/\/me$/);
  await tab(page, t('tab.feed')).click();
  await expect(card).toBeVisible();
});

test('兩張卡片都趕上時，近況卡片在邀請朋友卡片上面', async ({ page }) => {
  raiseUserLimit();
  const viewer = createUser('小安');
  const mei = createUser('阿美');
  befriend(mei, viewer);
  publishCook(viewer, '滷肉飯');
  for (const title of ['三杯雞', '蔥油餅', '番茄炒蛋', '麻婆豆腐', '紅燒肉', '白菜滷']) publishCook(mei, title);
  rewindFeedRecap(viewer);

  await loginToApp(page, viewer);
  const recap = page.getByRole('complementary', { name: t('feed.recap.one', { first: mei.name }) });
  const invite = page.getByRole('complementary', { name: t('feed.inviteCard.title') });
  await expect(recap).toBeVisible();
  await expect(invite).toBeVisible();
  const [r, i] = await Promise.all([recap.boundingBox(), invite.boundingBox()]);
  expect(r!.y).toBeLessThan(i!.y);
});
