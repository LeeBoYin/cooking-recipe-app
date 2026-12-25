import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, befriend, createUser, publishCook, sql } from './db.ts';
import { loginToApp, pickPhoto } from './ui.ts';

async function startWriting(page: Page) {
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();
}

async function pickFriendCook(page: Page, dish: string) {
  await page.getByRole('button', { name: t('record.sources.addContinue') }).click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(dish) }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

const cookedCook = (wishId: string) => sql(`select cooked_cook_id is not null from public.wishes where id = '${wishId}';`);

test('寫紀錄時挑朋友的紀錄：從那一筆收進來的想做自動帶入，拿掉朋友時一起拿掉，發佈後標成做過了', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const wish = addWish(an, '想做的紅燒肉', { sourceCookId: publishCook(mei, '紅燒肉') });
  await loginToApp(page, an);
  await startWriting(page);

  const wishRow = page.getByText('想做的紅燒肉', { exact: true });
  const remove = page.getByRole('button', { name: t('record.sources.remove') });
  await pickFriendCook(page, '紅燒肉');
  await expect(wishRow).toBeVisible();
  // 第一列是朋友：拿掉後想做也不在了
  await remove.first().click();
  await expect(remove).toHaveCount(0);

  // 只拿掉想做，朋友留著
  await pickFriendCook(page, '紅燒肉');
  await expect(wishRow).toBeVisible();
  await remove.last().click();
  await expect(wishRow).toHaveCount(0);
  await expect(remove).toHaveCount(1);
  await remove.click();

  // 還沒查到想做就按發佈：會等查完，不漏掉
  await page.getByLabel(t('record.write.dishName')).fill('我的紅燒肉');
  await page.route('**/rpc/cook_my_wish', async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  await pickFriendCook(page, '紅燒肉');
  await expect(wishRow).toHaveCount(0);
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.moment.continued', { name: mei.name }))).toBeVisible();
  expect(cookedCook(wish)).toBe('t');
});

test('寫紀錄時挑朋友的紀錄：只是同名的想做不帶入，已經挑的想做不換掉', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  publishCook(mei, '蒜頭雞湯');
  addWish(an, '蒜頭雞湯');
  addWish(an, '想做的三杯雞', { sourceCookId: publishCook(mei, '三杯雞') });
  await loginToApp(page, an);
  await startWriting(page);

  const remove = page.getByRole('button', { name: t('record.sources.remove') });
  const looked = () => page.waitForResponse('**/rpc/cook_my_wish');
  const first = looked();
  await pickFriendCook(page, '蒜頭雞湯');
  await first;
  await expect(page.getByText(t('record.sources.continueOf', { name: mei.name, dish: '蒜頭雞湯' }))).toBeVisible();
  await expect(remove).toHaveCount(1);
  await remove.click();

  await page.getByRole('button', { name: t('record.sources.addWish') }).click();
  await page.getByRole('dialog').getByRole('button', { name: /蒜頭雞湯/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await pickFriendCook(page, '三杯雞');
  await expect(page.getByText(t('record.sources.continueOf', { name: mei.name, dish: '三杯雞' }))).toBeVisible();
  await expect(page.getByText('想做的三杯雞', { exact: true })).toHaveCount(0);
  // 自己挑的想做，拿掉朋友時留著
  await remove.first().click();
  await expect(remove).toHaveCount(1);
  await expect(page.getByText(t('record.sources.wish'), { exact: true })).toBeVisible();
});
