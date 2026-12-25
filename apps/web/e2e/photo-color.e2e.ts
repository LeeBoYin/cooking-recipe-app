// 2-112 編輯照片：調色（02 H〈編輯照片〉、17 畫面 5e）。
// 測試照片左半邊紅、右半邊藍；調色後發佈的照片，顏色要真的變了，而且和編輯畫面預覽的接近。
import { expect, test, type Locator, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { backend } from './env.ts';
import { createUser, sql, type User } from './db.ts';
import { loginToApp, photoFile, pickPhotos } from './ui.ts';

const RED: [number, number, number] = [210, 40, 40];
const BLUE: [number, number, number] = [40, 40, 210];
const SPLIT = photoFile(320, 240, 'split.png', { left: RED, right: BLUE });
const PLAIN = photoFile(320, 240, 'plain.png');

type Stored = { id: string; storagePath: string; edit: string; width: number; height: number };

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

// 編輯畫面預覽的顏色：下面「自動」、上面濾鏡強度 100 用透明度疊上去，fx、fy 是整張照片的位置（0–1）
async function previewColor(stage: Locator, fx: number, fy: number): Promise<number[]> {
  return stage.evaluate(
    (el, [x, y]) => {
      const canvases = [...el.querySelectorAll('canvas')];
      const read = (c: HTMLCanvasElement) => Array.from((c.getContext('2d') as CanvasRenderingContext2D).getImageData(Math.floor(x! * (c.width - 1)), Math.floor(y! * (c.height - 1)), 1, 1).data.slice(0, 3));
      const [auto, styled] = canvases;
      if (!auto) return [-1, -1, -1];
      const a = read(auto);
      if (!styled) return a;
      const alpha = Number((styled.parentElement as HTMLElement).style.opacity || '1');
      const b = read(styled);
      return a.map((v, i) => Math.round(v * (1 - alpha) + (b[i] as number) * alpha));
    },
    [fx, fy] as [number, number],
  );
}

const diff = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - (b[i] as number))));

const ratioTab = (page: Page, id: 'tall' | 'square' | 'wide') => page.getByRole('tab', { name: t(`record.photos.ratio.${id}`) });
const editDialog = (page: Page) => page.getByRole('dialog', { name: t('record.photoEdit.title') });
const filterBtn = (page: Page, id: 'original' | 'auto' | 'bright' | 'fresh' | 'warm' | 'rich') =>
  editDialog(page).getByRole('radio', { name: t(`record.photoEdit.filter.${id}`), exact: true });
const slider = (page: Page) => editDialog(page).getByRole('slider', { name: t('record.photoEdit.strength') });
const stageOf = (page: Page) => editDialog(page).getByRole('img', { name: t('record.photoEdit.colorFrame') });
const doneBtn = (page: Page) => editDialog(page).getByRole('button', { name: t('record.photoEdit.done') });
const thumb = (page: Page, n: number) => editDialog(page).getByRole('button', { name: t('record.photoEdit.select', { index: n }), exact: true });
const undoBtn = (page: Page) => editDialog(page).getByRole('button', { name: t('record.photoEdit.undo') });

