import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, publishCook, type User } from './db.ts';
import { loginToApp, photoFile, tab } from './ui.ts';

// 排版與挑照片由 collage.test.ts 測；這裡確認畫布上的操作接得起來、分享出去的是完整的一張圖。
// 測試資料只有照片的資料列，圖檔在這裡補給瀏覽器
async function openFootprint(page: Page, user: User) {
  const file = photoFile(400, 300).buffer;
  await page.route('**/storage/v1/object/sign/photos/**', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: file });
  });
  await loginToApp(page, user);
  await tab(page, t('tab.mine')).click();
  await page.getByRole('button', { name: t('card.footprint.pageTitle') }).click();
}

const collage = (page: Page) => page.locator('[data-collage]');
const share = (page: Page) => page.getByRole('button', { name: t('card.share') });
// 圖上照片的按鈕，照圖上的順序（最後一顆是「改標題」）
const photoLabels = async (page: Page) =>
  (await collage(page).getByRole('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))).slice(0, -1);
const swapLabel = (dish: string) => t('card.collage.swapPhoto', { dish });

test('換版型、點圖換一張、拿掉、改標題、分享', async ({ page }) => {
  // 系統分享選單：記下傳出去的檔案
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async (data) => {
      const image = await createImageBitmap(data!.files![0]!);
      Object.assign(window, { shared: { type: data!.files![0]!.type, width: image.width, height: image.height } });
    };
  });
  const tracked: { name: string; props?: Record<string, unknown> }[] = [];
  await page.route('**/functions/v1/track', async (route) => {
    const body = route.request().postDataJSON() as { events: typeof tracked } | null;
    if (body) tracked.push(...body.events);
    await route.fulfill({ status: 204 });
  });
  const user = createUser('小安');
  for (const dish of ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋']) publishCook(user, dish, { photoCount: 2 });
  await openFootprint(page, user);

  // 預設大小拼：4 道菜各一張代表照，再補 2 張
  await expect(share(page)).toBeEnabled();
  await expect(collage(page).getByRole('button')).toHaveCount(7);

  await page.getByRole('button', { name: t('card.layout.label') }).click();
  await expect(page.getByRole('button', { name: t('card.photos') })).toBeHidden();
  await page.getByRole('button', { name: t('card.layout.full'), exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: t('card.layout.full') })).toBeVisible();
  await expect(collage(page).getByRole('button')).toHaveCount(4);
  await page.getByRole('button', { name: t('card.collage.closeLayouts') }).click();
  await expect(page.getByRole('button', { name: t('card.photos') })).toBeVisible();

  // 點第一張，換成圖上沒有的菜
  const before = await photoLabels(page);
  const missing = ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋'].find((dish) => !before.includes(swapLabel(dish)))!;
  await collage(page).getByRole('button').first().click();
  const swap = page.getByRole('dialog', { name: t('card.collage.swapTitle') });
  await swap.getByRole('button', { name: t('card.collage.thumb', { dish: missing }) }).first().click();
  await expect(swap).toBeHidden();
  await expect.poll(() => photoLabels(page)).toEqual([swapLabel(missing), ...before.slice(1)]);

  await expect(share(page)).toBeEnabled();
  await collage(page).getByRole('button').first().click();
  await swap.getByRole('button', { name: t('card.collage.remove') }).click();
  await expect.poll(() => photoLabels(page)).toEqual(before.slice(1));

  await expect(share(page)).toBeEnabled();
  await collage(page).getByRole('button', { name: t('card.collage.editTitle') }).click();
  const rename = page.getByRole('dialog', { name: t('card.collage.editTitle') });
  await rename.getByRole('textbox').fill('今年的拿手菜');
  await rename.getByRole('button', { name: t('card.pick.done') }).click();
  await expect(collage(page).getByRole('img', { name: '今年的拿手菜' })).toBeVisible();

  await page.getByRole('button', { name: t('card.size.story') }).click();
  await expect(share(page)).toBeEnabled();
  await share(page).click();
  await expect.poll(() => page.evaluate(() => (window as { shared?: unknown }).shared)).toEqual({ type: 'image/jpeg', width: 1080, height: 1920 });
  await expect
    .poll(() => tracked.find((e) => e.name === 'footprint.shared')?.props, { timeout: 15_000 })
    .toEqual({ range: 'all', layout: 'full', size: 'story', result: 'shared' });
});

