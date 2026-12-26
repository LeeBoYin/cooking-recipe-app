// 發紀錄兩步的順序（17 第五節〈發紀錄的兩步〉）：寫新紀錄先選照片；打開寫了菜名的草稿先看到寫內容，返回的方向跟著反過來
import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser, sql, type User } from './db.ts';
import { loginToApp, pickPhoto, tab } from './ui.ts';

const back = (page: Page) => page.getByRole('button', { name: t('common.back'), exact: true });
const dishName = (page: Page) => page.getByLabel(t('record.write.dishName'));
const firstPhoto = (page: Page) => page.getByRole('button', { name: t('record.write.editPhoto', { index: 1 }) });
const next = (page: Page) => page.getByRole('button', { name: t('record.photos.next'), exact: true });
const done = (page: Page) => page.getByRole('button', { name: t('record.photos.done'), exact: true });
const more = (page: Page) => page.getByRole('button', { name: t('record.write.more'), exact: true });
const drafts = (user: User) => Number(sql(`select count(*) from public.cooks where user_id = '${user.id}' and status = 'draft';`));

const onPhotos = (page: Page) => expect(page).toHaveURL(/\/record\/[^/]+$/);
const onWrite = async (page: Page) => {
  await expect(page).toHaveURL(/\/record\/[^/]+\/write$/);
  await expect(dishName(page)).toBeVisible();
};
// 等換頁的轉場播完再點：還在播時點不到，Playwright 會先捲動再試，把縮圖捲到頂端列底下，點到的就是頂端列
const editFirstPhoto = async (page: Page) => {
  await expect(firstPhoto(page)).toBeVisible();
  await expect(page.locator('html[data-vt]')).toHaveCount(0);
  await firstPhoto(page).click();
};
const onFeed = async (page: Page) => {
  await expect(page).toHaveURL(/\/$/);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
};

// 從動態寫一筆新的，停在寫內容，照片已經存進草稿
async function writeNew(page: Page, user: User, title: string) {
  await loginToApp(page, user);
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.record') }).click();
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await next(page).click();
  await onWrite(page);
  if (title) await dishName(page).fill(title);
  else await page.getByLabel(t('record.write.body')).fill('先記一下');
  await expect
    .poll(() => sql(`select count(*) from public.cooks c join public.photos p on p.owner_type = 'cook' and p.owner_id = c.id where c.user_id = '${user.id}' and c.title = '${title}';`), { timeout: 20_000 })
    .toBe('1');
}

async function saveAndLeave(page: Page) {
  await more(page).click();
  await page.getByRole('dialog').getByRole('button', { name: t('record.write.saveDraft') }).click();
  await onFeed(page);
}

async function openDraft(page: Page) {
  await page.getByRole('button', { name: t('tab.add') }).click();
  await page.getByRole('dialog').getByRole('button', { name: t('add.continueDraft') }).click();
}

test('打開寫了菜名的草稿：寫內容返回就離開；點照片再返回，回到寫內容', async ({ page }) => {
  const user = createUser('小安');
  await writeNew(page, user, '番茄炒蛋');
  await saveAndLeave(page);

  // 「‹」：剛改的字存好才離開
  await openDraft(page);
  await onWrite(page);
  await dishName(page).fill('番茄炒蛋加蔥');
  await back(page).click();
  await onFeed(page);
  await expect(page.getByText(t('record.draft.saved'))).toBeVisible();
  expect(sql(`select title from public.cooks where user_id = '${user.id}';`)).toBe('番茄炒蛋加蔥');

  // 手機的返回
  await openDraft(page);
  await onWrite(page);
  await page.goBack();
  await onFeed(page);

  // 照片頁的「‹」、手機的返回、「完成」都回到寫內容，不多疊一頁
  await openDraft(page);
  for (const leave of [() => back(page).click(), () => page.goBack(), () => done(page).click()]) {
    await onWrite(page);
    await editFirstPhoto(page);
    await onPhotos(page);
    await expect(done(page)).toBeVisible();
    await expect(next(page)).toHaveCount(0);
    await leave();
  }
  await onWrite(page);
  await page.goBack();
  await onFeed(page);
});

test('重新整理後，草稿的返回方向不變', async ({ page }) => {
  const user = createUser('小安');
  await writeNew(page, user, '番茄炒蛋');
  await saveAndLeave(page);
  await openDraft(page);
  await onWrite(page);
  await editFirstPhoto(page);
  await expect(done(page)).toBeVisible();
  await page.reload();
  await expect(done(page)).toBeVisible();
  await back(page).click();
  await onWrite(page);
  await page.reload();
  await onWrite(page);
  await back(page).click();
  await onFeed(page);
});

test('寫新紀錄：照舊先選照片，重新整理後也一樣', async ({ page }) => {
  const user = createUser('小安');
  await writeNew(page, user, '番茄炒蛋');
  await page.reload();
  await onWrite(page);
  await back(page).click();
  await onPhotos(page);
  await expect(next(page)).toBeVisible();
  await page.reload();
  await expect(next(page)).toBeVisible();
  await next(page).click();
  await onWrite(page);
  await editFirstPhoto(page);
  await expect(next(page)).toBeVisible();
  await back(page).click();
  await onFeed(page);
});

test('還沒寫菜名的草稿：先整理照片，順序和寫新紀錄一樣', async ({ page }) => {
  const user = createUser('小安');
  await writeNew(page, user, '');
  await saveAndLeave(page);
  await openDraft(page);
  await expect(next(page)).toBeVisible();
  await next(page).click();
  await onWrite(page);
  await dishName(page).fill('番茄炒蛋');
  await back(page).click();
  await expect(next(page)).toBeVisible();
  await back(page).click();
  await onFeed(page);
});

test('從草稿的照片頁存檔、刪除，都回到進來之前的那一頁；照片刪光時返回直接離開', async ({ page }) => {
  const user = createUser('小安');
  await writeNew(page, user, '番茄炒蛋');
  await saveAndLeave(page);

  await openDraft(page);
  await editFirstPhoto(page);
  await expect(done(page)).toBeVisible();
  await saveAndLeave(page);

  // 照片刪光：沒有內容頁可以回
  await openDraft(page);
  await editFirstPhoto(page);
  await page.getByRole('button', { name: t('record.photos.remove', { index: 1 }) }).click();
  await expect(page.getByRole('button', { name: t('record.pick') })).toBeVisible();
  await back(page).click();
  await onFeed(page);
  expect(drafts(user)).toBe(1);

  // 沒有照片的草稿先選照片；加了照片、寫內容，離開後從寫內容刪除
  await openDraft(page);
  await pickPhoto(page, () => page.getByRole('button', { name: t('record.pick') }).click());
  await next(page).click();
  await onWrite(page);
  await expect
    .poll(() => sql(`select count(*) from public.photos p join public.cooks c on p.owner_type = 'cook' and p.owner_id = c.id where c.user_id = '${user.id}';`), { timeout: 20_000 })
    .toBe('1');
  await saveAndLeave(page);

  await openDraft(page);
  await editFirstPhoto(page);
  await expect(done(page)).toBeVisible();
  await more(page).click();
  await page.getByRole('dialog').getByRole('button', { name: t('record.first.discard') }).click();
  await page.getByRole('button', { name: t('record.first.discardConfirm'), exact: true }).click();
  await onFeed(page);
  expect(drafts(user)).toBe(0);
});