async function setStrength(page: Page, value: number) {
  await slider(page).evaluate((el, v) => {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function startRecord(page: Page, files: ReturnType<typeof photoFile>[]) {
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhotos(page, () => page.getByRole('button', { name: t('record.pick') }).click(), files);
}

async function openEditor(page: Page) {
  await page.getByRole('button', { name: t('record.photoEdit.page.color'), exact: true }).click();
  await expect(editDialog(page)).toBeVisible();
}

async function publish(page: Page, name = '番茄炒蛋') {
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill(name);
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });
}

// 方形框置中取：輸出的 (u, v) 對應整張 320x240 照片的位置
const photoX = (u: number) => (40 + 240 * u) / 320;

test('調色 → 存草稿 → 重開還在 → 發佈後的像素真的有變、和預覽接近', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);

  // 調色頁：六格濾鏡、預設「原圖」，拉桿位置留著但看不到
  const dialog = editDialog(page);
  await expect(dialog.getByRole('tab', { name: t('record.photoEdit.page.color') })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('radio')).toHaveCount(6);
  await expect(filterBtn(page, 'original')).toHaveAttribute('aria-checked', 'true');
  await expect(slider(page)).toBeHidden();
  // 六格預覽都畫好了
  await expect(dialog.getByRole('radiogroup').locator('canvas')).toHaveCount(6);

  // 選「濃郁」：拉桿出現，預設在正中間；拉到最強
  await filterBtn(page, 'rich').click();
  await expect(filterBtn(page, 'rich')).toHaveAttribute('aria-checked', 'true');
  await expect(slider(page)).toBeVisible();
  await expect(slider(page)).toHaveValue('50');
  await setStrength(page, 100);
  const stage = stageOf(page);
  await expect(stage.locator('canvas')).toHaveCount(2);
  const preview = await previewColor(stage, photoX(0.25), 0.5);
  // 預覽的顏色真的和原圖不一樣
  expect(diff(preview, RED)).toBeGreaterThan(6);
  await page.screenshot({ path: 'test-results/photo-color-editing.png' });
  // 畫面上不顯示數字，也沒有「強度」兩個字（只給報讀軟體）
  await expect(dialog.getByText(t('record.photoEdit.strength'), { exact: true })).toHaveCount(0);

  await doneBtn(page).click();
  await expect(dialog).toBeHidden();
  // 整理照片的大圖畫出調色後的樣子（canvas），不是編輯前的 img
  await expect(page.locator('canvas').first()).toBeVisible();

  // 草稿自動存：edit 進了資料庫
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 20_000 }).toContain('"filter": "rich"');
  const saved = JSON.parse(photos(user)[0]?.edit as string) as { filter: string; strength: number };
  expect(saved).toMatchObject({ filter: 'rich', strength: 100 });

  // 重新打開（等於換裝置）：濾鏡與強度還在
  await page.reload();
  await expect(ratioTab(page, 'square')).toHaveAttribute('aria-selected', 'true');
  await openEditor(page);
  await expect(filterBtn(page, 'rich')).toHaveAttribute('aria-checked', 'true');
  await expect(slider(page)).toHaveValue('100');
  await expect(stageOf(page).locator('canvas')).toHaveCount(2);
  const again = await previewColor(stageOf(page), photoX(0.25), 0.5);
  expect(diff(again, preview)).toBeLessThanOrEqual(2);
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.cancel') }).click();

  // 寫內容的小圖也是調色後的樣子
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await expect(page.getByRole('button', { name: t('record.write.editPhoto', { index: 1 }) }).locator('canvas')).toBeVisible();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await page.getByRole('button', { name: t('record.write.publish') }).click();
  await expect(page.getByText(t('record.celebrate.title'))).toBeVisible({ timeout: 30_000 });

  // 發佈後：換成新的照片、沒有 edit，顏色變了而且和預覽接近
  const [after] = photos(user);
  expect(after?.edit).toBe('');
  expect(after?.width).toBe(after?.height);
  const [left, right] = (await colorsAt(page, after?.storagePath as string, [[0.25, 0.5], [0.75, 0.5]])) as [number[], number[]];
  expect(diff(left, RED)).toBeGreaterThan(6);
  expect(diff(right, BLUE)).toBeGreaterThan(6);
  expect(diff(left, preview)).toBeLessThanOrEqual(12);
});

