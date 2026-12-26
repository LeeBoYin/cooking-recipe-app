import { expect, test, type Browser, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, PASSWORD, publishCook, raiseUserLimit, resetJoinLimit, sharePublicly, signUpWithInvite, sql, type User } from './db.ts';
import { backend } from './env.ts';
import { loginToApp, photoFile, pickPhotos } from './ui.ts';

// 公開分享頁（02 L）：公開 → 沒登入打開 → 停止 → 打不開。照片從畫面發佈，預覽圖才真的畫得出來、傳得上去。
// 權限由 pgTAP 測；Netlify 改寫 meta 由 netlify/lib/share-og.test.ts 測

const ogImageId = (cookId: string) => sql(`select coalesce(og_image_id::text, '') from public.share_links where cook_id = '${cookId}' and revoked_at is null;`);

async function publishWithPhotos(page: Page, author: User, title: string): Promise<string> {
  await loginToApp(page, author);
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.pick') }).click(), [
    photoFile(1200, 1500, 'first.png'),
    photoFile(1500, 1200, 'second.png'),
  ]);
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill(title);
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible();
  return sql(`select id from public.cooks where user_id = '${author.id}';`);
}

async function openSharePanel(page: Page) {
  await page.getByRole('button', { name: t('publicShare.title'), exact: true }).click();
  return page.getByRole('dialog', { name: t('publicShare.title'), exact: true });
}

/** 公開這一筆，回傳公開頁的路徑 */
async function publishLink(page: Page): Promise<string> {
  const panel = await openSharePanel(page);
  await panel.getByRole('button', { name: t('publicShare.public') }).click();
  const confirm = page.getByRole('dialog', { name: t('publicShare.confirm.title') });
  await expect(confirm.getByRole('img')).toHaveJSProperty('naturalWidth', 1200);
  await expect(confirm.getByRole('img')).toHaveJSProperty('naturalHeight', 630);
  await confirm.getByRole('button', { name: t('publicShare.confirm.publish') }).click();
  const url = await page.getByLabel(t('publicShare.done.url')).inputValue();
  return new URL(url).pathname;
}

async function visitor(browser: Browser) {
  const context = await browser.newContext();
  return await context.newPage();
}

test('公開一筆：沒登入看得到，好友能回到 App，停止後打不開', async ({ page, browser }) => {
  const author = createUser('阿美');
  const friend = createUser('小安');
  befriend(author, friend);
  const cookId = await publishWithPhotos(page, author, '公開三杯雞');
  await page.goto(`/cook/${cookId}`);
  const path = await publishLink(page);
  expect(path).toMatch(/^\/s\/[A-Za-z0-9_-]{22}$/);
  await expect.poll(() => ogImageId(cookId)).not.toBe('');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: t('publicShare.line') })).toBeVisible();

  const guest = await visitor(browser);
  await guest.goto(path);
  await expect(guest.getByRole('heading', { level: 1, name: '公開三杯雞' })).toBeVisible();
  await expect(guest.getByText(author.name)).toBeVisible();
  await expect(guest.getByRole('img', { name: t('cook.photoOf', { index: 1, total: 2 }) })).not.toHaveJSProperty('naturalWidth', 0);
  await expect(guest.getByRole('link', { name: t('publicPage.about') })).toBeVisible();
  await expect(guest.getByRole('link', { name: t('publicPage.openInApp') })).toHaveCount(0);
  await expect(guest.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');

  // Netlify 給爬蟲的預覽圖走同一個函式
  const image = await guest.request.post(`${backend().url}/functions/v1/share`, {
    headers: { apikey: backend().publishableKey },
    data: { action: 'image', token: path.slice(3) },
  });
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toBe('image/jpeg');

  const other = await visitor(browser);
  await loginToApp(other, friend);
  // 已登入的朋友直接進紀錄
  await other.goto(path);
  await expect(other).toHaveURL(new RegExp(`/cook/${cookId}$`));
  await expect(other.getByRole('heading', { level: 2, name: '公開三杯雞' })).toBeVisible();

  // 沒登入的朋友：從公開頁登入後回到同一筆
  const later = await visitor(browser);
  await later.goto(path);
  await later.getByRole('link', { name: t('publicPage.login') }).click();
  await later.getByLabel(t('signIn.email')).fill(friend.email);
  await later.getByLabel(t('signIn.password')).fill(PASSWORD);
  await later.getByRole('button', { name: t('signIn.submit'), exact: true }).click();
  await expect(later).toHaveURL(new RegExp(`/cook/${cookId}$`));

  // 公開中只有一條連結；作者打開公開頁停在那裡
  const panel = await openSharePanel(page);
  await expect(panel.getByRole('button', { name: t('publicShare.copyLink') })).toBeVisible();
  await expect(panel.getByRole('button', { name: t('publicShare.friends') })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const own = await page.context().newPage();
  await own.goto(path);
  await expect(own.getByRole('link', { name: t('publicPage.openInApp') })).toBeVisible();
  await own.close();

  await page.getByRole('button', { name: t('publicShare.line') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('publicShare.stop') }).click();
  await page.getByRole('button', { name: t('publicShare.stop'), exact: true }).click();
  await expect(page.getByText(t('publicShare.stop.done'))).toBeVisible();
  await expect(page.getByRole('button', { name: t('publicShare.line') })).toHaveCount(0);

  await guest.reload();
  await expect(guest.getByText(t('publicPage.gone'))).toBeVisible();
  await expect(guest.getByText('公開三杯雞')).toHaveCount(0);
});

