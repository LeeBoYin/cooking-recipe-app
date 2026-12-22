// 2-110 編輯照片：裁切的位置（02 H〈編輯照片〉、17 畫面 5e）。
// 測試照片左半邊紅、右半邊藍：發佈後的照片是紅的，才證明露出的是左邊那個部位。
import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { backend } from './env.ts';
import { createUser, sql, type User } from './db.ts';
import { loginToApp, photoFile, pickPhotos, tab, twoFingers } from './ui.ts';

const RED: [number, number, number] = [210, 40, 40];
const BLUE: [number, number, number] = [40, 40, 210];
// 320x240 的橫照片，左紅右藍；選方形時預設置中，兩種顏色各一半
const SPLIT = photoFile(320, 240, 'split.png', { left: RED, right: BLUE });
const PLAIN = photoFile(320, 240, 'plain.png');

type Stored = { id: string; storagePath: string; edit: string; width: number; height: number };

// 這個人唯一一筆紀錄的照片，照順序
function photos(user: User): Stored[] {
  const out = sql(`select p.id || '|' || p.storage_path || '|' || coalesce(p.edit::text, '') || '|' || p.width || '|' || p.height
from public.cooks c join public.photos p on p.owner_id = c.id and p.owner_type = 'cook'
where c.user_id = '${user.id}' order by p.sort_order;`);
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id = '', storagePath = '', edit = '', width = '0', height = '0'] = line.split('|');
      return { id, storagePath, edit, width: Number(width), height: Number(height) };
    });
}