test('調色加裁切一起：露出的是左邊的紅，顏色是調過的，裁切不改變顏色', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);
  await filterBtn(page, 'rich').click();
  await setStrength(page, 100);
  await expect(stageOf(page).locator('canvas')).toHaveCount(2);
  const before = await previewColor(stageOf(page), 0.1, 0.5);

  // 切到裁切，放大到 2 倍再拖到左邊
  await editDialog(page).getByRole('tab', { name: t('record.photoEdit.page.crop') }).click();
  const stage = editDialog(page).getByRole('img', { name: t('record.photoEdit.frame') });
  await expect(stage.locator('canvas')).toHaveCount(2); // 裁切頁也看得到調色後的樣子
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await stage.dispatchEvent('wheel', { deltaY: -1500, clientX: cx, clientY: cy });
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + box.width, cy, { steps: 8 });
  await page.mouse.up();
  // 分析用整張照片：裁切之後同一個位置的顏色不變
  const after = await previewColor(stage, 0.1, 0.5);
  expect(diff(after, before)).toBeLessThanOrEqual(1);
  await doneBtn(page).click();
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 20_000 }).toContain('"zoom": 2');
  expect(photos(user)[0]?.edit).toContain('"filter": "rich"');

  await publish(page);
  const [out] = photos(user);
  const colors = await colorsAt(page, out?.storagePath as string, [[0.2, 0.2], [0.5, 0.5], [0.8, 0.8]]);
  for (const c of colors) expect(diff(c, before)).toBeLessThanOrEqual(12); // 全是左邊那塊紅，而且是調過的紅
  expect(diff(colors[1] as number[], RED)).toBeGreaterThan(6);
});

test('全部套用與復原：只復原這一次', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT, PLAIN]);
  await openEditor(page);
  const dialog = editDialog(page);
  await filterBtn(page, 'warm').click();
  // 連點兩下：第二下不會馬上復原
  await dialog.getByRole('button', { name: t('record.photoEdit.applyAll') }).dblclick();
  await expect(undoBtn(page)).toBeVisible();

  await thumb(page, 2).click();
  await expect(filterBtn(page, 'warm')).toHaveAttribute('aria-checked', 'true');
  await expect(slider(page)).toHaveValue('50');
  // 換張照片，「復原」還在；做了別的調整才變回「全部套用」
  await expect(undoBtn(page)).toBeVisible();
  await filterBtn(page, 'original').click();
  await expect(undoBtn(page)).toBeHidden();
  await thumb(page, 1).click();
  await expect(filterBtn(page, 'warm')).toHaveAttribute('aria-checked', 'true');

  // 第一張改成「濃郁」再全部套用，復原：兩張都回到套用前（第一張是濃郁，第二張是原圖）
  await filterBtn(page, 'rich').click();
  await dialog.getByRole('button', { name: t('record.photoEdit.applyAll') }).click();
  await thumb(page, 2).click();
  await expect(filterBtn(page, 'rich')).toHaveAttribute('aria-checked', 'true');
  await undoBtn(page).click();
  await expect(undoBtn(page)).toBeHidden();
  await expect(filterBtn(page, 'original')).toHaveAttribute('aria-checked', 'true');
  await thumb(page, 1).click();
  await expect(filterBtn(page, 'rich')).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: 'test-results/photo-color-apply-all.png' });
});

test('複製貼上：貼上要先複製；濾鏡與強度貼到另一張，強度每張各一個', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT, PLAIN]);
  await openEditor(page);
  const dialog = editDialog(page);
  await expect(dialog.getByRole('button', { name: t('record.photoEdit.paste') })).toBeDisabled();
  await filterBtn(page, 'fresh').click();
  await setStrength(page, 80);
  await dialog.getByRole('button', { name: t('record.photoEdit.copy') }).click();
  await expect(dialog.getByRole('button', { name: t('record.photoEdit.paste') })).toBeEnabled();
  await thumb(page, 2).click();
  await expect(filterBtn(page, 'original')).toHaveAttribute('aria-checked', 'true');
  await dialog.getByRole('button', { name: t('record.photoEdit.paste') }).click();
  await expect(filterBtn(page, 'fresh')).toHaveAttribute('aria-checked', 'true');
  await expect(slider(page)).toHaveValue('80');
  // 換濾鏡時強度不變；再點一次選中的沒有反應
  await filterBtn(page, 'warm').click();
  await expect(slider(page)).toHaveValue('80');
  // 選「原圖」再選回來，強度還在
  await filterBtn(page, 'original').click();
  await expect(slider(page)).toBeHidden();
  await filterBtn(page, 'rich').click();
  await expect(slider(page)).toHaveValue('80');
  await doneBtn(page).click();
  await expect.poll(() => photos(user).map((p) => p.edit !== '').join(), { timeout: 20_000 }).toBe('true,true');
  expect(photos(user)[0]?.edit).toContain('"filter": "fresh"');
  expect(photos(user)[1]?.edit).toContain('"filter": "rich"');
});