test('換過照片後版型不變少；切到挑得不夠的版型自動補，換回來還是原本那幾張', async ({ page }) => {
  const user = createUser('小安');
  for (const dish of ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋']) publishCook(user, dish);
  await openFootprint(page, user);
  await expect(share(page)).toBeEnabled();
  const layouts = page.getByRole('button', { name: t('card.layout.label') });
  const layout = (name: string) => page.getByRole('button', { name, exact: true });
  const close = page.getByRole('button', { name: t('card.collage.closeLayouts') });

  await layouts.click();
  await layout(t('card.layout.full')).click();
  await close.click();
  await expect(collage(page).getByRole('button')).toHaveCount(4);
  const before = await photoLabels(page);
  const missing = ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋'].find((dish) => !before.includes(swapLabel(dish)))!;
  await collage(page).getByRole('button').first().click();
  await page.getByRole('dialog', { name: t('card.collage.swapTitle') }).getByRole('button', { name: t('card.collage.thumb', { dish: missing }) }).click();
  const swapped = [swapLabel(missing), ...before.slice(1)];
  await expect.poll(() => photoLabels(page)).toEqual(swapped);

  // 換掉的那張之後因為換版型又回到圖上，面板不能跟著跳出來
  await layouts.click();
  await layout(t('card.layout.grid')).click();
  await expect.poll(async () => (await photoLabels(page)).slice(0, 3)).toEqual(swapped);
  await expect.poll(async () => (await photoLabels(page)).length).toBe(4);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await layout(t('card.layout.full')).click();
  await expect.poll(() => photoLabels(page)).toEqual(swapped);

  // 在目前版型拿掉到低於至少張數：改用滿版，不自動補回來
  await layout(t('card.layout.grid')).click();
  await close.click();
  await expect(share(page)).toBeEnabled();
  await expect.poll(async () => (await photoLabels(page)).length).toBe(4);
  const inGrid = await photoLabels(page);
  await collage(page).getByRole('button').first().click();
  await page.getByRole('button', { name: t('card.collage.remove') }).click();
  await expect.poll(() => photoLabels(page)).toEqual(inGrid.slice(1));
});

test('選照片依點的順序放；兩指放大後停住，照樣點得到照片', async ({ page }) => {
  const user = createUser('小安');
  for (const dish of ['三杯雞', '蔥油餅', '滷肉飯']) publishCook(user, dish);
  await openFootprint(page, user);
  await expect(share(page)).toBeEnabled();

  await page.getByRole('button', { name: t('card.photos') }).click();
  const pick = page.getByRole('dialog', { name: t('card.photos') });
  // 打開時勾好圖上這幾張；全部取消再照想要的順序點
  for (const dish of ['三杯雞', '蔥油餅', '滷肉飯']) await pick.getByRole('button', { name: new RegExp(`^${dish}的照片`) }).click();
  await expect(pick.getByRole('button', { name: t('card.pick.done') })).toBeDisabled();
  for (const dish of ['蔥油餅', '滷肉飯']) await pick.getByRole('button', { name: t('card.collage.thumb', { dish }) }).click();
  await pick.getByRole('button', { name: t('card.pick.done') }).click();
  await expect(pick).toBeHidden();
  await expect.poll(() => photoLabels(page)).toEqual([swapLabel('蔥油餅'), swapLabel('滷肉飯')]);
  await expect(share(page)).toBeEnabled();

  const box = (await collage(page).boundingBox())!;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', half: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [
        { x: center.x - half, y: center.y, id: 0 },
        { x: center.x + half, y: center.y, id: 1 },
      ],
    });
  await touch('touchStart', 40);
  await touch('touchMove', 80);
  await touch('touchEnd', 80);
  await expect.poll(async () => (await collage(page).boundingBox())!.width).toBeCloseTo(box.width * 2, 0);
  // 放大時頁名淡出，免得和拼圖上的字疊在一起
  await expect(page.getByRole('heading', { name: t('card.footprint.pageTitle') })).toHaveCSS('opacity', '0');

  // 放大時照樣可以點照片
  await page.mouse.click(center.x, center.y - 40);
  await expect(page.getByRole('dialog', { name: t('card.collage.swapTitle') })).toBeVisible();
});

test('還沒有發佈的紀錄：只有插圖與一句話', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await page.goto('/mine/footprint');
  await expect(page.getByText(t('card.footprint.empty'))).toBeVisible();
  await expect(share(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: t('card.layout.label') })).toHaveCount(0);
});
