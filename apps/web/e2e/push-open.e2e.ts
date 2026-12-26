import { devices, expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, commentAndNotify, createUser, isNotificationRead, publishCook, type User } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// App 開著時點推播：Service Worker 傳訊息，App 自己換頁。測試擋掉了 Service Worker，直接在頁面上送同樣格式的訊息；
// Service Worker 那一邊在 src/pwa/pushSw.test.ts。

/** 模擬 Service Worker 傳訊息；回傳 App 有沒有在 1 秒內回覆 */
const clickPush = (page: Page, url: string, id: string) =>
  page.evaluate(
    ([url, id]) =>
      new Promise<boolean>((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => resolve(true);
        setTimeout(() => resolve(false), 1000);
        navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'push-open', url, id }, ports: [channel.port2] }));
      }),
    [url, id] as const,
  );

/** 在目前這一頁做記號：重新載入過就不見了 */
const markPage = (page: Page) => page.evaluate(() => void ((window as { stay?: boolean }).stay = true));
const stillSamePage = (page: Page) => page.evaluate(() => (window as { stay?: boolean }).stay === true);
const historyLength = (page: Page) => page.evaluate(() => window.history.length);

function setup(): { me: User; mei: User; cook: string; other: string } {
  const me = createUser('小安');
  const mei = createUser('阿美');
  befriend(mei, me);
  return { me, mei, cook: publishCook(me, '三杯雞'), other: publishCook(me, '麻油雞') };
}
const dish = (page: Page, name: string) => page.getByRole('heading', { level: 2, name });

test('App 開著：換到那一頁、沒有重載、通知已讀，返回回到原本那頁', async ({ page }) => {
  const { me, mei, cook } = setup();
  const id = commentAndNotify(mei, me, cook, '看起來好香');
  await loginToApp(page, me);
  await tab(page, t('tab.wish')).click();
  await expect(page).toHaveURL(/\/wishes$/);
  await markPage(page);

  expect(await clickPush(page, `/cook/${cook}#comments`, id)).toBe(true);
  await expect(page).toHaveURL(new RegExp(`/cook/${cook}#comments$`));
  await expect(dish(page, '三杯雞')).toBeVisible();
  await expect(page.getByText('看起來好香', { exact: true })).toBeInViewport();
  await expect.poll(() => isNotificationRead(id)).toBe(true);
  expect(await stillSamePage(page)).toBe(true);

  await page.getByRole('button', { name: t('common.back') }).click();
  await expect(page).toHaveURL(/\/wishes$/);
  expect(await stillSamePage(page)).toBe(true);
});

test('已經在那一頁：不多一筆瀏覽紀錄，打到一半的留言還在，新留言讀得到、捲到留言', async ({ page }) => {
  const { me, mei, cook } = setup();
  await loginToApp(page, me);
  await page.goto(`/cook/${cook}#comments`);
  const input = page.getByPlaceholder(t('social.commentPlaceholder'));
  await input.fill('謝謝');
  const id = commentAndNotify(mei, me, cook, '看起來好香');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByText('看起來好香', { exact: true })).toHaveCount(0);
  const before = await historyLength(page);

  expect(await clickPush(page, `/cook/${cook}#comments`, id)).toBe(true);
  await expect(page.getByText('看起來好香', { exact: true })).toBeInViewport();
  await expect(input).toHaveValue('謝謝');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await historyLength(page)).toBe(before);
  await expect.poll(() => isNotificationRead(id)).toBe(true);
});

