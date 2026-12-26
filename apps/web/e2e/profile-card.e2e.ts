import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, publishCook, sql, type User } from './db.ts';
import { loginToApp, photoFile, tab } from './ui.ts';

// 放哪些照片、菜名與位置由 profile.test.ts 測；這裡確認從「我和朋友」進得去、三種款式都做得出圖、分享得出去。
async function servePhotos(page: Page) {
  const file = photoFile(400, 300).buffer;
  await page.route('**/storage/v1/object/sign/photos/**', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: file });
  });
}

async function openCard(page: Page, user: User) {
  await servePhotos(page);
  await loginToApp(page, user);
  await tab(page, t('tab.me')).click();
  await page.getByRole('button', { name: t('card.profile.pageTitle') }).click();
  await expect(page).toHaveURL(/\/me\/card$/);
}

const collage = (page: Page) => page.locator('[data-collage]');
const share = (page: Page) => page.getByRole('button', { name: t('card.share') });
const swapLabel = (dish: string) => t('card.collage.swapPhoto', { dish });
const photos = (page: Page) => collage(page).getByRole('button');

type Tracked = { name: string; props?: Record<string, unknown> }[];

test('從好友代號旁邊進來，換三種款式、換照片、分享', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async (data) => {
      const image = await createImageBitmap(data!.files![0]!);
      Object.assign(window, { shared: { type: data!.files![0]!.type, width: image.width, height: image.height } });
    };
  });
  const tracked: Tracked = [];
  await page.route('**/functions/v1/track', async (route) => {
    const body = route.request().postDataJSON() as { events: Tracked } | null;
    if (body) tracked.push(...body.events);
    await route.fulfill({ status: 204 });
  });
  const user = createUser('小安');
  for (const dish of ['三杯雞', '蔥油餅', '滷肉飯', '番茄炒蛋', '麻婆豆腐']) publishCook(user, dish);
  publishCook(user, '祕密料理', { visibility: 'private' });
  await openCard(page, user);

  // 照片：好友看得到的五道菜，「只有自己」的不會自動放
  await expect(share(page)).toBeEnabled();
  await expect(photos(page)).toHaveCount(5);
  await expect(collage(page).getByRole('button', { name: swapLabel('祕密料理') })).toHaveCount(0);

  // 代號、菜單各放三張照片
  await page.getByRole('button', { name: t('card.layout.label') }).click();
  for (const style of ['code', 'menu'] as const) {
    const option = page.getByRole('button', { name: t(`card.profile.style.${style}`), exact: true });
    await option.click();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
    await expect(share(page)).toBeEnabled();
    await expect(photos(page)).toHaveCount(3);
  }
  await page.getByRole('button', { name: t('card.collage.closeLayouts') }).click();

  // 自己挑時放得了「只有自己」的
  await photos(page).first().click();
  const swap = page.getByRole('dialog', { name: t('card.collage.swapTitle') });
  await swap.getByRole('button', { name: t('card.collage.thumb', { dish: '祕密料理' }) }).click();
  await expect(photos(page).first()).toHaveAttribute('aria-label', swapLabel('祕密料理'));

  await page.getByRole('button', { name: t('card.size.story') }).click();
  await expect(share(page)).toBeEnabled();
  await share(page).click();
  await expect
    .poll(() => page.evaluate(() => (window as { shared?: unknown }).shared))
    .toEqual({ type: 'image/jpeg', width: 1080, height: 1920 });
  await expect
    .poll(() => tracked.find((e) => e.name === 'profile_card.shared')?.props, { timeout: 15_000 })
    .toEqual({ style: 'menu', size: 'story', result: 'shared' });
});

test('還沒有紀錄也做得出來：只有代號那款，沒有版型與選照片', async ({ page }) => {
  const user = createUser('小安');
  await openCard(page, user);
  await expect(share(page)).toBeEnabled();
  await expect(photos(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: t('card.layout.label') })).toHaveCount(0);
  await expect(page.getByRole('button', { name: t('card.photos') })).toHaveCount(0);
  // 代號真的存在（圖上的字測不到）
  expect(sql(`select code from public.friend_codes where user_id = '${user.id}';`)).toMatch(/[A-Z2-9]{6}/);
});
