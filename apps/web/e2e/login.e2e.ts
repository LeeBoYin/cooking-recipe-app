import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { zhTWPrivacy } from '../src/i18n/zh-TW.privacy.ts';
import { createUser } from './db.ts';
import { login, tab } from './ui.ts';

// 正式站只有 Google 登入，沒辦法自動化；測試走開發用的 email＋密碼（本機建置才有）。

test('沒登入的人看到介紹頁，隱私權政策打得開', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: t('privacy.link') }).click();
  await expect(page.getByRole('heading', { name: t('privacy.title') })).toBeVisible();
  // 內文另外下載
  await expect(page.getByRole('heading', { name: zhTWPrivacy['privacy.stored.title'] })).toBeVisible();
});

test('密碼錯了留在登入頁，對了進到動態', async ({ page }) => {
  const user = createUser('小安');
  await page.goto('/login');
  await expect(page.getByRole('button', { name: t('signIn.google') })).toBeVisible();
  await page.getByLabel(t('signIn.email')).fill(user.email);
  await page.getByLabel(t('signIn.password')).fill('wrong-password');
  await page.getByRole('button', { name: t('signIn.submit'), exact: true }).click();
  await expect(page.getByText(t('signIn.error.invalidCredentials'))).toBeVisible();

  await login(page, user);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
});
