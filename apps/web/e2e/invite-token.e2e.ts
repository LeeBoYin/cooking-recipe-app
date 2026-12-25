import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import '../src/i18n/inner.ts';

// 邀請不能在「登入」這條路上丟掉。Google 登入沒辦法自動化，這裡看登入前手機記了什麼、按鈕給不給按。
// accept-invite 用假回應：這裡驗的是前端怎麼處理結果。

const TOKEN = 'e2e-invite-token';
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('pending-invite-token'));

async function mockOpen(page: Page, status: number, body: unknown) {
  await page.route('**/functions/v1/accept-invite', (route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      body: JSON.stringify(body),
    }),
  );
}

const valid = { ok: true, code: '000000', expiresAt: '2099-01-01T00:00:00Z', inviterName: '阿美' };

test('打開邀請連結後改按右上角的登入，邀請還在', async ({ page }) => {
  await mockOpen(page, 200, valid);
  await page.goto(`/invite/${TOKEN}`);
  await page.getByRole('link', { name: t('landing.header.signIn'), exact: true }).click();
  await expect(page.getByRole('button', { name: t('signIn.google') })).toBeVisible();
  expect(await stored(page)).toBe(TOKEN);
});

test('不能用的邀請連結不留下來', async ({ page }) => {
  await mockOpen(page, 400, { error: 'invite_used' });
  await page.goto(`/invite/${TOKEN}`);
  await expect(page.getByText(t('invite.used.title'))).toBeVisible();
  expect(await stored(page)).toBeNull();
});

test.describe('在 App 內建的瀏覽器', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 458.0' });

  test('登入頁不放 Google 按鈕，複製到的是邀請連結', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (text: string) => void sessionStorage.setItem('copied', text) },
      });
    });
    await mockOpen(page, 200, valid);
    await page.goto(`/invite/${TOKEN}`);
    await page.getByRole('link', { name: t('landing.header.signIn'), exact: true }).click();
    // 介紹頁上也有同一顆按鈕，等換到登入頁再找
    await expect(page.getByText(t('signIn.tagline'))).toBeVisible();
    await page.getByRole('button', { name: t('signIn.copyLink') }).click();
    await expect(page.getByRole('button', { name: t('signIn.linkCopied') })).toBeVisible();
    await expect(page.getByRole('button', { name: t('signIn.google') })).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toContain(`/invite/${TOKEN}?openExternalBrowser=1`);
  });
});
