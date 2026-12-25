// 2-114 草稿的照片存 3200px：草稿的原圖長邊 3200px，發佈與儲存時輸出縮成 1600px
import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, publishCook, sql, type User } from './db.ts';
import { loginToApp, photoFile, pickPhotos } from './ui.ts';

// 這個人唯一一筆紀錄的照片：照順序列出「寬x高」與照片 ID
function stored(user: User): { sizes: string[]; ids: string[] } {
  const out = sql(`select coalesce(string_agg(p.width || 'x' || p.height, ',' order by p.sort_order), ''), coalesce(string_agg(p.id::text, ',' order by p.sort_order), '')
from public.cooks c left join public.photos p on p.owner_id = c.id and p.owner_type = 'cook'
where c.user_id = '${user.id}' group by c.id;`);
  const [sizes = '', ids = ''] = out.split('|');
  return { sizes: sizes ? sizes.split(',') : [], ids: ids ? ids.split(',') : [] };
}

// 一張照片在 Storage 裡有幾個檔案（原圖、動態、縮圖）
const fileCount = (user: User, photoId: string) =>
  Number(sql(`select count(*) from storage.objects where bucket_id = 'photos' and name like 'users/${user.id}/%${photoId}%';`));

const longEdge = (size: string) => Math.max(...size.split('x').map(Number));

async function startRecord(page: Page, files: ReturnType<typeof photoFile>[]) {
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.pick') }).click(), files);
}

test('草稿存 3200px，發佈時輸出成 1600px：就算比例符合、沒編輯過也一樣', async ({ page }) => {
  test.setTimeout(120_000);
  const user = createUser('小安');
  await loginToApp(page, user);
  // 4:3 橫的、長邊 3300px（預設比例就是橫的，比例本來就符合）
  await startRecord(page, [photoFile(3300, 2475)]);
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await expect(page.getByText(t('record.write.savedState'))).toBeVisible();

  // 草稿裡是 3200px（原圖長邊 3200px）
  await expect.poll(() => stored(user).sizes[0]).toBe('3200x2400');
  const draftIds = stored(user).ids;

  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 60_000 });

  // 發佈後長邊 1600px、4:3，換成新的照片 ID
  const published = stored(user);
  expect(published.sizes).toEqual(['1600x1200']);
  expect(published.ids).not.toEqual(draftIds);

  // 慶祝的畫面結束之後，草稿的三個檔案刪掉，發佈的三個還在
  await expect.poll(() => fileCount(user, draftIds[0] as string)).toBe(0);
  expect(fileCount(user, published.ids[0] as string)).toBe(3);
  for (const size of published.sizes) expect(longEdge(size)).toBeLessThanOrEqual(1600);
});

test('編輯已發佈的紀錄加新照片：新的 3200px 輸出成 1600px，原本的照片沿用', async ({ page }) => {
  test.setTimeout(120_000);
  const user = createUser('小安');
  const cook = publishCook(user, '滷肉', { photoCount: 2 }); // 兩張 800x600，沒有比例
  const before = stored(user);
  await loginToApp(page, user);
  await page.goto(`/cook/${cook}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.photos.add') }).click(), [photoFile(3300, 2475)]);
  await page.getByRole('button', { name: t('cook.edit.save'), exact: true }).click();

  await expect.poll(() => stored(user).sizes.length, { timeout: 60_000 }).toBe(3);
  const after = stored(user);
  expect(after.ids.slice(0, 2)).toEqual(before.ids);
  expect(after.sizes[2]).toBe('1600x1200');
  for (const size of after.sizes) expect(longEdge(size)).toBeLessThanOrEqual(1600);
});
