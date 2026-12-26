import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, publishCook, sql, type User } from './db.ts';
import { loginToApp, photoFile, pickPhotos } from './ui.ts';

const WIDE = photoFile(160, 120);
const TALL = photoFile(120, 160);

// 這個人唯一一筆紀錄的照片：照順序列出「寬x高」，加上紀錄的比例
function stored(user: User): { ratio: string | null; sizes: string[]; ids: string[] } {
  const out = sql(`select coalesce(c.photo_ratio, ''), coalesce(string_agg(p.width || 'x' || p.height, ',' order by p.sort_order), ''), coalesce(string_agg(p.id::text, ',' order by p.sort_order), '')
from public.cooks c left join public.photos p on p.owner_id = c.id and p.owner_type = 'cook'
where c.user_id = '${user.id}' group by c.id, c.photo_ratio;`);
  const [ratio = '', sizes = '', ids = ''] = out.split('|');
  return { ratio: ratio || null, sizes: sizes ? sizes.split(',') : [], ids: ids ? ids.split(',') : [] };
}

const aspect = (size: string) => {
  const [w = 0, h = 0] = size.split('x').map(Number);
  return w / h;
};

async function startRecord(page: Page, files: ReturnType<typeof photoFile>[]) {
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.pick') }).click(), files);
}

const ratioTab = (page: Page, id: 'tall' | 'square' | 'wide') => page.getByRole('tab', { name: t(`record.photos.ratio.${id}`) });

test('直橫混選：預設照第一張的方向，換成直 4:5 發佈後每一張都是 4:5', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [WIDE, TALL, WIDE]);

  // 預設照第一張（橫的）
  await expect(ratioTab(page, 'wide')).toHaveAttribute('aria-selected', 'true');
  await expect(ratioTab(page, 'tall')).toHaveAttribute('aria-selected', 'false');
  // 大圖就是發佈後的樣子：換成直的，框變成 4:5
  await ratioTab(page, 'tall').click();
  await expect(ratioTab(page, 'tall')).toHaveAttribute('aria-selected', 'true');
  const frame = page.locator('img[draggable="false"]').first().locator('..');
  await expect.poll(async () => {
    const box = await frame.boundingBox();
    return box ? Math.round((box.width / box.height) * 100) : 0;
  }).toBe(80);

  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible();

  const { ratio, sizes } = stored(user);
  expect(ratio).toBe('tall');
  expect(sizes).toHaveLength(3);
  for (const size of sizes) expect(aspect(size)).toBeCloseTo(0.8, 1);
});

test('比例本來就符合的照片不換新的照片 ID', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [photoFile(120, 150)]); // 剛好 4:5
  await expect(ratioTab(page, 'tall')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('蛋餅');
  // 草稿存好之後記下照片 ID，發佈後要一樣
  await expect(page.getByText(t('record.write.savedState'))).toBeVisible();
  const before = stored(user).ids;
  expect(before).toHaveLength(1);
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible();
  expect(stored(user).ids).toEqual(before);
});

