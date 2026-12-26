// 底部面板用手指斜著滑也要捲得動（`ui/useContainTouchScroll`）：它擋掉整頁的滑動，只放行還捲得動的區塊，
// 橫向略多於直向時也要照樣讓上下捲得動的內容捲。
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, createUser, publishCook } from './db.ts';
import { loginToApp, photoFile, pickPhotos } from './ui.ts';

test('面板裡的清單斜著滑（橫向略多一點）也捲得動', async ({ page }) => {
  const user = createUser('小安');
  for (let i = 1; i <= 30; i += 1) addWish(user, `想做${i}號`);
  await loginToApp(page, user);
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.pick') }).click(), [photoFile(320, 240)]);
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByRole('button', { name: t('record.sources.addWish') }).click();

  const sheet = page.getByRole('dialog', { name: t('record.wish.pickTitle') });
  const first = sheet.getByRole('listitem').first();
  await expect(sheet.getByRole('listitem')).toHaveCount(30);
  // 面板裡負責捲動的那一塊
  const scroller = sheet.locator('.overflow-y-auto');
  expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 200)).toBe(true);

  // 等面板滑上來停住再量位置
  await expect.poll(async () => {
    const a = await first.boundingBox();
    await page.waitForTimeout(100);
    return (await first.boundingBox())?.y === a?.y;
  }).toBe(true);
  const box = (await scroller.boundingBox()) as { x: number; y: number; width: number; height: number };
  const from = { x: box.x + box.width * 0.8, y: box.y + box.height * 0.8 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', step: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      // 每一步往左 11、往上 9：橫向略多於直向
      touchPoints: type === 'touchEnd' ? [] : [{ x: from.x - step * 11, y: from.y - step * 9, id: 1 }],
    });
  await touch('touchStart', 0);
  for (let i = 1; i <= 16; i += 1) await touch('touchMove', i);
  await touch('touchEnd', 16);

  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
});

test('「選一道你做過的菜」手指上下滑都捲得動', async ({ page }) => {
  const user = createUser('小安');
  for (let i = 1; i <= 20; i += 1) publishCook(user, `做過${i}號`);
  await loginToApp(page, user);
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.pick') }).click(), [photoFile(320, 240)]);
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByRole('button', { name: t('record.mine.button') }).click();

  const sheet = page.getByRole('dialog', { name: t('record.mine.title') });
  await expect(sheet.getByRole('listitem')).toHaveCount(20);
  const first = sheet.getByRole('listitem').first();
  await expect.poll(async () => {
    const a = await first.boundingBox();
    await page.waitForTimeout(100);
    return (await first.boundingBox())?.y === a?.y;
  }).toBe(true);
  const box = (await sheet.boundingBox()) as { x: number; y: number; width: number; height: number };
  const cdp = await page.context().newCDPSession(page);
  // dy < 0：手指往上
  const swipe = async (startY: number, dy: number) => {
    const x = box.x + box.width / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY, id: 1 }] });
    for (let i = 1; i <= 10; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: startY + (dy * i) / 10, id: 1 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  // 量第一列的位置，不管是哪一層在捲
  const top = async () => (await first.boundingBox())!.y;
  const start = await top();
  await swipe(box.y + box.height * 0.8, -200);
  await expect.poll(top).toBeLessThan(start - 100);
  const scrolled = await top();
  await swipe(box.y + box.height * 0.3, 100);
  await expect.poll(top).toBeGreaterThan(scrolled);
  await expect(sheet).toBeVisible();
});