// 讀 Storage 裡的照片，量幾個位置（0–1）的顏色
async function colorsAt(page: Page, storagePath: string, points: [number, number][]): Promise<number[][]> {
  const { url, secretKey } = backend();
  return page.evaluate(
    async ({ url, key, path, points }) => {
      const res = await fetch(`${url}/storage/v1/object/photos/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
      const bitmap = await createImageBitmap(await res.blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      ctx.drawImage(bitmap, 0, 0);
      return points.map(([fx, fy]) => Array.from(ctx.getImageData(Math.floor(fx * (bitmap.width - 1)), Math.floor(fy * (bitmap.height - 1)), 1, 1).data.slice(0, 3)));
    },
    { url, key: secretKey, path: storagePath, points },
  );
}

const isRed = ([r = 0, , b = 0]: number[]) => r > 150 && b < 100;
const isBlue = ([r = 0, , b = 0]: number[]) => b > 150 && r < 100;

const ratioTab = (page: Page, id: 'tall' | 'square' | 'wide') => page.getByRole('tab', { name: t(`record.photos.ratio.${id}`) });
const editDialog = (page: Page) => page.getByRole('dialog', { name: t('record.photoEdit.title') });

async function startRecord(page: Page, files: ReturnType<typeof photoFile>[]) {
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.pick') }).click(), files);
}

// 打開編輯畫面，這個檔的測試都在「裁切」那一頁
async function openEditor(page: Page) {
  await page.getByRole('button', { name: t('record.photos.edit'), exact: true }).click();
  await expect(editDialog(page)).toBeVisible();
  await editDialog(page).getByRole('tab', { name: t('record.photoEdit.page.crop') }).click();
}

// 放大到 2 倍，再把照片往右拖到底：框對到照片的左上方
async function cropToLeft(page: Page) {
  const stage = editDialog(page).getByRole('img', { name: t('record.photoEdit.frame') });
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  // 用滾輪事件縮放（兩指縮放另有 CDP 的測試）
  await stage.dispatchEvent('wheel', { deltaY: -1500, clientX: cx, clientY: cy });
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + box.width, cy, { steps: 8 });
  await page.mouse.up();
}

test('裁切 → 存草稿 → 重新打開還在 → 發佈後的照片是那個部位', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();

  await openEditor(page);
  await cropToLeft(page);
  await page.screenshot({ path: 'test-results/photo-crop-editing.png' });
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.done') }).click();
  await expect(editDialog(page)).toBeHidden();

  // 草稿自動存：edit 進了資料庫（只有裁切，沒有調色）
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 20_000 }).toContain('"zoom": 2');
  const saved = JSON.parse(photos(user)[0]?.edit as string) as { filter: string; strength: number; crop: { cx: number; cy: number; zoom: number } };
  expect(saved).toMatchObject({ filter: 'original', strength: 50 });
  expect(saved.crop.cx).toBeLessThan(0.25);
  expect(saved.crop.zoom).toBe(2);
  await page.screenshot({ path: 'test-results/photo-crop-organize.png' });

  // 重新打開草稿（換一個全新的頁面，等於換裝置）：編輯的樣子還在，可以接著編輯、可以還原
  await page.reload();
  await expect(ratioTab(page, 'square')).toHaveAttribute('aria-selected', 'true');
  await openEditor(page);
  await expect(editDialog(page).getByRole('button', { name: t('record.photoEdit.reset') })).toBeEnabled();
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.cancel') }).click();
  await expect(editDialog(page)).toBeHidden();

  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });

  // 發佈後：換成新的照片、沒有 edit、是方形，而且整張都是左邊的紅色
  const [after] = photos(user);
  expect(after?.edit).toBe('');
  expect(after?.width).toBe(after?.height);
  const colors = await colorsAt(page, after?.storagePath as string, [[0.1, 0.1], [0.5, 0.5], [0.9, 0.9], [0.9, 0.1], [0.1, 0.9]]);
  for (const c of colors) expect(isRed(c)).toBe(true);
});

test('沒裁切過的照片，置中裁的結果左右都有（對照）', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });
  const [after] = photos(user);
  const [left, right] = await colorsAt(page, after?.storagePath as string, [[0.1, 0.5], [0.9, 0.5]]);
  expect(isRed(left as number[])).toBe(true);
  expect(isBlue(right as number[])).toBe(true);
});

test('編輯已發佈的紀錄：裁切後按儲存才套用，換成新的照片', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });
  const [before] = photos(user);
  // 預設橫 4:3、照片本來就是 4:3：沿用原本的照片
  expect(before?.width).toBe(320);

  await page.goto(`/cook/${sql(`select id from public.cooks where user_id = '${user.id}';`)}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();
  await openEditor(page);
  await cropToLeft(page);
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.done') }).click();
  await expect(editDialog(page)).toBeHidden();
  // 按儲存之前資料庫沒動
  expect(photos(user)[0]?.id).toBe(before?.id);
  await page.getByRole('button', { name: t('cook.edit.save'), exact: true }).click();
  await expect.poll(() => photos(user)[0]?.id, { timeout: 30_000 }).not.toBe(before?.id);

  const [after] = photos(user);
  expect(after?.edit).toBe('');
  const colors = await colorsAt(page, after?.storagePath as string, [[0.1, 0.1], [0.5, 0.5], [0.9, 0.9]]);
  for (const c of colors) expect(isRed(c)).toBe(true);
});

test('取消：沒改過直接關；改過先問，繼續編輯留在畫面、放棄才關掉；手機的返回等於取消', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();

  // 沒改過：取消直接關
  await openEditor(page);
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.cancel') }).click();
  await expect(editDialog(page)).toBeHidden();

  // 改過：先問
  await openEditor(page);
  await cropToLeft(page);
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.cancel') }).click();
  const ask = page.getByRole('alertdialog', { name: t('record.photoEdit.discard.title') });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: t('record.photoEdit.discard.stay') }).click();
  await expect(ask).toBeHidden();
  await expect(editDialog(page)).toBeVisible();

  // 手機的返回等於取消：改過先問，放棄就關掉、停在原本那一頁
  const path = new URL(page.url()).pathname;
  await page.goBack();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: t('record.photoEdit.discard.confirm') }).click();
  await expect(editDialog(page)).toBeHidden();
  expect(new URL(page.url()).pathname).toBe(path);
  await expect(ratioTab(page, 'square')).toBeVisible();

  // 放棄之後什麼都沒存
  await page.waitForTimeout(1500);
  expect(photos(user)[0]?.edit ?? '').toBe('');

  // 完成之後，返回就是離開這一頁，不再是取消
  await openEditor(page);
  await cropToLeft(page);
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.done') }).click();
  await expect(editDialog(page)).toBeHidden();
  expect(new URL(page.url()).pathname).toBe(path);
});

test('沒改過的照片不換新的照片 ID，只有裁切過的那一張換', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT, PLAIN]);
  await expect(ratioTab(page, 'wide')).toHaveAttribute('aria-selected', 'true');
  await openEditor(page);
  await cropToLeft(page);
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.done') }).click();

  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await expect(page.getByText(t('record.write.savedState'))).toBeVisible();
  await expect.poll(() => photos(user).map((p) => p.edit !== '').join(), { timeout: 20_000 }).toBe('true,false');
  const before = photos(user);
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });
  const after = photos(user);
  expect(after).toHaveLength(2);
  expect(after[0]?.id).not.toBe(before[0]?.id);
  expect(after[1]?.id).toBe(before[1]?.id);
});