test('有還沒儲存的內容：先問；留下就不換頁、通知未讀，離開才換頁（編輯的就是那一頁也一樣）', async ({ page }) => {
  const { me, mei, cook, other } = setup();
  const id = commentAndNotify(mei, me, other, '想吃');
  await loginToApp(page, me);
  await page.goto(`/cook/${cook}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();
  const body = page.getByLabel(t('record.write.body'));
  await body.fill('改到一半');
  await markPage(page);

  // 先回覆，不等使用者選完
  expect(await clickPush(page, `/cook/${other}#comments`, id)).toBe(true);
  const ask = page.getByRole('alertdialog', { name: t('push.leave.title') });
  await ask.getByRole('button', { name: t('push.leave.stay') }).click();
  await expect(ask).toHaveCount(0);
  await expect(body).toHaveValue('改到一半');
  await expect(page).toHaveURL(new RegExp(`/cook/${cook}$`));
  expect(isNotificationRead(id)).toBe(false);

  await clickPush(page, `/cook/${other}#comments`, id);
  await ask.getByRole('button', { name: t('push.leave.confirm') }).click();
  await expect(dish(page, '麻油雞')).toBeVisible();
  await expect(page.getByText('想吃', { exact: true })).toBeVisible();
  await expect.poll(() => isNotificationRead(id)).toBe(true);
  expect(await stillSamePage(page)).toBe(true);

  // 離開後不再算還沒儲存：下一則直接換頁
  await clickPush(page, '/me#friends', id);
  await expect(page).toHaveURL(/\/me#friends$/);

  // 正在編輯的就是要去的那一頁：離開後看到留言，不停在編輯畫面
  const same = commentAndNotify(mei, me, cook, '看起來好香');
  await page.goto(`/cook/${cook}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();
  await body.fill('改到一半');
  await clickPush(page, `/cook/${cook}#comments`, same);
  await ask.getByRole('button', { name: t('push.leave.confirm') }).click();
  await expect(page.getByText('看起來好香', { exact: true })).toBeInViewport();
});

test('App 沒開（點推播或分享連結）：通知已讀、網址上的通知 ID 清掉，上一頁與返回鍵都回到動態', async ({ page }) => {
  const { me, mei, cook } = setup();
  const id = commentAndNotify(mei, me, cook, '看起來好香');
  await loginToApp(page, me);
  const cold = await page.context().newPage();
  await cold.goto(`/cook/${cook}?push=${id}#comments`);
  await expect(dish(cold, '三杯雞')).toBeVisible();
  await expect(cold).toHaveURL(new RegExp(`/cook/${cook}#comments$`));
  await expect.poll(() => isNotificationRead(id)).toBe(true);
  await cold.goBack();
  await expect(tab(cold, t('tab.feed'))).toBeVisible();
  await expect(cold).toHaveURL(/\/$/);
  await cold.close();

  // 分享連結，按左上角的返回鍵（上面的 goBack 等同系統的上一頁、iPhone 從左邊滑回去）
  const shared = await page.context().newPage();
  await shared.goto(`/cook/${cook}`);
  await expect(dish(shared, '三杯雞')).toBeVisible();
  await shared.getByRole('button', { name: t('common.back') }).click();
  await expect(tab(shared, t('tab.feed'))).toBeVisible();
  await expect(shared).toHaveURL(/\/$/);
  // 返回鍵不退瀏覽紀錄（iOS 可能直接退到 App 外的空白頁）：是把這一筆換成動態
  expect(await shared.evaluate(() => (window.history.state as { idx: number }).idx)).toBe(1);
});

test('iPhone 從外面打開內頁：第一次碰畫面時再墊一筆動態，畫面不動；上一頁與返回鍵都回到動態', async ({ browser, page, baseURL }) => {
  const { me, cook } = setup();
  await loginToApp(page, me);
  // 只換掉瀏覽器的名稱：iOS 左滑會跳過沒碰過就墊的紀錄，這裡測不到，只看瀏覽紀錄對不對
  const iphone = await browser.newContext({
    baseURL,
    storageState: await page.context().storageState(),
    userAgent: devices['iPhone 15'].userAgent,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  const idx = (p: Page) => p.evaluate(() => (window.history.state as { idx: number }).idx);
  const open = async () => {
    const p = await iphone.newPage();
    await p.goto(`/cook/${cook}#comments`);
    await expect(dish(p, '三杯雞')).toBeVisible();
    expect(await idx(p)).toBe(1);
    await markPage(p);
    await dish(p, '三杯雞').tap();
    await expect.poll(() => idx(p)).toBe(2);
    await expect(p).toHaveURL(new RegExp(`/cook/${cook}#comments$`));
    await expect(dish(p, '三杯雞')).toBeVisible();
    return p;
  };

  const swiped = await open();
  // 再碰一次不會再墊
  await dish(swiped, '三杯雞').tap();
  expect(await idx(swiped)).toBe(2);
  await swiped.goBack();
  await expect(tab(swiped, t('tab.feed'))).toBeVisible();
  await expect(swiped).toHaveURL(/\/$/);
  expect(await stillSamePage(swiped)).toBe(true);
  // 之後的返回照瀏覽紀錄走，不再當成墊出來的那一頁
  expect(await swiped.evaluate(() => sessionStorage.getItem('feed_below'))).toBeNull();

  const button = await open();
  await button.getByRole('button', { name: t('common.back') }).click();
  await expect(tab(button, t('tab.feed'))).toBeVisible();
  await expect(button).toHaveURL(/\/$/);
  expect(await idx(button)).toBe(2);
  await iphone.close();
});

test('打開通知中心：通知列裡的推播全部收掉', async ({ page }) => {
  const { me, mei, cook } = setup();
  commentAndNotify(mei, me, cook, '看起來好香');
  // 測試擋掉了 Service Worker：換成假的註冊，數關掉幾則
  await page.addInitScript(() => {
    const w = window as { closed_?: number };
    w.closed_ = 0;
    const n = { close: () => void (w.closed_! += 1) };
    Object.defineProperty(navigator.serviceWorker, 'getRegistration', { value: () => Promise.resolve({ getNotifications: () => Promise.resolve([n, n]) }) });
  });
  await loginToApp(page, me);
  const closed = () => page.evaluate(() => (window as { closed_?: number }).closed_);
  expect(await closed()).toBe(0);
  await page.goto('/notifications');
  await expect.poll(closed).toBeGreaterThanOrEqual(2);
});
