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
