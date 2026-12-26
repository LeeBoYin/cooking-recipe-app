import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, publishCook, type User } from './db.ts';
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
  await page.getByRole('button', { name: t('friends.add'), exact: true }).click();
  await page.getByRole('button', { name: t('card.profile.pageTitle') }).click();
  await expect(page).toHaveURL(/\/me\/card$/);
}

const collage = (page: Page) => page.locator('[data-collage]');
const share = (page: Page) => page.getByRole('button', { name: t('card.share') });
const swapLabel = (dish: string) => t('card.collage.swapPhoto', { dish });
const photos = (page: Page) => collage(page).getByRole('button');

type Tracked = { name: string; props?: Record<string, unknown> }[];

test('從「加好友」頁的好友代號旁邊進來，換款式、換照片、分享', async ({ page }) => {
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
  // 名稱直接寫在圖示下面；最窄的螢幕也全部放得下
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 568 });
  for (const style of ['photos', 'code', 'menu', 'art', 'words'] as const) {
    await expect(page.getByText(t(`card.profile.style.${style}`), { exact: true })).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize(viewport);
  for (const style of ['code', 'menu'] as const) {
    const option = page.getByRole('button', { name: t(`card.profile.style.${style}`), exact: true });
    await option.click();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
    await expect(share(page)).toBeEnabled();
    await expect(photos(page)).toHaveCount(3);
  }

  // 不想放照片的：插圖、大字，沒有選照片；換回來照片還在
  for (const style of ['art', 'words'] as const) {
    await page.getByRole('button', { name: t(`card.profile.style.${style}`), exact: true }).click();
    await expect(share(page)).toBeEnabled();
    await expect(photos(page)).toHaveCount(0);
  }
  await page.getByRole('button', { name: t('card.collage.closeLayouts') }).click();
  await expect(page.getByRole('button', { name: t('card.photos') })).toHaveCount(0);
  await page.getByRole('button', { name: t('card.layout.label') }).click();
  await page.getByRole('button', { name: t('card.profile.style.menu'), exact: true }).click();
  await expect(photos(page)).toHaveCount(3);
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

test('還沒有紀錄：不放照片的兩款可以選，再點一次換插圖', async ({ page }) => {
  const user = createUser('小安');
  await openCard(page, user);
  await expect(share(page)).toBeEnabled();
  await expect(photos(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: t('card.photos') })).toHaveCount(0);

  await page.getByRole('button', { name: t('card.layout.label') }).click();
  const style = (name: 'photos' | 'art' | 'words') => page.getByRole('button', { name: t(`card.profile.style.${name}`), exact: true });
  await expect(style('photos')).toHaveCount(0);
  await expect(style('art')).toHaveAttribute('aria-pressed', 'true');
  const image = () => collage(page).getByRole('img').getAttribute('src');
  const first = await image();
  await style('art').click();
  await expect.poll(image).not.toBe(first);
  await style('words').click();
  await expect(style('words')).toHaveAttribute('aria-pressed', 'true');
  await expect(share(page)).toBeEnabled();

  // 返回時回到「加好友」頁
  await page.getByRole('button', { name: t('common.back') }).click();
  await expect(page).toHaveURL(/\/add-friend$/);
});

test('只有「只有自己」的紀錄：從不放照片的款式也能挑，挑了換成照片', async ({ page }) => {
  const user = createUser('小安');
  publishCook(user, '祕密料理', { visibility: 'private' });
  await openCard(page, user);
  await expect(share(page)).toBeEnabled();
  await expect(photos(page)).toHaveCount(0);
  await page.getByRole('button', { name: t('card.photos') }).click();
  const pick = page.getByRole('dialog', { name: t('card.photos') });
  await pick.getByRole('button', { name: t('card.collage.thumb', { dish: '祕密料理' }) }).click();
  await pick.getByRole('button', { name: t('card.pick.done') }).click();
  await expect(photos(page)).toHaveAttribute('aria-label', swapLabel('祕密料理'));
});