test('按住看原圖：停 200ms 才切換，放開回來；滑動不算按住', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);
  await filterBtn(page, 'rich').click();
  const stage = stageOf(page);
  await expect(stage.locator('canvas')).toHaveCount(2);
  const visibility = () => stage.locator('canvas').first().evaluate((el) => getComputedStyle(el.parentElement as HTMLElement).visibility);
  expect(await visibility()).toBe('visible');
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(visibility).toBe('hidden');
  await page.mouse.up();
  await expect.poll(visibility).toBe('visible');
  // 馬上放開（不到 200ms）：不切換
  await page.mouse.down();
  await page.mouse.up();
  expect(await visibility()).toBe('visible');
  // 先滑動再停住：不算按住
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 3 });
  await page.waitForTimeout(400);
  expect(await visibility()).toBe('visible');
  await page.mouse.up();
});

test('按住看到的是真正的原圖（一樣的裁切），不是「自動」', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);
  await filterBtn(page, 'rich').click();
  await setStrength(page, 100);
  const stage = stageOf(page);
  await expect(stage.locator('canvas')).toHaveCount(2);
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(350);
  // 調色那兩層藏起來，露出底下沒動過的照片
  await expect(stage.locator('img').first()).toBeVisible();
  const hidden = await stage.locator('canvas').evaluateAll((els) => els.every((el) => getComputedStyle(el.parentElement as HTMLElement).visibility === 'hidden'));
  expect(hidden).toBe(true);
  await page.mouse.up();
});

test('滑動換照片：左右滑超過一段距離才換；沒移動的按壓不換', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT, PLAIN]);
  await openEditor(page);
  const dialog = editDialog(page);
  const stage = stageOf(page);
  const position = (n: number) => dialog.getByRole('group', { name: t('record.photoEdit.position', { index: n, total: 2 }) });
  await expect(position(1)).toBeVisible();
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  // 往左滑：下一張
  await page.mouse.move(cx + 80, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 80, cy, { steps: 5 });
  await page.mouse.up();
  await expect(position(2)).toBeVisible();
  // 往右滑：回上一張
  await page.mouse.move(cx - 80, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy, { steps: 5 });
  await page.mouse.up();
  await expect(position(1)).toBeVisible();
  // 滑得太短不換
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 20, cy, { steps: 3 });
  await page.mouse.up();
  await expect(position(1)).toBeVisible();
  // 第一張再往右滑：沒有上一張，不動
  await page.mouse.move(cx - 80, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy, { steps: 5 });
  await page.mouse.up();
  await expect(position(1)).toBeVisible();
  // 裁切頁的手指用來移動照片：不換張
  await dialog.getByRole('tab', { name: t('record.photoEdit.page.crop') }).click();
  const crop = dialog.getByRole('img', { name: t('record.photoEdit.frame') });
  const b2 = (await crop.boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(b2.x + b2.width / 2 + 80, b2.y + b2.height / 2);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width / 2 - 80, b2.y + b2.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(position(1)).toBeVisible();
});

