import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, sql } from './db.ts';
import { loginToApp, tab } from './ui.ts';

test('動態已經有新朋友的歡迎卡片時，推薦小卡不重複列他', async ({ page }) => {
  const viewer = createUser('小安');
  const mei = createUser('阿美');
  const lin = createUser('小林');
  const newcomer = createUser('小新');
  befriend(mei, viewer);
  befriend(mei, lin);
  befriend(mei, newcomer);
  sql(`select private.create_welcome_post('${newcomer.id}', '${mei.id}');`);

  const loaded = page.waitForResponse((r) => r.url().includes('/rpc/suggestion_card'));
  await loginToApp(page, viewer);
  await loaded;
  // 卡片比動態晚回來時不插進去：離開再回到動態，讀好的卡片才一定在
  await tab(page, t('tab.mine')).click();
  await tab(page, t('tab.feed')).click();
  const card = page.getByRole('complementary', { name: t('feed.suggestionCard.title') });
  await expect(card.getByText(lin.name, { exact: true })).toBeVisible();
  await expect(card.getByText(newcomer.name, { exact: true })).toHaveCount(0);
  await expect(page.getByText(t('feed.welcome.know', { name: newcomer.name }))).toBeVisible();
});
