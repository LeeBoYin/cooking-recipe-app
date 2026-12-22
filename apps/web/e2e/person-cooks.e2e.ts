import { expect, test } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp } from './ui.ts';

test('朋友的頁面「做過的」：預設每一次，切到每道菜後從內頁返回、換段再回來都停在那邊；私人的不會出現', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  const cook = publishCook(mei, '蒜頭雞湯');
  publishCook(mei, '私房滷肉', { visibility: 'private' });

  await loginToApp(page, an);
  await page.goto(`/people/${mei.id}`);
  const byCook = page.getByRole('tab', { name: t('mine.view.cooks') });
  const byDish = page.getByRole('tab', { name: t('mine.view.dishes') });

  // 每一次：照片牆的一格，點了進那筆紀錄
  await expect(byCook).toHaveAttribute('aria-selected', 'true');
  const tile = page.getByRole('link', { name: '蒜頭雞湯', exact: true });
  await expect(tile).toBeVisible();
  await expect(page.getByRole('link', { name: /私房滷肉/ })).toHaveCount(0);
  await tile.click();
  await expect(page).toHaveURL(new RegExp(`/cook/${cook}$`));
  await page.goBack();
  await expect(byCook).toHaveAttribute('aria-selected', 'true');

  // 每道菜：點了進成長紀錄，返回還在每道菜
  await byDish.click();
  // 菜名可能換成字典的名稱，所以認網址不認名字；只有一道，私人的那筆沒有混進來
  const dish = page.locator('a[href^="/history/"]');
  await expect(dish).toHaveCount(1);
  await dish.click();
  await expect(page).toHaveURL(/\/history\//);
  await page.goBack();
  await expect(byDish).toHaveAttribute('aria-selected', 'true');

  // 換到想做再回來也還在每道菜；切換只在「做過的」出現
  await page.getByRole('tab', { name: t('person.tab.wishes') }).click();
  await expect(byDish).toHaveCount(0);
  await page.getByRole('tab', { name: t('person.tab.cooks') }).click();
  await expect(byDish).toHaveAttribute('aria-selected', 'true');
});

test('朋友的頁面「做過的」：沒有看得到的紀錄時只有一句說明，沒有切換', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  publishCook(mei, '私房滷肉', { visibility: 'private' });

  await loginToApp(page, an);
  await page.goto(`/people/${mei.id}`);
  await expect(page.getByText(t('person.empty.cooks', { name: mei.name }))).toBeVisible();
  await expect(page.getByRole('tab', { name: t('mine.view.dishes') })).toHaveCount(0);
});
