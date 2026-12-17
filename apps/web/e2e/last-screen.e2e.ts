import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addComment, befriend, createUser, feedRecapSeenAt, publishCook, rewindFeedRecap, softDeleteCook, type User } from './db.ts';
import { login, loginToApp, onPhone, tab } from './ui.ts';

// 打開 App 先畫上次的畫面（04 ADR-02）。誰先誰後用卡住回應來控制，不靠固定的等待

const FEED = '**/rest/v1/rpc/feed_page*';

/** 把符合的請求卡住，直到 release() */
async function hold(page: Page, url: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

const card = (page: Page, title: string) => page.getByRole('article').filter({ hasText: title });
const yOf = async (page: Page, title: string) => Math.round((await card(page, title).boundingBox())!.y);
const reopen = async (page: Page) => {
  await page.goto('about:blank');
  await page.goto('/');
};

async function friends(): Promise<[User, User]> {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  return [mei, an];
}

test('第二次打開：雲端回來前就看得到上次的動態；重讀後更新、看不到的拿掉、新的用提示，正在看的不移動', async ({ page }) => {
  const [mei, an] = await friends();
  const cooks = Array.from({ length: 8 }, (_, i) => publishCook(mei, `第${i + 1}道菜`));
  addComment(mei, cooks[0]!, '第一則留言');
  await loginToApp(page, an);
  await expect(page.getByRole('article')).toHaveCount(8);
  await expect.poll(() => onPhone(page)).toContain('第一則留言');

  // 沒開 App 的時候：上面的一筆刪了、另一筆多了留言（卡片變高）、又發了一筆新的
  softDeleteCook(cooks[7]!);
  addComment(mei, cooks[6]!, '新的留言');
  publishCook(mei, '剛發佈的菜');

  const release = await hold(page, FEED);
  await reopen(page);
  await expect(page.getByRole('article')).toHaveCount(8);
  await expect(card(page, '第8道菜')).toBeVisible();
  // 還沒重讀完，不說看完了
  await expect(page.getByText(t('feed.end'))).toHaveCount(0);

  // 正在看中間的一張
  await card(page, '第4道菜').evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 200));
  await expect(page.getByRole('navigation')).toHaveAttribute('inert');
  const y = await yOf(page, '第4道菜');
  release();

  await expect(card(page, '第8道菜')).toHaveCount(0);
  await expect(card(page, '第7道菜')).toContainText('新的留言');
  const hint = page.getByRole('button', { name: t('feed.new') });
  await expect(hint).toBeVisible();
  await expect(card(page, '剛發佈的菜')).toHaveCount(0);
  await expect.poll(() => yOf(page, '第4道菜')).toBe(y);

  await hint.click();
  await expect(card(page, '剛發佈的菜')).toBeVisible();
  await expect(hint).toHaveCount(0);
});

test('重讀超過 3 秒：出現「更新中」，不推到內容，讀完消失', async ({ page }) => {
  const [mei, an] = await friends();
  publishCook(mei, '番茄炒蛋');
  await loginToApp(page, an);
  await expect(card(page, '番茄炒蛋')).toBeVisible();
  await expect.poll(() => onPhone(page)).toContain('番茄炒蛋');

  await page.clock.install();
  const release = await hold(page, FEED);
  await reopen(page);
  await expect(card(page, '番茄炒蛋')).toBeVisible();
  const y = await yOf(page, '番茄炒蛋');
  const updating = page.getByRole('status').filter({ hasText: t('refresh.updating') });
  await expect(updating).toHaveCount(0);
  await page.clock.runFor(3100);
  await expect(updating).toBeVisible();
  expect(await yOf(page, '番茄炒蛋')).toBe(y);
  release();
  await expect(updating).toHaveCount(0);
  expect(await yOf(page, '番茄炒蛋')).toBe(y);
});

test('重讀失敗：上次的內容留著，用現有的網路提示', async ({ page }) => {
  const [mei, an] = await friends();
  publishCook(mei, '番茄炒蛋');
  await loginToApp(page, an);
  await expect.poll(() => onPhone(page)).toContain('番茄炒蛋');
  await page.route(FEED, (route) => route.abort());
  await reopen(page);
  await expect(page.getByText(t('refresh.error'))).toBeVisible();
  await expect(card(page, '番茄炒蛋')).toBeVisible();
});

