import { expect, test } from '@playwright/test';
import { newId } from '@zhusha/core';
import { befriend, createUser, publishCook, sql } from './db.ts';
import { loginToApp } from './ui.ts';

const DISH = '麻油雞';

test('按下去會變樣子，放開恢復；手指移動就不亮', async ({ page }) => {
  await loginToApp(page, createUser('小安'));
  const link = page.getByRole('navigation').getByRole('link', { name: '想做', exact: true });
  const box = (await link.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(link).toHaveAttribute('data-pressed', '');
  await page.mouse.move(x, y - 40, { steps: 4 });
  await expect(link).not.toHaveAttribute('data-pressed');
  await page.mouse.up();

  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(link).toHaveAttribute('data-pressed', '');
  await page.mouse.up();
  await expect(page).toHaveURL(/\/wishes$/);
  await expect(link).not.toHaveAttribute('data-pressed');
});

test('動態紀錄卡的大區塊按著不會變樣子', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, DISH);
  await loginToApp(page, an);
  const link = page.locator(`article a[href="/cook/${cook}"]`);
  await link.hover();
  await page.mouse.down();
  await page.waitForTimeout(300); // 超過按下後變樣子的 80ms
  await expect(link).not.toHaveAttribute('data-pressed');
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`/cook/${cook}$`));
});

test('留言先顯示再存；沒送出時可以再試一次，不會變成兩則', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, DISH);
  await loginToApp(page, an);
  await page.goto(`/cook/${cook}`);

  // 伺服器先不回應：留言已經在列表上，輸入框清空
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/rest/v1/rpc/add_comment', async (route) => {
    await held;
    await route.abort();
  });
  const input = page.getByPlaceholder('留言⋯⋯');
  await input.fill('看起來好香');
  await page.getByRole('button', { name: '送出', exact: true }).click();
  await expect(input).toHaveValue('');
  const text = page.getByText('看起來好香', { exact: true });
  await expect(text).toBeVisible();
  await expect(page.getByText('沒送出', { exact: true })).toBeHidden();

  // 失敗：標出來、留著
  release();
  await expect(page.getByText('沒送出', { exact: true })).toBeVisible();
  await expect(text).toBeVisible();

  // 其實存好了、只是回應沒收到：再試一次用同一個 id，仍然只有一則
  await page.unroute('**/rest/v1/rpc/add_comment');
  await page.route('**/rest/v1/rpc/add_comment', async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await page.getByRole('button', { name: '再試一次' }).click();
  await expect(page.getByText('沒送出', { exact: true })).toBeHidden();
  await expect(text).toHaveCount(1);
  await page.reload();
  await expect(text).toHaveCount(1);
});

test('沒送出的留言可以刪掉', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, DISH);
  await loginToApp(page, an);
  await page.goto(`/cook/${cook}`);
  await page.route('**/rest/v1/rpc/add_comment', (route) => route.abort());
  await page.getByPlaceholder('留言⋯⋯').fill('打錯了');
  await page.getByRole('button', { name: '送出', exact: true }).click();
  await expect(page.getByText('沒送出', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(page.getByText('打錯了', { exact: true })).toBeHidden();
});

test('編輯自己的留言與回覆；別人的留言沒有編輯', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, DISH);
  await loginToApp(page, an);
  await page.goto(`/cook/${cook}`);

  const input = page.getByPlaceholder('留言⋯⋯');
  await input.fill('看起來好香');
  await page.getByRole('button', { name: '送出', exact: true }).click();
  await expect(page.getByText('看起來好香', { exact: true })).toBeVisible();

  // 編輯：預填原文，改完儲存，列表上換成新的、不會有舊的
  await page.getByRole('button', { name: '編輯', exact: true }).click();
  const box = page.getByRole('dialog').getByRole('textbox');
  await expect(box).toHaveValue('看起來好香');
  await box.fill('看起來好香，下次也想做');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  // 對話框收完才檢查：收到一半時，輸入框裡還有同一句話
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('看起來好香，下次也想做', { exact: true })).toBeVisible();
  await expect(page.getByText('看起來好香', { exact: true })).toBeHidden();
  await page.reload();
  await expect(page.getByText('看起來好香，下次也想做', { exact: true })).toBeVisible();

  // 回覆也能改
  await page.getByRole('button', { name: '回覆', exact: true }).click();
  await page.getByPlaceholder('留言⋯⋯').fill('我補一句');
  await page.getByRole('button', { name: '送出', exact: true }).click();
  await expect(page.getByText('我補一句', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '編輯', exact: true }).nth(1).click();
  await page.getByRole('dialog').getByRole('textbox').fill('我補兩句');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  // 對話框收完才檢查：收到一半時，輸入框裡還有同一句話
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('我補兩句', { exact: true })).toBeVisible();

  // 空白不能儲存
  await page.getByRole('button', { name: '編輯', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('textbox').fill('   ');
  await expect(page.getByRole('button', { name: '儲存', exact: true })).toBeDisabled();
});

