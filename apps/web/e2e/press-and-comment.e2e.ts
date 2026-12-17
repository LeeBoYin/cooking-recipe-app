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
  await page.getByRole('button', { name: '刪除留言' }).click();
  await expect(page.getByText('打錯了', { exact: true })).toBeHidden();
});