test('重讀的途中按反應：不會被按之前讀到的蓋回去', async ({ page }) => {
  const [mei, an] = await friends();
  publishCook(mei, '番茄炒蛋');
  await loginToApp(page, an);
  await expect.poll(() => onPhone(page)).toContain('番茄炒蛋');

  // 動態重讀的那一批反應：先向資料庫讀好（還沒按），等按完、單張也重讀完才交給 App
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let batch: Promise<unknown> | undefined;
  await page.route('**/rest/v1/rpc/post_social', async (route) => {
    if (route.request().method() !== 'POST' || batch) return route.fallback();
    const response = route.fetch();
    batch = response;
    const body = await response;
    await gate;
    await route.fulfill({ response: body });
  });
  await reopen(page);
  const yummy = card(page, '番茄炒蛋').getByRole('button', { name: t('reaction.yummy') });
  await expect(yummy).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => !!batch).toBe(true);
  await batch;

  const reread = page.waitForResponse((r) => r.url().includes('/rpc/post_social') && r.request().method() === 'POST');
  await yummy.click();
  await reread;
  await expect(yummy).toHaveAttribute('aria-pressed', 'true');
  // 這一批放進來之後，上次的動態換成重讀過的（「你已經看完」這時才出現）
  release();
  await expect(page.getByText(t('feed.end'))).toBeVisible();
  await expect(yummy).toHaveAttribute('aria-pressed', 'true');
});

test('登出：手機上的暫存清掉；換帳號看不到前一個人的', async ({ page }) => {
  const [mei, an] = await friends();
  publishCook(mei, '番茄炒蛋');
  publishCook(an, '我的滷肉飯');
  const other = createUser('阿傑');
  await loginToApp(page, an);
  await expect(card(page, '番茄炒蛋')).toBeVisible();
  await tab(page, t('tab.mine')).click();
  await expect(page.getByRole('link', { name: '我的滷肉飯' })).toBeVisible();
  await expect.poll(() => onPhone(page)).toContain('番茄炒蛋');
  expect(await onPhone(page)).toContain(an.id);

  await page.goto('/settings');
  await page.getByRole('button', { name: t('signOut') }).click();
  await expect(page.getByRole('button', { name: t('signOut') })).toHaveCount(0);
  await expect.poll(() => onPhone(page)).toBe('');

  // 下一個人登入：雲端還沒回來時只有骨架
  const release = await hold(page, FEED);
  await login(page, other);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  await expect(page.locator('.skeleton').first()).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  release();
  await expect(page.getByText(t('feed.empty.title'))).toBeVisible();
  await expect.poll(() => onPhone(page)).toContain(other.id);
  expect(await onPhone(page)).not.toContain(an.id);
  expect(await onPhone(page)).not.toContain('番茄炒蛋');
});

test('手機上存的是別人的：不拿出來，也刪掉', async ({ page }) => {
  const [mei, an] = await friends();
  publishCook(mei, '番茄炒蛋');
  await loginToApp(page, an);
  await expect.poll(() => onPhone(page)).toContain('番茄炒蛋');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('zhusha-last-screen');
        open.onsuccess = () => {
          const store = open.result.transaction('last', 'readwrite').objectStore('last');
          const got = store.get('last');
          got.onsuccess = () => {
            store.put({ ...got.result, userId: 'someone-else' }, 'last').onsuccess = () => {
              open.result.close();
              resolve();
            };
          };
        };
      }),
  );
  const release = await hold(page, FEED);
  await reopen(page);
  await expect(page.locator('.skeleton').first()).toBeVisible();
  await expect.poll(() => onPhone(page)).not.toContain('番茄炒蛋');
  await expect(page.getByRole('article')).toHaveCount(0);
  release();
  await expect(card(page, '番茄炒蛋')).toBeVisible();
});

test('帳號確認沒過（沒有帳號）：有暫存也進不去，暫存清掉', async ({ page }) => {
  const [mei, an] = await friends();
  publishCook(mei, '番茄炒蛋');
  await loginToApp(page, an);
  await expect.poll(() => onPhone(page)).toContain('番茄炒蛋');
  await page.route('**/rest/v1/user_settings?*', (route) =>
    route.fulfill({ status: 406, headers: { 'access-control-allow-origin': '*' }, json: { code: 'PGRST116', message: 'no rows', details: null, hint: null } }),
  );
  await page.route('**/functions/v1/**', (route) =>
    route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, json: { error: 'no_invite' } }),
  );
  await reopen(page);
  await expect(page.getByText(t('googleGate.noInvite'))).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect.poll(() => onPhone(page)).toBe('');
});

test('近況卡片：先畫了上次的動態就不插進去，點「有新的分享」才放，這時才算看過', async ({ page }) => {
  const [mei, an] = await friends();
  for (const title of ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋', '麻婆豆腐', '紅燒肉']) publishCook(mei, title);
  await loginToApp(page, an);
  await expect(card(page, '紅燒肉')).toBeVisible();
  await expect.poll(() => onPhone(page)).toContain('紅燒肉');
  rewindFeedRecap(an);
  const before = feedRecapSeenAt(an);

  await reopen(page);
  const recap = page.getByRole('complementary', { name: t('feed.recap.one', { first: mei.name }) });
  const hint = page.getByRole('button', { name: t('feed.new') });
  await expect(hint).toBeVisible();
  await expect(recap).toHaveCount(0);
  expect(feedRecapSeenAt(an)).toBe(before);
  await hint.click();
  await expect(recap).toBeVisible();
  await expect.poll(() => feedRecapSeenAt(an)).toBeGreaterThan(before);
});