test('回覆：輸入框在那一串的最後面，可以從最新一則回覆接著回', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, DISH);
  const top = newId();
  sql(`insert into public.comments (id, post_id, user_id, parent_comment_id, text, created_at) values
    ('${top}', '${cook}', '${an.id}', null, '看起來好香', now() - interval '3 minutes'),
    ('${newId()}', '${cook}', '${an.id}', '${top}', '第一則回覆', now() - interval '2 minutes'),
    ('${newId()}', '${cook}', '${mei.id}', '${top}', '第二則回覆', now() - interval '1 minute');`);
  await loginToApp(page, an);
  await page.goto(`/cook/${cook}`);

  const input = page.getByPlaceholder('留言⋯⋯');
  const reply = page.getByRole('button', { name: '回覆', exact: true });
  const y = async (text: string) => (await page.getByText(text, { exact: true }).boundingBox())!.y;
  await expect(page.getByText('第二則回覆', { exact: true })).toBeVisible();
  // 只有原本的留言和最新一則回覆有「回覆」
  await expect(reply).toHaveCount(2);

  // 按原本的留言：輸入框在最新一則回覆下面，已經聚焦
  await reply.first().click();
  await expect(page.getByText(`回覆 ${an.name}`, { exact: true })).toBeVisible();
  await expect(input).toHaveCount(1);
  await expect(input).toBeFocused();
  expect((await input.boundingBox())!.y).toBeGreaterThan(await y('第二則回覆'));

  // 改按最新一則回覆：打到一半的字留著、寫的是那個人，照樣聚焦
  await input.fill('那我也要');
  await reply.last().click();
  await expect(page.getByText(`回覆 ${mei.name}`, { exact: true })).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('那我也要');
  await page.getByRole('button', { name: '送出', exact: true }).click();

  // 接在同一串的最後，變成新的「最新一則回覆」
  await expect(page.getByText('那我也要', { exact: true })).toBeVisible();
  // 等到存好才量位置：送出中換成存好的那一瞬間，元素會換掉。自己的 3 則都有「編輯」就是存好了
  await expect(page.getByRole('button', { name: '編輯', exact: true })).toHaveCount(3);
  expect(await y('那我也要')).toBeGreaterThan(await y('第二則回覆'));
  await expect.poll(() => sql(`select parent_comment_id from public.comments where post_id = '${cook}' and text = '那我也要'`)).toBe(top);
  await expect(reply).toHaveCount(2);
});

test('自訂文字的連結：留言裡可以點，動態卡片的預覽只顯示文字', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, DISH);
  sql(`insert into public.comments (id, post_id, user_id, text) values ('${newId()}', '${cook}', '${mei.id}', '照[阿嬤的作法](https://example.com/a)做的')`);
  await loginToApp(page, an);
  await expect(page.getByText('照阿嬤的作法做的')).toBeVisible();
  await page.goto(`/cook/${cook}`);
  await expect(page.getByRole('link', { name: '阿嬤的作法', exact: true })).toHaveAttribute('href', 'https://example.com/a');
});

test('作者按了愛心的留言，時間右邊寫出作者；作者自己按也馬上出現', async ({ page, browser }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, DISH);
  const liked = newId();
  sql(`insert into public.comments (id, post_id, user_id, text, created_at) values
    ('${liked}', '${cook}', '${an.id}', '超好喝的', now() - interval '2 minutes'),
    ('${newId()}', '${cook}', '${an.id}', '下次也想做', now() - interval '1 minute'),
    ('${newId()}', '${cook}', '${mei.id}', '謝謝', now());
    insert into public.comment_reactions (user_id, comment_id) values ('${mei.id}', '${liked}');`);
  await loginToApp(page, an);
  await page.goto(`/cook/${cook}`);
  const mark = page.getByRole('img', { name: `${mei.name} 按了愛心` });
  await expect(mark).toContainText(`by ${mei.name}`);
  await expect(mark).toHaveCount(1);

  // 作者自己按：別人的留言馬上出現、取消就消失；自己的留言不寫
  const authorContext = await browser.newContext();
  const author = await authorContext.newPage();
  await loginToApp(author, mei);
  await author.goto(`/cook/${cook}`);
  const marks = author.getByRole('img', { name: `${mei.name} 按了愛心` });
  await expect(marks).toHaveCount(1);
  const hearts = author.getByRole('button', { name: '按愛心', exact: true });
  await hearts.first().click(); // 「下次也想做」
  await expect(marks).toHaveCount(2);
  await hearts.first().click(); // 只剩作者自己的「謝謝」
  await expect(author.getByRole('button', { name: '取消愛心', exact: true })).toHaveCount(3);
  await expect(marks).toHaveCount(2);
  await author.getByRole('button', { name: '取消愛心', exact: true }).nth(1).click();
  await expect(marks).toHaveCount(1);
  // 回覆認的是第一層留言的人（小安），不是紀錄的作者
  sql(`insert into public.comments (id, post_id, user_id, parent_comment_id, text) values ('${newId()}', '${cook}', '${mei.id}', '${liked}', '回你');`);
  await page.reload();
  await page.getByText('回你', { exact: true }).waitFor();
  const byAn = page.getByRole('img', { name: `${an.name} 按了愛心` });
  await expect(byAn).toHaveCount(0);
  await page.getByRole('button', { name: '按愛心', exact: true }).nth(1).click(); // 回覆排在第一層下面
  await expect(byAn).toHaveCount(1);
  await authorContext.close();
});