test('縮圖列：顯示調色後的樣子；按著左右滑，手指在哪張就看哪張；最多 10 張也整排放得下', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, Array.from({ length: 10 }, (_, i) => (i % 2 ? PLAIN : SPLIT)));
  await openEditor(page);
  const dialog = editDialog(page);
  const strip = dialog.getByRole('group', { name: /共 10 張/ });
  await expect(strip.locator('canvas')).toHaveCount(10, { timeout: 30_000 });

  // 整排都在畫面裡
  const first = (await thumb(page, 1).boundingBox()) as { x: number; y: number; width: number; height: number };
  const last = (await thumb(page, 10).boundingBox()) as typeof first;
  expect(first.x).toBeGreaterThanOrEqual(0);
  expect(last.x + last.width).toBeLessThanOrEqual(375);

  // 全部套用：沒打開的那幾張，縮圖也跟著變
  const pixels = (n: number) => thumb(page, n).locator('canvas').evaluate((c) => {
    const el = c as HTMLCanvasElement;
    return [...(el.getContext('2d') as CanvasRenderingContext2D).getImageData(10, 36, 1, 1).data].slice(0, 3);
  });
  const before = await pixels(3);
  await filterBtn(page, 'rich').click();
  await dialog.getByRole('button', { name: t('record.photoEdit.applyAll') }).click();
  await expect.poll(async () => diff(await pixels(3), before)).toBeGreaterThan(6);
  await page.screenshot({ path: 'test-results/photo-color-thumbs.png' });

  // 從第 1 張滑到第 7 張再回到第 4 張，放開後停在第 4 張
  const y = first.y + first.height / 2;
  const x = (n: number) => first.x + first.width * (n - 0.5);
  await page.mouse.move(x(1), y);
  await page.mouse.down();
  await page.mouse.move(x(7), y, { steps: 6 });
  await expect(thumb(page, 7)).toHaveAttribute('aria-current', 'true');
  await page.mouse.move(x(4), y, { steps: 4 });
  await page.mouse.up();
  await expect(thumb(page, 4)).toHaveAttribute('aria-current', 'true');
  // 裁切頁也一樣可以換
  await dialog.getByRole('tab', { name: t('record.photoEdit.page.crop') }).click();
  await thumb(page, 2).click();
  await expect(thumb(page, 2)).toHaveAttribute('aria-current', 'true');
  // 鍵盤也能換
  await thumb(page, 5).press('Enter');
  await expect(thumb(page, 5)).toHaveAttribute('aria-current', 'true');
  await page.screenshot({ path: 'test-results/photo-crop-thumbs.png' });
});

test('編輯已發佈的紀錄：調色後按儲存才套用，換成新的照片', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await publish(page);
  const [before] = photos(user);

  await page.goto(`/cook/${sql(`select id from public.cooks where user_id = '${user.id}';`)}`);
  await page.getByRole('button', { name: t('cook.more') }).click();
  await page.getByRole('button', { name: t('cook.edit'), exact: true }).click();
  await openEditor(page);
  await filterBtn(page, 'rich').click();
  await setStrength(page, 100);
  await expect(stageOf(page).locator('canvas')).toHaveCount(2);
  const preview = await previewColor(stageOf(page), 0.25, 0.5);
  await doneBtn(page).click();
  await expect(editDialog(page)).toBeHidden();
  expect(photos(user)[0]?.id).toBe(before?.id); // 按儲存之前沒動
  await page.getByRole('button', { name: t('cook.edit.save'), exact: true }).click();
  await expect.poll(() => photos(user)[0]?.id, { timeout: 30_000 }).not.toBe(before?.id);

  const [after] = photos(user);
  expect(after?.edit).toBe('');
  const [left] = (await colorsAt(page, after?.storagePath as string, [[0.25, 0.5]])) as [number[]];
  expect(diff(left, RED)).toBeGreaterThan(6);
  expect(diff(left, preview)).toBeLessThanOrEqual(12);
});

test('照片還在上傳時調色、離開再回來：濾鏡與強度還在，傳完後存進草稿', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await page.route('**/storage/v1/object/photos/**', (route) => route.abort('connectionfailed'));
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);
  await filterBtn(page, 'rich').click();
  await setStrength(page, 70);
  await doneBtn(page).click();
  await expect(editDialog(page)).toBeHidden();
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await expect(page.getByText(t('record.write.savedState'))).toBeVisible();
  expect(photos(user)).toHaveLength(0);

  await page.unroute('**/storage/v1/object/photos/**');
  await page.reload();
  await expect(page.getByLabel(t('record.write.dishName'))).toHaveValue('番茄炒蛋');
  await page.goBack();
  await expect(ratioTab(page, 'square')).toHaveAttribute('aria-selected', 'true');
  await openEditor(page);
  await expect(filterBtn(page, 'rich')).toHaveAttribute('aria-checked', 'true');
  await expect(slider(page)).toHaveValue('70');
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.cancel') }).click();
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 30_000 }).toContain('"filter": "rich"');
  expect(photos(user)[0]?.edit).toContain('"strength": 70');
});

