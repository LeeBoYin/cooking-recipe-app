import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser } from './db.ts';
import { loginToApp, onPhone, tab } from './ui.ts';

// 打開動態時，這幾個讀取各只發一次（CORS 的 OPTIONS 預檢不算）
const READS = [
  ['user_settings', /\/rest\/v1\/user_settings\?/],
  ['my_friends', /\/rpc\/my_friends/],
  ['has_unread_notifications', /\/rpc\/has_unread_notifications/],
  ['invite_card', /\/rpc\/invite_card/],
  ['my_join_requests', /\/rpc\/my_join_requests/],
] as const;

function countReads(page: Page) {
  const counts: Record<string, number> = {};
  const reset = () => READS.forEach(([name]) => (counts[name] = 0));
  reset();
  page.on('request', (r) => {
    if (r.method() === 'OPTIONS') return;
    for (const [name, url] of READS) if (url.test(r.url())) counts[name]!++;
  });
  return { counts, reset };
}

// 通知的 Realtime 訂閱有回應了：剛連上的補讀（如果有）在這一刻就發出去
function subscribed(page: Page) {
  return new Promise<void>((resolve) => {
    page.on('websocket', (ws) => {
      ws.on('framereceived', ({ payload }) => {
        const text = String(payload);
        if (text.includes('notifications:') && text.includes('phx_reply')) resolve();
      });
    });
  });
}

const once = Object.fromEntries(READS.map(([name]) => [name, 1]));

test('打開動態：帳號設定、好友、紅點、邀請卡片各只讀一次', async ({ page }) => {
  const a = createUser('開甲');
  befriend(a, createUser('開乙'));
  const { counts, reset } = countReads(page);

  const open = async (run: () => Promise<unknown>) => {
    reset();
    const live = subscribed(page);
    const unread = page.waitForResponse(/has_unread_notifications/);
    await run();
    await Promise.all([live, unread]);
    // 換到別的分頁、等那一頁畫出來，之前該發的請求都發了
    await tab(page, t('tab.me')).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByRole('button', { name: t('me.name.edit') })).toBeVisible();
    expect(counts).toEqual(once);
  };

  await test.step('第一次登入', () => open(() => loginToApp(page, a)));
  // 有上次的設定在手機上，也照樣重讀一次
  await expect.poll(() => onPhone(page)).toContain('onboarding_completed_at');
  await test.step('冷啟動', () =>
    open(async () => {
      // 讓邀請卡片比動態先回來（正式站常見的順序）：設定回來、動態掛上時，卡片已經讀好了
      const invite = page.waitForResponse(/rpc\/invite_card/).then((r) => r.finished());
      await page.route(READS[0][1], async (route) => {
        await invite;
        await route.continue();
      });
      await page.goto('about:blank');
      await page.goto('/');
    }));

  await test.step('回到動態還是會再問一次邀請卡片', async () => {
    const card = page.waitForResponse(/rpc\/invite_card/);
    await tab(page, t('tab.feed')).click();
    await card;
  });
});