test('大圖先用 1080px，開始放大才換成最大的檔；換到別張就放掉，同時只留一張', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT, PLAIN]);
  await ratioTab(page, 'tall').click();
  await openEditor(page);
  const dialog = editDialog(page);
  const stage = dialog.getByRole('img', { name: t('record.photoEdit.frame') });
  // 兩張：圓點與箭頭；第一張沒有往前的箭頭
  await expect(dialog.getByRole('button', { name: t('record.photoEdit.next') })).toBeVisible();
  await expect(dialog.getByRole('button', { name: t('record.photoEdit.prev') })).toBeHidden();
  await page.screenshot({ path: 'test-results/photo-crop-two.png' });

  // 還沒放大：只有 1080px 的那一張
  await expect(stage.locator('img')).toHaveCount(1);
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  await stage.dispatchEvent('wheel', { deltaY: -400, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
  // 開始放大：換上最大的檔（手機上還有原檔，直接用，是 blob 網址）
  await expect(stage.locator('img')).toHaveCount(2);
  await expect(stage.locator('img').nth(1)).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => stage.locator('img').nth(1).evaluate((el) => getComputedStyle(el).opacity)).toBe('1');

  // 換到別張：放掉，只剩 1080px 的
  await dialog.getByRole('button', { name: t('record.photoEdit.next') }).click();
  await expect(stage.locator('img')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: t('record.photoEdit.next') })).toBeHidden();
  await expect(dialog.getByRole('button', { name: t('record.photoEdit.prev') })).toBeVisible();
  // 回到第一張：放大的狀態還記著，再放大才再載入
  await dialog.getByRole('button', { name: t('record.photoEdit.prev') }).click();
  await expect(stage.locator('img')).toHaveCount(1);
});