test('選回原圖就是沒改過：存成空的，發佈不換照片 ID', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await expect(ratioTab(page, 'wide')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: t('record.photos.next') }).click();
  await page.getByLabel(t('record.write.dishName')).fill('番茄炒蛋');
  await expect(page.getByText(t('record.write.savedState'))).toBeVisible();
  await expect.poll(() => photos(user).length, { timeout: 20_000 }).toBe(1);
  const before = photos(user)[0];
  await page.goBack();
  await expect(ratioTab(page, 'wide')).toBeVisible();

  await openEditor(page);
  await filterBtn(page, 'rich').click();
  await filterBtn(page, 'original').click();
  // 沒改過：取消不問
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.cancel') }).click();
  await expect(editDialog(page)).toBeHidden();
  expect(photos(user)[0]?.edit).toBe('');

  await publish(page);
  expect(photos(user)[0]?.id).toBe(before?.id);
});

test('取消：調色改過先問，說明是「調色和裁切都不會存下來。」', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);
  await filterBtn(page, 'warm').click();
  await editDialog(page).getByRole('button', { name: t('record.photoEdit.cancel') }).click();
  const ask = page.getByRole('alertdialog', { name: t('record.photoEdit.discard.title') });
  await expect(ask).toBeVisible();
  await expect(ask.getByText('調色和裁切都不會存下來。')).toBeVisible();
  await ask.getByRole('button', { name: t('record.photoEdit.discard.confirm') }).click();
  await expect(editDialog(page)).toBeHidden();
  await page.waitForTimeout(1500);
  expect(photos(user)[0]?.edit ?? '').toBe('');
});

// 切換「調色」「裁切」：大圖、縮圖列的位置與大小都不變（兩種螢幕、一張與兩張）
for (const [width, height] of [[412, 839], [375, 667]] as const) {
  for (const files of [[SPLIT, PLAIN], [SPLIT]]) {
    test(`切換調色與裁切，畫面不跳（${width}×${height}、${files.length} 張）`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const user = createUser('小安');
      await loginToApp(page, user);
      await startRecord(page, files);
      await openEditor(page);
      const dialog = editDialog(page);
      const parts = async () => {
        const out: Record<string, unknown> = { stage: await dialog.locator('[role=img]').boundingBox() };
        if (files.length > 1) {
          out.thumbs = await dialog.getByRole('group', { name: t('record.photoEdit.position', { index: 1, total: files.length }) }).boundingBox();
        }
        out.tabs = await dialog.getByRole('tablist').boundingBox();
        return out;
      };
      const onColor = await parts();
      expect(onColor.stage).not.toBeNull();
      await dialog.getByRole('tab', { name: t('record.photoEdit.page.crop') }).click();
      // 沒裁切過：沒有「重置」
      await expect(dialog.getByRole('button', { name: t('record.photoEdit.reset') })).toBeHidden();
      expect(await parts()).toEqual(onColor);
      await dialog.getByRole('tab', { name: t('record.photoEdit.page.color') }).click();
      await expect(filterBtn(page, 'rich')).toBeVisible();
      expect(await parts()).toEqual(onColor);
      // 沒選中的那一頁不能操作（看不到、也點不到）
      await dialog.getByRole('tab', { name: t('record.photoEdit.page.crop') }).click();
      await expect(filterBtn(page, 'rich')).toBeHidden();
    });
  }
}

