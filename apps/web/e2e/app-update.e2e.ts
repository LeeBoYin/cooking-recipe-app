import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import { createUser } from './db.ts';
import { loginToApp, tab } from './ui.ts';

// 換新版（04 ADR-09）：用真的 Service Worker。自己開一個伺服器送建置好的檔案，
// 「部署新版」就是讓 sw.js 的內容不一樣，瀏覽器就會當成新版下載、等著換。
test.use({ serviceWorkers: 'allow' });

const DIST = path.resolve(import.meta.dirname, '../dist-e2e');
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};
const MINUTE = 60_000;

let server: Server;
let release = 1;

test.beforeEach(async () => {
  release = 1;
  server = createServer((req, res) => {
    void (async () => {
      const { pathname } = new URL(req.url ?? '/', 'http://x');
      const file = path.extname(pathname) ? pathname : '/index.html';
      try {
        const body = await readFile(path.join(DIST, file));
        res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        res.end(file === '/sw.js' ? `${body.toString()}\n// ${release}` : body);
      } catch {
        res.writeHead(404).end();
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

test.afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

test.beforeEach(async ({ page }) => {
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // login() 用相對網址，這裡改到自己的伺服器
  const goto = page.goto.bind(page);
  page.goto = (url, options) => goto(new URL(url, origin).href, options);
});

/** 登入，等第一版 Service Worker 接手，再部署新版並等它下載好 */
async function openThenDeploy(page: Page) {
  await loginToApp(page, createUser('小安'));
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.reload();
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  release += 1;
  await page.evaluate(async () => void (await (await navigator.serviceWorker.getRegistration())?.update()));
  await expect.poll(() => waiting(page)).toBe(true);
  // App 知道有新版了
  await expect.poll(() => page.evaluate(() => localStorage.getItem('update_ready_since'))).not.toBeNull();
}

const waiting = (page: Page) => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));

/** 離開一段時間再回來：時鐘往前撥，重新載入後就恢復 */
const leaveFor = (page: Page, ms: number, push?: string) =>
  page.evaluate(
    ([ms, push]) => {
      const show = (state: string) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      show('hidden');
      const real = Date.now.bind(Date);
      Date.now = () => real() + ms;
      show('visible');
      if (push) navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'push-open', url: push, id: null } }));
    },
    [ms, push] as const,
  );

/** 進設定頁，等換頁的動畫播完再按：畫面還在滑，按下和放開會落在不同的地方 */
async function openSettings(page: Page) {
  await page.getByRole('link', { name: t('settings.title') }).or(page.getByRole('button', { name: t('settings.title') })).click();
  await expect(page.getByRole('heading', { name: t('settings.title') })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
}

const markPage = (page: Page) => page.evaluate(() => void ((window as { stay?: boolean }).stay = true));
const stillSamePage = (page: Page) => page.evaluate(() => (window as { stay?: boolean }).stay === true);
const prompt = (page: Page) => page.getByText(t('pwa.updateReady'));

/** 等超過「回來後先等一下」與接手的時間，確定沒有重新載入 */
async function expectNotUpdated(page: Page) {
  await page.waitForTimeout(2000);
  expect(await stillSamePage(page)).toBe(true);
  expect(await waiting(page)).toBe(true);
}

test('有新版時不打擾；離開一下回來不換，離開 5 分鐘以上回來自動換、停在同一頁', async ({ page }) => {
  await openThenDeploy(page);
  await tab(page, t('tab.wish')).click();
  await markPage(page);
  await expect(prompt(page)).toBeHidden();

  await leaveFor(page, MINUTE);
  await expectNotUpdated(page);
  await expect(prompt(page)).toBeHidden();

  await leaveFor(page, 6 * MINUTE);
  await expect.poll(() => stillSamePage(page).catch(() => true)).toBe(false);
  await expect(page).toHaveURL(/\/wishes$/);
  await expect(tab(page, t('tab.wish'))).toBeVisible();
  expect(await waiting(page)).toBe(false);
  await expect(prompt(page)).toBeHidden();
});

test('正在寫紀錄、剛點推播打開：回來都不換', async ({ page }) => {
  await openThenDeploy(page);
  await markPage(page);
  await leaveFor(page, 6 * MINUTE, '/settings');
  await expect(page).toHaveURL(/\/settings$/);
  await expectNotUpdated(page);

  await page.evaluate(() => {
    history.pushState(null, '', `/record/${crypto.randomUUID()}`);
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page).toHaveURL(/\/record\/.+/);
  await leaveFor(page, 60 * MINUTE);
  await expectNotUpdated(page);
});

test('等了 24 小時還沒換到才顯示提示，按了就換', async ({ page }) => {
  await openThenDeploy(page);
  await page.evaluate((ms) => localStorage.setItem('update_ready_since', String(Date.now() - ms)), 25 * 60 * MINUTE);
  // 重新整理不會換成新版，等了多久要接著算
  await page.reload();
  await expect(prompt(page)).toBeVisible();
  await markPage(page);
  await page.getByRole('button', { name: t('pwa.reload') }).click();
  await expect.poll(() => stillSamePage(page).catch(() => true)).toBe(false);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  expect(await waiting(page)).toBe(false);
  await expect(prompt(page)).toBeHidden();
});

test('設定頁可以自己更新，換好後那一列不見', async ({ page }) => {
  await openThenDeploy(page);
  await openSettings(page);
  await markPage(page);
  await page.getByRole('button', { name: t('pwa.settings.ready') }).click();
  await expect.poll(() => stillSamePage(page).catch(() => true)).toBe(false);
  await expect(page.getByRole('heading', { name: t('settings.title') })).toBeVisible();
  await expect(page.getByText(t('pwa.settings.ready'))).toBeHidden();
  expect(await waiting(page)).toBe(false);
});

test('兩個分頁：一個更新時，另一個還有沒送出的字就不重新載入，改顯示提示', async ({ page, context }) => {
  await openThenDeploy(page);
  const other = await context.newPage();
  await other.goto(new URL('/feedback', page.url()).href);
  await other.getByRole('textbox').fill('寫到一半');
  await markPage(other);
  // 另一個分頁也知道有新版了，才會收到接手的通知
  await other.waitForTimeout(1000);

  await openSettings(page);
  await page.getByRole('button', { name: t('pwa.settings.ready') }).click();
  await expect(prompt(other)).toBeVisible();
  expect(await stillSamePage(other)).toBe(true);
  await expect(other.getByRole('textbox')).toHaveValue('寫到一半');
});

test('畫面出錯時按「重新載入」，換上等著的新版', async ({ page }) => {
  await openThenDeploy(page);
  // 讓「我和朋友」頁畫到一半丟錯（「編輯個人資料」按鈕）：t() 填文字時用到 split
  await page.evaluate((title) => {
    const split = String.prototype.split;
    String.prototype.split = function (this: string, ...args: unknown[]) {
      if (String(this) === title) throw new TypeError('boom');
      return split.apply(this, args as Parameters<typeof split>);
    } as typeof split;
  }, t('me.name.edit'));
  await tab(page, t('tab.me')).click();
  await expect(page.getByText(t('error.boundary.title'))).toBeVisible();
  await markPage(page);

  await page.getByRole('button', { name: t('error.boundary.reload') }).click();
  await expect.poll(() => stillSamePage(page).catch(() => true)).toBe(false);
  await expect(tab(page, t('tab.feed'))).toBeVisible();
  expect(await waiting(page)).toBe(false);
});
