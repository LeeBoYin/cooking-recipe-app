import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, invite, publishCook } from './db.ts';
import { login, tab } from './ui.ts';

test('新朋友：看邀請者的紀錄、收進想做、走完引導', async ({ page }) => {
  const inviter = createUser('阿美');
  const newcomer = createUser('小新', { onboarded: false });
  invite(inviter, newcomer);
  publishCook(inviter, '紅燒肉', { body: '小火燉九十分鐘' });

  // 產品事件：攔下送出的那一批（本機沒開 Edge Function 也不影響）
  const tracked: { name: string; props?: Record<string, unknown> }[] = [];
  await page.route('**/functions/v1/track', async (route) => {
    const body = route.request().postDataJSON() as { events: typeof tracked } | null;
    if (body) tracked.push(...body.events);
    await route.fulfill({ status: 204 });
  });

  await login(page, newcomer);
  await expect(page.getByRole('heading', { name: t('onboarding.inviter.title', { name: inviter.name }) })).toBeVisible();
  await page.getByRole('button', { name: '紅燒肉' }).click();
  await page.getByRole('button', { name: t('onboarding.inviter.wish'), exact: true }).click();
  await expect(page.getByRole('button', { name: t('onboarding.inviter.wished') })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: t('onboarding.inviter.next') }).click();

  // 測試的瀏覽器是 Android、沒有系統的安裝提示：看到手動教學，可以先跳過
  await expect(page.getByText(t('onboarding.install.android.2'))).toBeVisible();
  await page.getByRole('button', { name: t('onboarding.install.later') }).click();
  await page.getByRole('button', { name: t('onboarding.done.start') }).click();
  await expect(tab(page, t('tab.feed'))).toBeVisible();

  // 按「先在瀏覽器用」記成跳過（事件每 10 秒送一次）
  await expect
    .poll(() => tracked.filter((e) => e.name === 'onboarding.step' && e.props?.step === 'install').map((e) => e.props?.action), { timeout: 15_000 })
    .toEqual(['start', 'skip']);

  // 走完的狀態有存起來，重新整理不會再走一次
  await page.reload();
  await expect(tab(page, t('tab.wish'))).toBeVisible();
  await tab(page, t('tab.wish')).click();
  await expect(page.getByText('紅燒肉').first()).toBeVisible();
});
