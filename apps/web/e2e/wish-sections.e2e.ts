import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { addWish, createUser } from './db.ts';
import { loginToApp, tab } from './ui.ts';

test('想做分成「還沒做」與「做過了」，做過了只露最近 3 筆，看全部進完整清單', async ({ page }) => {
  const user = createUser('小安');
  // 做過了的故意先收進來：順序看做過的時間，不是收進來的時間
  for (const [name, ago] of [['做過D', 4], ['做過B', 2], ['做過A', 1], ['做過C', 3]] as const) addWish(user, name, { doneDaysAgo: ago });
  addWish(user, '還沒做甲');
  addWish(user, '還沒做乙');
  await loginToApp(page, user);

  await tab(page, t('tab.wish')).click();
  // 不再有篩選
  await expect(page.getByRole('button', { name: '篩選想做' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: t('wish.section.todo') })).toBeVisible();
  await expect(page.getByRole('heading', { name: t('wish.section.done') })).toBeVisible();
  await expect(page.getByText('還沒做甲').first()).toBeVisible();
  await expect(page.getByText('還沒做乙').first()).toBeVisible();

  // 做過了只露最近 3 筆，最近做的在前
  const ys = [];
  for (const name of ['做過A', '做過B', '做過C']) {
    const box = await page.getByText(name, { exact: true }).first().boundingBox();
    expect(box, name).not.toBeNull();
    ys.push(box?.y ?? 0);
  }
  expect(ys[0]).toBeLessThan(ys[1] ?? 0);
  expect(ys[1]).toBeLessThan(ys[2] ?? 0);
  await expect(page.getByText('做過D', { exact: true })).toHaveCount(0);

  // 看全部：完整的做過了，沒有還沒做的
  await page.getByRole('link', { name: t('wish.section.seeAllDone') }).click();
  await expect(page.getByText('做過D', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('做過A', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('還沒做甲')).toHaveCount(0);
});

test('做過了不到 4 筆時沒有「看全部」，沒有做過的就沒有小標題', async ({ page }) => {
  const user = createUser('小安');
  addWish(user, '還沒做甲');
  await loginToApp(page, user);
  await tab(page, t('tab.wish')).click();
  await expect(page.getByText('還沒做甲').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: t('wish.section.todo') })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: t('wish.section.done') })).toHaveCount(0);

  addWish(user, '做過甲', { doneDaysAgo: 1 });
  await page.reload();
  await expect(page.getByRole('heading', { name: t('wish.section.done') })).toBeVisible();
  await expect(page.getByRole('link', { name: t('wish.section.seeAllDone') })).toHaveCount(0);
});
