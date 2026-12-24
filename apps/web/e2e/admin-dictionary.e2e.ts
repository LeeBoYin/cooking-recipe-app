// 後台的字典審查（02 N）：三塊都看得到、每月檢討的建議、一個人寫過的只列通用菜名、修正一道菜、維持現在的、操作紀錄。
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import '../src/i18n/admin.ts';
import { openAdmin } from './admin.ts';
import { createUser, publishCook, sql } from './db.ts';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

test('看三塊、修正一道菜、維持現在的', async ({ page }) => {
  // 菜名加尾碼，重跑才不會和上次的混在一起
  const tag = randomBytes(3).toString('hex');
  const names = { disputed: `${tag}神奇蛋糕`, kept: `${tag}懷舊蛋糕`, ai: `${tag}黑黑一鍋`, unmatched: `${tag}怪怪湯`, alone: `${tag}獨門蛋糕`, secret: `${tag}老王的鍋`, generic: `${tag}燉鍋` };
  const people = [createUser('阿美'), createUser('阿傑')];
  for (const p of people) for (const n of [names.disputed, names.kept, names.ai, names.unmatched]) publishCook(p, n);
  publishCook(people[0]!, names.alone);
  publishCook(people[0]!, names.secret);
  // 背景整理（AI）做完的樣子
  sql(`insert into private.version_dish_objections (version_id, dish_id, name)
    select v.id, v.dish_id, '提拉米蘇' from public.versions v join public.cooks c on c.version_id = v.id
    where c.title in ('${names.disputed}', '${names.kept}', '${names.alone}') and v.dish_matched_by = 'suffix';
  update public.versions v set dish_id = 'cake', dish_matched_by = 'ai' from public.cooks c
    where c.version_id = v.id and c.title = '${names.ai}';
  insert into private.version_suggested_names (version_id, name)
    select c.version_id, '${names.generic}' from public.cooks c where c.title = '${names.secret}';
  select private.refresh_unmatched_dish_names();
  insert into private.dish_name_suggestions (name_key, kind, dish_id, reason, model)
    select name_key, 'alias', 'cake', '測試的理由', 'test' from public.unmatched_dish_names where name = '${names.unmatched}';`);
  const dishOf = (title: string) => sql(`select string_agg(distinct v.dish_id || ':' || v.dish_matched_by, ',')
    from public.versions v join public.cooks c on c.version_id = v.id where c.title = '${title}'`);

  await openAdmin(page, '/admin/dictionary');
  const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  await expect(row(names.unmatched).getByText(`${t('admin.dict.suggest.alias', { name: '蛋糕' })}｜測試的理由`)).toBeVisible();
  await expect(row(names.ai)).toBeVisible();
  await expect(row(names.disputed).getByText(t('admin.dict.disputed.ai', { names: '提拉米蘇' }))).toBeVisible();
  await expect(row(names.alone)).toHaveCount(0);
  await expect(row(names.generic)).toBeVisible();
  await expect(row(names.secret)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('admin-dictionary.png'), fullPage: true });

  // 修正：AI 說的先帶進搜尋，選了再確定
  await row(names.disputed).getByRole('button', { name: t('admin.dict.correct.open') }).click();
  await expect(page.getByLabel(t('admin.dict.correct.search'))).toHaveValue('提拉米蘇');
  await row(names.disputed).getByRole('button', { name: '提拉米蘇', exact: true }).click();
  await page.screenshot({ path: test.info().outputPath('admin-dictionary-correct.png'), fullPage: true });
  await row(names.disputed).getByRole('button', { name: t('admin.dict.correct.submit', { name: '提拉米蘇' }) }).click();
  await expect(page.getByText(t('admin.dict.corrected', { name: names.disputed, dish: '提拉米蘇' }))).toBeVisible();
  await expect(row(names.disputed)).toHaveCount(0);
  expect(dishOf(names.disputed)).toBe('tiramisu:admin');

  await row(names.kept).getByRole('button', { name: t('admin.dict.disputed.keep') }).click();
  await expect(row(names.kept)).toHaveCount(0);
  expect(dishOf(names.kept)).toBe('cake:admin');

  await page.getByRole('link', { name: t('admin.nav.system') }).click();
  await page.getByRole('link', { name: t('admin.nav.logs') }).click();
  await expect(page.getByText(t('admin.action.dish.correct')).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('admin-dictionary-logs.png'), fullPage: true });
});
