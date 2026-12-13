import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, block, createUser, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

// 權限本身由 pgTAP 測（supabase/tests）；這裡確認畫面上真的看得到、看不到

async function expectVisible(page: Page, cookId: string, title: string) {
  await page.goto(`/cook/${cookId}`);
  await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible();
}

async function expectHidden(page: Page, cookId: string, title: string) {
  await page.goto(`/cook/${cookId}`);
  await expect(page.getByText(t('cook.gone'))).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
}

function scene() {
  const author = createUser('阿美');
  const viewer = createUser('小安');
  return { author, viewer };
}

test('朋友看得到「好友看得到」的紀錄，看不到「只有自己」的', async ({ page }) => {
  const { author, viewer } = scene();
  befriend(author, viewer);
  const open = publishCook(author, '三杯雞');
  const secret = publishCook(author, '秘密滷味', { visibility: 'private' });

  await loginToApp(page, viewer);
  await expect(page.getByText('三杯雞').first()).toBeVisible();
  await expect(page.getByText('秘密滷味')).toHaveCount(0);
  await expectVisible(page, open, '三杯雞');
  await expectHidden(page, secret, '秘密滷味');
});

test('不是朋友看不到', async ({ page }) => {
  const { author, viewer } = scene();
  const cook = publishCook(author, '麻婆豆腐');

  await loginToApp(page, viewer);
  await expect(page.getByText(t('feed.empty.title'))).toBeVisible();
  await expectHidden(page, cook, '麻婆豆腐');
});

test('封鎖之後看不到對方的紀錄', async ({ page }) => {
  const { author, viewer } = scene();
  befriend(author, viewer);
  const cook = publishCook(author, '蔥油餅');

  await loginToApp(page, viewer);
  await expectVisible(page, cook, '蔥油餅');
  block(author, viewer);
  await expectHidden(page, cook, '蔥油餅');
});
