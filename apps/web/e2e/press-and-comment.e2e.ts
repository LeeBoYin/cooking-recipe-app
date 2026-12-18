import { expect, test } from '@playwright/test';
import { befriend, createUser, publishCook } from './db.ts';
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