test('已發佈的紀錄：放大時載入 1600px 的檔；載入失敗就維持 1080px，不擋操作', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });
  const [published] = photos(user);
  const cookId = sql(`select id from public.cooks where user_id = '${user.id}';`);
  await page.goto(`/cook/${cookId}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();

  // 最大的檔載入失敗：維持 1080px，照樣能拖、能完成
  const largeUrl = `**/storage/v1/object/sign/photos/users/*/${published?.id}.webp*`;
  await page.route(largeUrl, (route) => route.abort());
  await openEditor(page);
  const dialog = editDialog(page);
  const stage = dialog.getByRole('img', { name: t('record.photoEdit.frame') });
  let box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  await stage.dispatchEvent('wheel', { deltaY: -1500, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  await expect(stage.locator('img')).toHaveCount(1);
  await dialog.getByRole('button', { name: t('record.photoEdit.cancel') }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: t('record.photoEdit.discard.confirm') }).click();
  await expect(dialog).toBeHidden();

  // 沒擋的時候：換上 1600px 的檔（雲端的簽名網址）
  await page.unroute(largeUrl);
  await openEditor(page);
  box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  await stage.dispatchEvent('wheel', { deltaY: -400, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
  await expect(stage.locator('img')).toHaveCount(2);
  await expect(stage.locator('img').nth(1)).toHaveAttribute('src', new RegExp(`/object/sign/photos/users/[^/]+/${published?.id}\\.webp`));
});

type Saved = { crop: { cx: number; cy: number; zoom: number } };
const savedEdit = (user: User): Saved => JSON.parse(photos(user)[0]?.edit as string) as Saved;

test('兩指縮放：拉開 1.5 倍就是 1.5 倍（兩根手指的移動事件連著來也不漏）', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);

  const stage = editDialog(page).getByRole('img', { name: t('record.photoEdit.frame') });
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const fingers = await twoFingers(page);
  const touch = (half: number) => fingers.touch({ x: cx - half, y: cy }, { x: cx + half, y: cy });
  // 兩指距離 120 → 180：每一步兩根手指各送一個 pointermove
  await touch(60);
  for (let i = 1; i <= 6; i += 1) await touch(60 + (i * 30) / 6);
  await fingers.lift();

  await editDialog(page).getByRole('button', { name: t('record.photoEdit.done') }).click();
  await expect(editDialog(page)).toBeHidden();
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 20_000 }).toContain('"crop"');
  expect(savedEdit(user).crop.zoom).toBeGreaterThan(1.45);
  expect(savedEdit(user).crop.zoom).toBeLessThan(1.55);
});

test('單指拖曳：同一個瞬間連著來的多個移動事件都算', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);

  const stage = editDialog(page).getByRole('img', { name: t('record.photoEdit.frame') });
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await stage.dispatchEvent('wheel', { deltaY: -1500, clientX: cx, clientY: cy }); // 放大到 2 倍
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  // 10 個移動事件在同一個工作裡送出，中間 React 來不及重畫
  await stage.evaluate(
    (el, { x, y }) => {
      for (let i = 1; i <= 10; i += 1) {
        el.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: x + i * 10, clientY: y, bubbles: true }));
      }
    },
    { x: cx, y: cy },
  );
  await page.mouse.up();
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.done') }).click();
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 20_000 }).toContain('"crop"');

  // 照片 320x240、方框在 2 倍時露出 120 個照片像素；往右拖 100 個畫面像素 → 中心往左移
  const expected = 0.5 - ((100 * 120) / box.width) / 320;
  expect(savedEdit(user).crop.cx).toBeGreaterThan(expected - 0.02);
  expect(savedEdit(user).crop.cx).toBeLessThan(expected + 0.02);
});

test('照片還在上傳時裁切、離開再回來：裁切還在，傳完後存進草稿', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  // 檔案傳不上去（斷線：暫存會留著）：照片只有手機上有，雲端還沒有資料列
  await page.route('**/storage/v1/object/photos/**', (route) => route.abort('connectionfailed'));
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);
  await cropToLeft(page);
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.done') }).click();
  await expect(editDialog(page)).toBeHidden();
  // 寫了菜名，草稿存起來了（照片還沒傳完，不在草稿裡），然後離開
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await expect(page.getByText(t('record.write.savedState'))).toBeVisible();
  expect(photos(user)).toHaveLength(0);

  await page.unroute('**/storage/v1/object/photos/**');
  await page.reload();
  // 重新打開：照片從手機的暫存掛回來，裁切還在
  await expect(page.getByLabel(t('record.write.dishName'))).toHaveValue('番茄炒蛋');
  await page.goBack();
  await expect(ratioTab(page, 'square')).toHaveAttribute('aria-selected', 'true');
  await openEditor(page);
  await expect(editDialog(page).getByRole('button', { name: t('record.photoEdit.reset') })).toBeEnabled();
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.cancel') }).click();
  // 傳完之後，裁切存進資料庫的草稿
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 30_000 }).toContain('"zoom": 2');
});

test('兩指一起移動：照片跟著走，放大倍數不變', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);

  const stage = editDialog(page).getByRole('img', { name: t('record.photoEdit.frame') });
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await stage.dispatchEvent('wheel', { deltaY: -1500, clientX: cx, clientY: cy }); // 放大到 2 倍（上限）
  // 兩指距離固定 120，一起往左 100px。兩指的事件分開到、距離會一下變大一下變回來，倍數不能因此越滑越小
  const fingers = await twoFingers(page);
  for (let i = 0; i <= 10; i += 1) {
    const x = cx - i * 10;
    await fingers.touch({ x: x - 60, y: cy }, { x: x + 60, y: cy });
  }
  await fingers.lift();

  await editDialog(page).getByRole('button', { name: t('record.photoEdit.done') }).click();
  await expect(editDialog(page)).toBeHidden();
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 20_000 }).toContain('"crop"');
  // 照片 320x240、方框在 2 倍時露出 120 個照片像素；往左 100 個畫面像素 → 中心往右移
  const expected = 0.5 + (100 * 120) / box.width / 320;
  expect(savedEdit(user).crop.zoom).toBe(2);
  expect(savedEdit(user).crop.cx).toBeGreaterThan(expected - 0.02);
  expect(savedEdit(user).crop.cx).toBeLessThan(expected + 0.02);
});

test('大頭貼裁切：兩指一起移動，照片跟著走，放大倍數不變', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await tab(page, t('tab.me')).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('me.avatar.pick') }).click(), [SPLIT]);
  const dialog = page.getByRole('dialog', { name: t('me.avatar.crop.title') });
  const img = dialog.locator('img');
  await expect(dialog.getByRole('button', { name: t('me.avatar.crop.use') })).toBeEnabled();

  // 照片的 transform：matrix(倍率, 0, 0, 倍率, x, y)
  const matrix = () =>
    img.evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return { scale: m.a, x: m.e };
    });
  const before = await matrix();
  const box = (await img.locator('..').boundingBox()) as { x: number; y: number; width: number; height: number };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const fingers = await twoFingers(page);
  for (let i = 0; i <= 8; i += 1) {
    const x = cx + i * 5;
    await fingers.touch({ x: x - 60, y: cy }, { x: x + 60, y: cy });
  }
  await fingers.lift();

  await expect.poll(async () => Math.round((await matrix()).x - before.x)).toBe(40);
  expect((await matrix()).scale).toBeCloseTo(before.scale, 5);
});
