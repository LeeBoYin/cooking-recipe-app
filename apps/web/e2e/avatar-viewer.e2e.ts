import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser } from './db.ts';
import { loginToApp, pickPhoto, tab } from './ui.ts';

// 大頭貼要真的傳檔案上去（看得到的網址才簽得出來），所以走畫面換
async function addAvatar(page: Page) {
  await tab(page, t('tab.me')).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('me.avatar.pick') }).click());
  await page.getByRole('button', { name: t('me.avatar.crop.use') }).click();
  await expect(page.getByRole('button', { name: t('me.avatar.view') })).toBeVisible();
}

test('大頭貼：點照片放大，點相機才換照片；沒有照片時朋友的不能點', async ({ page, browser }) => {
  const mei = createUser('阿美');
  const jie = createUser('阿傑');
  const an = createUser('小安');
  befriend(mei, an);
  befriend(jie, an);

  const meiContext = await browser.newContext();
  const meiPage = await meiContext.newPage();
  await loginToApp(meiPage, mei);
  await addAvatar(meiPage);
  await meiContext.close();

  await loginToApp(page, an);
  // 自己沒有照片：點大頭貼直接選照片
  await addAvatar(page);
  const viewer = page.getByRole('dialog');
  const close = viewer.getByRole('button', { name: t('common.close') });

  // 自己的：點照片放大，✕、Escape、點背景都能關，關掉後焦點回到照片
  const own = page.getByRole('button', { name: t('me.avatar.view') });
  await own.click();
  await expect(viewer.getByRole('img', { name: t('me.avatar.label') })).toBeVisible();
  await expect(close).toBeFocused();
  await viewer.getByRole('img').click();
  await expect(viewer).toBeVisible();
  await close.click();
  await expect(viewer).toHaveCount(0);
  await expect(own).toBeFocused();
  await own.click();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await own.click();
  await viewer.click({ position: { x: 10, y: 200 } });
  await expect(viewer).toHaveCount(0);

  // 相機鈕開照片選擇器、進裁切畫面
  await pickPhoto(page, () => page.getByRole('button', { name: t('me.avatar.change') }).click());
  await expect(page.getByRole('button', { name: t('me.avatar.crop.use') })).toBeVisible();

  // 朋友的：有照片能放大，沒有照片不能點
  await page.goto(`/people/${mei.id}`);
  await page.getByRole('button', { name: t('person.avatar.view', { name: mei.name }) }).click();
  await expect(viewer.getByRole('img')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto(`/people/${jie.id}`);
  await expect(page.getByText(jie.name).first()).toBeVisible();
  await expect(page.getByRole('button', { name: t('person.avatar.view', { name: jie.name }) })).toHaveCount(0);
});

test('大頭貼放大：往下滑關閉；滑一點、橫滑、往上、兩指都不關；關掉後頁面停在原處', async ({ page }) => {
  const an = createUser('小安');
  for (let i = 0; i < 6; i++) befriend(createUser(`朋友${i}`), an);
  await loginToApp(page, an);
  await addAvatar(page);
  await page.setViewportSize({ width: 390, height: 500 });
  await page.evaluate(() => window.scrollTo(0, 200));
  const scrollY = () => page.evaluate(() => window.scrollY);
  await expect.poll(scrollY).toBeGreaterThan(0);
  const before = await scrollY();

  const viewer = page.getByRole('dialog');
  const open = async () => {
    // 頁面捲下去後頂端列是收起來的，直接送點擊事件
    await page.locator(`button[aria-label="${t('me.avatar.view')}"]`).dispatchEvent('click');
    await expect(viewer.getByRole('img')).toBeVisible();
    await page.waitForTimeout(200); // 淡入
  };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  // 慢慢滑（不算甩），放開前手指還按著
  const drag = async (dx: number, dy: number) => {
    await touch('touchStart', [[195, 120]]);
    for (let i = 1; i <= 8; i++) {
      await page.waitForTimeout(40);
      await touch('touchMove', [[195 + (dx * i) / 8, 120 + (dy * i) / 8]]);
    }
    await page.waitForTimeout(100);
    await touch('touchEnd', []);
    await page.waitForTimeout(300);
  };

  await open();
  for (const [dx, dy] of [[0, 60], [150, 20], [0, -110]] as const) {
    await drag(dx, dy);
    await expect(viewer).toBeVisible();
    await expect(viewer.locator('img').locator('..')).not.toHaveAttribute('style', /translate/);
  }
  // 拖到一半放上第二指：照片歸位，之後往下滑也不關
  await touch('touchStart', [[150, 250]]);
  await touch('touchMove', [[150, 300]]);
  await touch('touchStart', [[150, 300], [250, 250]]);
  await expect(viewer.locator('img').locator('..')).not.toHaveAttribute('style', /translate/);
  await touch('touchMove', [[150, 450], [250, 400]]);
  await touch('touchEnd', []);
  await page.waitForTimeout(400);
  await expect(viewer).toBeVisible();

  await drag(0, 200);
  await expect(viewer).toHaveCount(0);
  expect(await scrollY()).toBe(before);
});