test('放大換成大圖、換濾鏡的過程中，畫面上的調色 canvas 每一格都在、沒有 0×0', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);
  await filterBtn(page, 'rich').click();
  const stage = editDialog(page).locator('[role=img]');
  await expect(stage.locator('canvas')).toHaveCount(2);

  // 每個畫面更新都檢查：兩層 canvas 都在、尺寸不是 0；同時數一共換了幾個新的 canvas
  await stage.evaluate((el) => {
    const w = window as unknown as { __look: { bad: number; frames: number; fresh: number; stop: boolean } };
    const seen = new WeakSet<Element>();
    w.__look = { bad: 0, frames: 0, fresh: 0, stop: false };
    const loop = () => {
      const cs = [...el.querySelectorAll('canvas')];
      w.__look.frames += 1;
      if (cs.length < 2 || cs.some((c) => c.width === 0 || c.height === 0)) w.__look.bad += 1;
      for (const c of cs) if (!seen.has(c)) { seen.add(c); w.__look.fresh += 1; }
      if (!w.__look.stop) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await filterBtn(page, 'warm').click();
  await filterBtn(page, 'bright').click();
  await editDialog(page).getByRole('tab', { name: t('record.photoEdit.page.crop') }).click();
  const box = (await stage.boundingBox()) as { x: number; y: number; width: number; height: number };
  await stage.dispatchEvent('wheel', { deltaY: -400, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
  await expect(stage.locator('img')).toHaveCount(2); // 換成大圖
  await page.waitForTimeout(800);
  const result = await page.evaluate(() => {
    const w = window as unknown as { __look: { bad: number; frames: number; fresh: number; stop: boolean } };
    w.__look.stop = true;
    return { ...w.__look };
  });
  expect(result.frames).toBeGreaterThan(20);
  expect(result.fresh).toBeGreaterThanOrEqual(6); // 起初 2 個＋兩次換濾鏡＋換成大圖，都換成新的
  expect(result.bad).toBe(0);
});

test('調色的運算檔載不到：選了濾鏡大圖照常顯示照片；草稿的小圖退回只有裁切的樣子', async ({ page }) => {
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await ratioTab(page, 'square').click();
  await openEditor(page);
  await filterBtn(page, 'rich').click();
  await doneBtn(page).click();
  await expect.poll(() => photos(user)[0]?.edit ?? '', { timeout: 20_000 }).toContain('"filter": "rich"');

  await page.route(/\/assets\/look[^/]*\.js/, (route) => route.abort());
  await page.reload();
  await expect(ratioTab(page, 'square')).toHaveAttribute('aria-selected', 'true');
  // 整理照片的大圖：沒有 canvas，照片看得到
  const pager = page.locator('main img, [class*=aspect-square] img').first();
  await expect(pager).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  // 編輯畫面：選著濾鏡，大圖照樣顯示照片（不是空的）
  await openEditor(page);
  await expect(filterBtn(page, 'rich')).toHaveAttribute('aria-checked', 'true');
  const img = editDialog(page).locator('[role=img] img').first();
  await expect(img).toBeVisible();
  expect(await img.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible');
});

// 用手指拖（送真的觸控事件，不是直接改值）：編輯畫面擋掉整頁捲動時，拉桿與左右捲的濾鏡列不能一起被擋掉
async function fingerDrag(page: Page, from: { x: number; y: number }, dx: number) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: from.y, id: 1 }] });
  await send('touchStart', from.x);
  for (let i = 1; i <= 8; i += 1) await send('touchMove', from.x + (dx * i) / 8);
  await send('touchEnd', from.x + dx);
  await cdp.detach();
}

test('手指拖得動濾鏡的拉桿；螢幕放不下時濾鏡列可以左右捲', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const user = createUser('小安');
  await loginToApp(page, user);
  await startRecord(page, [SPLIT]);
  await openEditor(page);
  await filterBtn(page, 'rich').click();
  await expect(slider(page)).toHaveValue('50');
  // 都畫好了再量位置，才拖得準
  await expect(stageOf(page).locator('canvas')).toHaveCount(2);
  await expect(editDialog(page).getByRole('radiogroup').locator('canvas')).toHaveCount(6);

  const bar = (await slider(page).boundingBox()) as { x: number; y: number; width: number; height: number };
  await fingerDrag(page, { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 }, bar.width * 0.3);
  await expect.poll(async () => Number(await slider(page).inputValue())).toBeGreaterThan(70);

  const strip = editDialog(page).getByRole('radiogroup');
  expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // 上面點「濃郁」時已經自動捲過去了，先捲回最左邊
  await strip.evaluate((el) => (el.scrollLeft = 0));
  const box = (await strip.boundingBox()) as { x: number; y: number; width: number; height: number };
  await fingerDrag(page, { x: box.x + box.width * 0.8, y: box.y + 20 }, -box.width * 0.6);
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  // 捲得到最後一格，整格都在螢幕裡
  await expect(filterBtn(page, 'rich')).toBeInViewport({ ratio: 1 });
});
