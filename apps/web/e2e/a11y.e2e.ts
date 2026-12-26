// 無障礙的基本檢查（17 第九節）：axe 掃主要畫面（淺色、深色），嚴重與重大的問題算失敗；
// 再加一條只用鍵盤登入、看得到焦點框。
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, PASSWORD, publishCook, setBio } from './db.ts';
import { loginToApp, meTab, tab } from './ui.ts';

async function expectNoSeriousViolations(page: Page, screen: string) {
  // 轉場與淡入做完再掃，半透明的文字會被判成對比不足
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const serious = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ screen, rule: v.id, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) }));
  expect.soft(serious, `${screen} 的無障礙問題`).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme === 'light' ? '淺色' : '深色', () => {
    // 「減少動態效果」也一起開著：畫面要能照常用
    test.use({ colorScheme, contextOptions: { reducedMotion: 'reduce' } });

    test('沒登入的畫面', async ({ page }) => {
      for (const [path, screen] of [['/', '介紹頁'], ['/login', '登入'], ['/privacy', '隱私權政策']] as const) {
        await page.goto(path);
        await expect(page.getByRole('heading').first()).toBeAttached();
        await expectNoSeriousViolations(page, screen);
      }
    });

    test('登入後的主要畫面', async ({ page }) => {
      const mei = createUser('阿美');
      const an = createUser('小安');
      befriend(mei, an);
      setBio(mei, '週末才下廚的人');
      const cook = publishCook(mei, '紅燒肉', { body: '- 汆燙\n- 小火燉' });
      publishCook(an, '蛋炒飯');

      await loginToApp(page, an);
      await expect(page.getByText('紅燒肉').first()).toBeVisible();
      await expectNoSeriousViolations(page, '動態');
      for (const [link, screen] of [[tab(page, t('tab.mine')), '我的菜'], [tab(page, t('tab.wish')), '想做'], [meTab(page), '我']] as const) {
        await link.click();
        await page.waitForLoadState('networkidle');
        await expectNoSeriousViolations(page, screen);
      }
      for (const [path, screen] of [[`/cook/${cook}`, '朋友的紀錄'], ['/settings', '設定'], ['/notifications', '通知'], ['/add-friend', '加好友'], ['/record', '選照片'], ['/feedback', '回報問題']] as const) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await expectNoSeriousViolations(page, screen);
      }
      await page.goto('/');
      await page.getByRole('button', { name: t('tab.add') }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoSeriousViolations(page, '新增面板');
    });
  });
}

test('只用鍵盤可以登入，焦點看得到', async ({ page }) => {
  const user = createUser('小安');
  await page.goto('/login');
  const email = page.getByLabel(t('signIn.email'));
  for (let i = 0; i < 6 && !(await email.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(email).toBeFocused();
  expect(await email.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');
  await page.keyboard.type(user.email);
  await page.keyboard.press('Tab');
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(tab(page, t('tab.feed'))).toBeVisible();
});