test('舊紀錄（沒選過比例）：只改文字不動照片，比例那一條都不選；加了照片才整篇統一', async ({ page }) => {
  const user = createUser('小安');
  const cook = publishCook(user, '滷肉', { photoCount: 2 }); // 兩張 800x600，沒有比例
  const before = stored(user);
  expect(before.ratio).toBeNull();
  await loginToApp(page, user);
  await page.goto(`/cook/${cook}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();

  for (const id of ['tall', 'square', 'wide'] as const) await expect(ratioTab(page, id)).toHaveAttribute('aria-selected', 'false');
  await page.getByLabel(t('record.write.dishName')).fill('滷肉飯');
  await page.getByRole('button', { name: t('cook.edit.save'), exact: true }).click();
  await expect(page.getByRole('heading', { name: '滷肉飯', exact: true })).toBeVisible();
  const afterText = stored(user);
  expect(afterText.ratio).toBeNull();
  expect(afterText.ids).toEqual(before.ids);
  expect(afterText.sizes).toEqual(before.sizes);

  // 加一張直的：整篇統一成最接近現在顯示的那一種（800x600 是橫 4:3）
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.photos.add') }).click(), [TALL]);
  await expect(ratioTab(page, 'wide')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: t('cook.edit.save'), exact: true }).click();
  await expect.poll(() => stored(user).ratio).toBe('wide');
  const afterAdd = stored(user);
  expect(afterAdd.sizes).toHaveLength(3);
  for (const size of afterAdd.sizes) expect(aspect(size)).toBeCloseTo(4 / 3, 1);
  // 本來就是 4:3 的兩張沿用原本的照片
  expect(afterAdd.ids.slice(0, 2)).toEqual(before.ids);
});

test('照片沒傳成功：提示再按一次，重按後發佈成功，草稿與原本的照片都還在', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  let uploads = 0;
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && r.url().includes('/storage/v1/object/photos/')) uploads += 1;
  });
  await startRecord(page, [WIDE]);
  // 原本的三個檔案傳完之後，再讓後面的上傳都失敗（輸出的新照片傳不上去）
  await expect.poll(() => uploads).toBeGreaterThanOrEqual(3);
  await page.route('**/storage/v1/object/photos/**', (route) => route.fulfill({ status: 400, body: '{"message":"blocked"}', contentType: 'application/json' }));
  await ratioTab(page, 'tall').click();
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('紅燒肉');
  await expect(page.getByText(t('record.write.savedState'))).toBeVisible();

  const publish = page.getByRole('button', { name: t('record.write.publish') });
  await publish.click();
  await expect(page.getByText(t('record.photos.notReady'))).toBeVisible();
  // 沒發佈，草稿與原本的照片都還在
  await expect(publish).toBeEnabled();
  expect(stored(user).sizes).toHaveLength(1);

  await page.unroute('**/storage/v1/object/photos/**');
  await publish.click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible();
  const { ratio, sizes } = stored(user);
  expect(ratio).toBe('tall');
  expect(aspect(sizes[0] as string)).toBeCloseTo(0.8, 1);
});

test('原本的照片沒傳成功（比例本來就符合）：提示再按一次，重按立刻重傳、發佈成功，照片 ID 不變', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  // 一開始檔案就傳不上去（斷線；4xx 會被當成永久失敗丟掉暫存）：發佈時要等的是原本的照片
  await page.route('**/storage/v1/object/photos/**', (route) => route.abort('connectionfailed'));
  await startRecord(page, [photoFile(120, 150)]); // 剛好 4:5，不用輸出
  await expect(ratioTab(page, 'tall')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('蛋餅');

  const publish = page.getByRole('button', { name: t('record.write.publish') });
  await publish.click();
  await expect(page.getByText(t('record.photos.notReady'))).toBeVisible({ timeout: 60_000 });
  await expect(publish).toBeEnabled();

  await page.unroute('**/storage/v1/object/photos/**');
  await publish.click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });
  const { ratio, sizes } = stored(user);
  expect(ratio).toBe('tall');
  expect(sizes).toHaveLength(1);
  expect(aspect(sizes[0] as string)).toBeCloseTo(0.8, 1);
});

test('發佈等照片時：整個畫面鎖住（含「更多」）、不會有自動存檔和發佈同時送出', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  let uploads = 0;
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && r.url().includes('/storage/v1/object/photos/')) uploads += 1;
  });
  const rpcs: string[] = [];
  page.on('request', (r) => {
    const m = /\/rest\/v1\/rpc\/(save_cook|publish_cook)/.exec(r.url());
    if (m && r.method() === 'POST') rpcs.push(m[1] as string);
  });
  await startRecord(page, [WIDE]);
  await expect.poll(() => uploads).toBeGreaterThanOrEqual(3);
  // 之後輸出的新照片傳得很慢：發佈要等一陣子
  await page.route('**/storage/v1/object/photos/**', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await ratioTab(page, 'tall').click();
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('滷肉飯');
  await expect(page.getByText(t('record.write.savedState'))).toBeVisible();

  const before = rpcs.length;
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByRole('button', { name: t('record.write.publishing') })).toBeVisible();
  await expect(page.getByRole('button', { name: t('record.write.more') })).toBeDisabled();
  const locked = await page.getByLabel(t('record.write.dishName')).evaluate((el) => el.closest('[inert]') !== null);
  expect(locked).toBe(true);

  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });
  const after = rpcs.slice(before);
  // 發佈前最多再存兩次（按下去一次、等完照片一次），最後一個一定是發佈，發佈之後不再有存檔
  expect(after.at(-1)).toBe('publish_cook');
  expect(after.filter((n) => n === 'publish_cook')).toHaveLength(1);
  expect(after.filter((n) => n === 'save_cook').length).toBeLessThanOrEqual(2);
});

test('編輯：舊紀錄的大圖照發佈的樣子裁成框；儲存等照片時文字欄也鎖住', async ({ page }) => {
  const user = createUser('小安');
  const cook = publishCook(user, '滷肉', { photoCount: 1 }); // 800x600，沒有比例
  await loginToApp(page, user);
  await page.goto(`/cook/${cook}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();

  // 沒選過比例：大圖用第一張的比例（4:3）當框，照片 cover 裁切，不是 contain
  const img = page.locator('img.object-cover').first();
  await expect(img).toBeVisible();
  const box = await img.evaluate((el) => (el.parentElement as HTMLElement).style.cssText);
  expect(box).toContain('width: 100%');
  expect(box).toMatch(/height: 75/);

  // 輸出要先讀原圖（簽名網址），拖慢所有 Storage 的請求，鎖定的狀態才有時間檢查
  await page.route('**/storage/v1/**', async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.continue();
  });
  await ratioTab(page, 'tall').click();
  await page.getByRole('button', { name: t('cook.edit.save'), exact: true }).click();
  await expect(page.getByRole('button', { name: t('cook.edit.saving') })).toBeVisible();
  const locked = await page.getByLabel(t('record.write.dishName')).evaluate((el) => el.closest('[inert]') !== null);
  expect(locked).toBe(true);
  // 測試資料的照片沒有真的檔案，輸出不起來：提示後解除鎖定、資料沒動
  await expect(page.getByText(t('cook.edit.photosNotReady'))).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel(t('record.write.dishName'))).toBeEditable();
  expect(stored(user).ratio).toBeNull();
});

