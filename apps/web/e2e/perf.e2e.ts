import { expect, test } from '@playwright/test';
import type { PerfSample, TrackBatch } from '@zhusha/core';
import { t } from '../src/i18n/index.ts';
import { befriend, createUser, publishCook } from './db.ts';
import { loginToApp, onPhone, tab } from './ui.ts';

// 走一圈 7 個主要畫面，看送出去的量測（14 第三節 3）。track 由測試接住，不需要開 Edge Functions
test('效能：走一圈，開 App 一筆、7 個畫面的換頁各有一筆', async ({ page }) => {
  const mei = createUser('阿美');
  const an = createUser('小安');
  befriend(mei, an);
  publishCook(mei, '番茄炒蛋');
  publishCook(an, '滷肉飯');

  const vitals = new Map<string, PerfSample>();
  const bodies: string[] = [];
  await page.route('**/functions/v1/track', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'POST') {
      const body = route.request().postData() ?? '{}';
      bodies.push(body);
      for (const v of (JSON.parse(body) as TrackBatch).vitals ?? []) vitals.set(v.id, v);
    }
    await route.fulfill({ status: 204, headers });
  });
  const samples = () => [...vitals.values()];

  // 內容出現後再等幾格畫面：真的畫出來了才換下一頁，不然那一次換頁會被下一次取代
  const painted = () =>
    page.evaluate(() => new Promise<void>((done) => {
      let left = 4;
      const next = () => (left-- > 0 ? requestAnimationFrame(next) : done());
      next();
    }));

  await loginToApp(page, an);
  // 登入之後才出現的動態不算「開 App」：重新打開一次。先畫出上次的動態就算可以用了（cached）
  await expect.poll(() => onPhone(page)).toContain('番茄炒蛋');
  await page.goto('about:blank');
  await page.goto('/');
  const card = page.getByRole('article').filter({ hasText: '番茄炒蛋' });
  await expect(card).toBeVisible();
  await painted();

  // 朋友的紀錄（等資料）→ 返回（動態已經在手機）
  await card.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/cook\//);
  await expect(page.getByRole('heading', { name: '番茄炒蛋' }).first()).toBeVisible();
  await painted();
  await page.goBack();
  await expect(card).toBeVisible();
  await painted();

  await tab(page, t('tab.mine')).click();
  await expect(page.getByRole('link', { name: '滷肉飯' })).toBeVisible();
  await painted();
  await tab(page, t('tab.wish')).click();
  await expect(page.getByText(t('wish.empty'))).toBeVisible();
  await painted();
  await tab(page, t('tab.me')).click();
  await expect(page.getByText(mei.name)).toBeVisible();
  await painted();
  await page.getByText(mei.name).click();
  await expect(page).toHaveURL(/\/people\//);
  await expect(page.getByText('番茄炒蛋')).toBeVisible();
  await painted();
  await page.goBack();
  await tab(page, t('tab.mine')).click();
  await page.getByRole('button', { name: t('add.record') }).click();
  await expect(page).toHaveURL(/\/record$/);

  // 每 10 秒送一批
  const navScreens = () => [...new Set(samples().filter((v) => v.metric === 'nav').map((v) => v.screen))].sort();
  await expect.poll(navScreens, { timeout: 30_000 }).toEqual(['cook', 'home', 'me', 'mine', 'person', 'record', 'wishes']);

  expect(samples().filter((v) => v.metric === 'app_ready')).toMatchObject([{ screen: 'home', source: 'cold', cached: true, waitMs: 0 }]);
  const nav = (screen: string) => samples().filter((v) => v.metric === 'nav' && v.screen === screen);
  expect(nav('home')).toMatchObject([{ source: 'nav', cached: true }]);
  for (const v of samples().filter((s) => s.metric === 'nav' || s.metric === 'app_ready')) {
    expect(v.value).toBeGreaterThan(0);
    expect((v.waitMs ?? 0) + (v.paintMs ?? 0)).toBeCloseTo(v.value, 0);
  }
  // 量測的程式晚下載，載入時的指標還是補得回來
  for (const metric of ['ttfb', 'fcp', 'lcp', 'screen_cls', 'screen_inp']) {
    expect(samples().map((v) => v.metric), metric).toContain(metric);
  }
  // 進背景：整頁的 INP、CLS 這時才定案，和還沒送的一起馬上送出（不等 10 秒）
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  await expect.poll(() => samples().map((v) => v.metric), { timeout: 3_000 }).toEqual(expect.arrayContaining(['inp', 'cls']));

  // 不帶網址、內容與使用者 ID
  const sent = bodies.map((b) => JSON.stringify((JSON.parse(b) as TrackBatch).vitals)).join('');
  for (const secret of [an.id, mei.id, '番茄', '滷肉', '/cook', '/people', 'http']) expect(sent).not.toContain(secret);
});
