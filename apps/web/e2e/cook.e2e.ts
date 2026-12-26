import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, raiseUserLimit } from './db.ts';
import { loginToApp, pickPhoto, tab } from './ui.ts';

test('發一筆紀錄：選照片、寫菜名、發佈', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);

  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible();

  await tab(page, t('tab.feed')).click();
  await expect(page.getByText('番茄炒蛋').first()).toBeVisible();
  await tab(page, t('tab.mine')).click();
  await expect(page.getByRole('link', { name: '番茄炒蛋' })).toBeVisible();
});

test('第一篇朋友看得到的紀錄：慶祝畫面停下來問要不要邀請朋友，動態不再重複問；第二篇照常自己回動態', async ({ page }) => {
  raiseUserLimit();
  const viewer = createUser('小安', { freshInviteCard: true });
  await loginToApp(page, viewer);
  const publish = async (title: string) => {
    await tab(page, t('tab.feed')).click();
    await page.getByRole('button', { name: t('tab.add') }).click();
    await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
    await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
    await page.getByRole('button', { name: t('record.photos.next') }).click();
    await page.getByLabel(t('record.write.dishName')).fill(title);
    await page.getByRole('button', { name: t('record.write.publish') }).click();
    await expect(page.getByText(t('record.celebrate.title'))).toBeVisible();
  };
  await publish('滷肉飯');
  await expect(page.getByText(t('record.celebrate.invite'))).toBeVisible();
  await page.getByRole('button', { name: t('record.celebrate.inviteButton') }).click();
  await expect(page).toHaveURL(/\/add-friend$/);
  await expect(page.getByRole('button', { name: t('inviteFriends.create') })).toBeVisible();

  const asked = page.waitForResponse((r) => r.url().includes('/rpc/invite_card'));
  await page.goto('/');
  expect(await (await asked).json()).toMatchObject({ show: false });

  await publish('燙青菜');
  await expect(page.getByText(t('record.celebrate.invite'))).toHaveCount(0);
  await expect(page.getByText('燙青菜').first()).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});