test('編輯紀錄：儲存在頂端列，捲到下面不收起、直接按得到；沒有取消，返回時先確認', async ({ page }) => {
  const user = createUser('小安');
  const cook = publishCook(user, '滷肉', { photoCount: 1 });
  await loginToApp(page, user);
  await page.goto(`/cook/${cook}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();
  await expect(page.getByRole('heading', { name: t('cook.edit.title'), exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: t('common.cancel'), exact: true })).toHaveCount(0);

  await page.getByLabel(t('record.write.dishName')).fill('滷肉飯');
  // 改過、按返回：先問，留下來繼續編輯
  await page.getByRole('button', { name: t('common.back') }).click();
  await page.getByRole('button', { name: t('cook.edit.leaveStay') }).click();

  // 輸入框有焦點時頂端列本來就不收，先移開；停在頁面中段（頂端與最底也本來就不收）
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.navHidden)).toBe('true');
  const save = page.getByRole('button', { name: t('cook.edit.save'), exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(page.getByText(t('cook.edit.saved'))).toBeVisible();
  expect(sql(`select title from public.cooks where id = '${cook}';`)).toBe('滷肉飯');
});

test('伺服器說輸出的檔案不在（photo_file_missing）：重按會重新輸出成新的照片 ID，不是一直送同一批', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  const sent: string[][] = [];
  let first = true;
  await page.route('**/rest/v1/rpc/publish_cook', async (route) => {
    const body = route.request().postDataJSON() as { p_photos: { id: string }[] };
    sent.push(body.p_photos.map((p) => p.id));
    if (first) {
      first = false;
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'P0001', message: 'photo_file_missing', details: null, hint: null }) });
    } else await route.continue();
  });
  await startRecord(page, [WIDE]);
  await ratioTab(page, 'tall').click();
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('滷肉飯');
  const publish = page.getByRole('button', { name: t('record.write.publish') });
  await publish.click();
  await expect(page.getByText(t('record.photos.notReady'))).toBeVisible();
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });
  expect(sent).toHaveLength(2);
  expect(sent[1]).not.toEqual(sent[0]);
  expect(stored(user).ids).toEqual(sent[1]);
});

test('寫內容點某一張照片：回整理照片時大圖停在那張；點「編輯」格從第一張開始', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [WIDE, WIDE, WIDE]);
  const position = (index: number) => page.getByText(t('record.photos.position', { index, total: 3 }), { exact: true });

  // 等換頁的轉場播完再點：還在播時點不到，Playwright 會先捲動再試，把縮圖捲到頂端列底下，點到的就是頂端列
  const toWrite = async () => {
    await page.getByRole('button', { name: t('record.photos.next') }).click();
    await expect(page.getByLabel(t('record.write.dishName'))).toBeVisible();
    await expect(page.locator('html[data-vt]')).toHaveCount(0);
  };

  await toWrite();
  await page.getByRole('button', { name: t('record.write.editPhoto', { index: 3 }) }).click();
  await expect(position(3)).toBeVisible();

  await toWrite();
  await page.getByRole('button', { name: t('record.write.edit'), exact: true }).click();
  await expect(position(1)).toBeVisible();
});