test('頁尾：會員看不到這筆時沒有頁尾；登入了但沒加入的人看得到「我也想加入」', async ({ page }) => {
  const author = createUser('阿美');
  const path = `/s/${sharePublicly(author, publishCook(author, '頁尾的炒飯'))}`;
  const stranger = createUser('小路');
  await loginToApp(page, stranger);
  // 等兩個查詢都回來才看：還沒確定時本來就沒有頁尾
  const settled = page.waitForResponse((r) => r.url().includes('/rest/v1/user_settings') && r.request().method() === 'GET');
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: '頁尾的炒飯' })).toBeVisible();
  await (await settled).finished();
  await expect(page.locator('footer')).toHaveCount(0);

  // 沒有邀請就用 Google 登入的人：有登入狀態、沒有註冊資料
  sql(`delete from public.user_settings where user_id = '${stranger.id}';`);
  await page.reload();
  await expect(page.getByRole('button', { name: t('publicPage.join') })).toBeVisible();
});

test('在 LINE 裡從公開頁去登入：複製到的是那一頁，換瀏覽器才回得到同一筆', async ({ browser }) => {
  const author = createUser('阿美');
  const path = `/s/${sharePublicly(author, publishCook(author, '賴裡的炒麵'))}`;
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Line/14.0.0',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  await page.goto(path);
  await page.getByRole('link', { name: t('publicPage.login') }).click();
  await page.getByRole('button', { name: t('signIn.copyLink') }).click();
  await expect(page.getByRole('button', { name: t('signIn.linkCopied') })).toBeVisible();
  expect(new URL(await page.evaluate(() => navigator.clipboard.readText())).pathname).toBe(path);
});

test('公開中換了代表照，儲存後預覽圖重做', async ({ page }) => {
  const author = createUser('阿美');
  const cookId = await publishWithPhotos(page, author, '換照片的滷肉');
  await page.goto(`/cook/${cookId}`);
  await publishLink(page);
  await expect.poll(() => ogImageId(cookId)).not.toBe('');
  const before = ogImageId(cookId);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('cook.edit'), exact: true }).click();
  await expect(page.getByText(t('publicShare.editNotice'))).toBeVisible();
  await page.getByRole('button', { name: t('record.photos.remove', { index: 1 }) }).click();
  await page.getByRole('button', { name: t('cook.edit.save'), exact: true }).click();
  await expect(page.getByText(t('cook.edit.saved'))).toBeVisible();

  await expect.poll(() => ogImageId(cookId)).not.toMatch(new RegExp(`^(${before})?$`));
});

test('想加入：訪客留名 → 作者產生邀請 → 對方用連結加入', async ({ page, browser }) => {
  raiseUserLimit();
  resetJoinLimit();
  const author = createUser('阿美');
  const path = `/s/${sharePublicly(author, publishCook(author, '想加入的三杯雞'))}`;

  const guest = await visitor(browser);
  await guest.goto(path);
  await guest.getByRole('button', { name: t('publicPage.join') }).click();
  const dialog = guest.getByRole('dialog', { name: t('publicPage.join.who') });
  await dialog.getByLabel(t('publicPage.join.who')).fill('阿明');
  await dialog.getByRole('button', { name: t('publicPage.join.send') }).click();
  const sent = guest.getByText(t('publicPage.join.sent', { name: author.name }));
  await expect(sent).toBeVisible();
  // 同一支手機再打開記得已經送過
  await guest.reload();
  await expect(sent).toBeVisible();
  await expect(guest.getByRole('button', { name: t('publicPage.join') })).toHaveCount(0);

  await loginToApp(page, author);
  await page.goto('/notifications');
  // 通知不寫對方填的名字，點了到「我和朋友」
  await expect(page.getByText('阿明')).toHaveCount(0);
  await page.getByRole('button', { name: t('notifications.join_request') }).click();
  await expect(page).toHaveURL(/\/me#friends$/);
  await expect(page.getByRole('listitem').filter({ hasText: '阿明' }).getByText(t('addFriends.join.wants'))).toBeVisible();
  await expect(page.getByText(t('addFriends.join.from', { dish: '想加入的三杯雞' }))).toBeVisible();
  await page.getByRole('button', { name: t('addFriends.join.invite'), exact: true }).click();
  await expect(page).toHaveURL(/\/add-friend#add-new$/);
  await expect(page.getByText(t('inviteFriends.pending.for', { name: '阿明' }))).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: '阿明' }).getByText(t('addFriends.join.wants'))).toHaveCount(0);
  const url = new URL(await page.getByLabel(t('inviteFriends.linkLabel')).inputValue());

  const invitee = await visitor(browser);
  await invitee.goto(url.pathname);
  await expect(invitee.getByText(author.name).first()).toBeVisible();
  signUpWithInvite(url.pathname.split('/').at(-1)!, '阿明本人');

  await page.reload();
  await expect(page.getByRole('button', { name: /阿明本人/ })).toBeVisible();
});

test('想加入：略過就從清單拿掉', async ({ page, browser }) => {
  resetJoinLimit();
  const author = createUser('阿美');
  const path = `/s/${sharePublicly(author, publishCook(author, '略過的滷肉'))}`;
  const guest = await visitor(browser);
  await guest.goto(path);
  await guest.getByRole('button', { name: t('publicPage.join') }).click();
  await guest.getByRole('dialog').getByLabel(t('publicPage.join.who')).fill('不認識的人');
  await guest.getByRole('dialog').getByRole('button', { name: t('publicPage.join.send') }).click();
  await expect(guest.getByText(t('publicPage.join.sent', { name: author.name }))).toBeVisible();

  await loginToApp(page, author);
  await page.goto('/me');
  const row = page.getByRole('listitem').filter({ hasText: '不認識的人' }).getByText(t('addFriends.join.wants'));
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: t('addFriends.join.dismiss') }).click();
  await expect(row).toHaveCount(0);
});
