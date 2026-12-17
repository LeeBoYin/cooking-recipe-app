// 效能測試（14 第三節 3）：CPU 降速 4 倍、模擬手機網路，量開 App 與換頁，和 perf-budget.json 比。
// 時間全部用 App 自己送出的量測（2-88），這裡不另外計時。超過預算只出 warning，不讓測試失敗；
// 走不完、拿不到數字才算失敗。輸出只有數字與畫面代碼。
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import type { PerfSample, TrackBatch } from '@zhusha/core';
import { t } from '../src/i18n/index.ts';
import { addComment, addReaction, addWish, befriend, createUser, publishCook, type User } from './db.ts';
import { backend } from './env.ts';
import { loginToApp, onPhone, tab } from './ui.ts';
import budget from './perf-budget.json' with { type: 'json' };

const RUNS = 3;
const CPU_SLOWDOWN = 4;
// Lighthouse 手機模式的網路：來回 150 毫秒、下載 1.6 Mbps、上傳 750 Kbps
const NETWORK = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };

const SEGMENTS = {
  app_ready_cold: '開 App（手機上沒有上次的畫面）',
  app_ready_cached: '開 App（有上次的畫面）',
  cook: '動態 → 紀錄',
  home: '紀錄 → 返回動態',
  mine: '→ 我的菜',
  wishes: '→ 想做',
  me: '→ 我',
  person: '→ 朋友的頁面',
} satisfies Record<keyof typeof budget, string>;
type Segment = keyof typeof SEGMENTS;

/** 接住要送給 track 的那一批（不發出去，也不用開 Edge Functions）；每 10 秒一送改成 0.3 秒，不用乾等 */
function catchVitals() {
  const vitals: PerfSample[] = [];
  Object.assign(window, { __vitals: vitals });
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.includes('/functions/v1/track')) return realFetch(input, init);
    vitals.push(...((JSON.parse(String(init?.body)) as TrackBatch).vitals ?? []));
    return new Response(null, { status: 204 });
  };
  const realInterval = window.setInterval.bind(window);
  window.setInterval = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
    realInterval(fn, ms === 10_000 ? 300 : ms, ...args)) as typeof window.setInterval;
}

const sent = (page: Page) => page.evaluate(() => (window as unknown as { __vitals: PerfSample[] }).__vitals);

/** 做 action，等到這個畫面的量測送出來。畫面的真資料沒畫出來就不會有，所以也是在等畫面 */
async function measure(page: Page, metric: 'app_ready' | 'nav', screen: PerfSample['screen'], action: () => Promise<unknown>) {
  const find = async () => (await sent(page)).filter((v) => v.metric === metric && v.screen === screen);
  const before = metric === 'app_ready' ? 0 : (await find()).length;
  await action();
  await expect.poll(async () => (await find()).length, { timeout: 30_000, message: `${metric} ${screen} 沒有量到` }).toBeGreaterThan(before);
  return (await find())[before]!;
}

/** 三種尺寸的照片（畫一次、重複使用），傳上去蓋掉 publishCook 建的空檔案列 */
async function uploadPhotos(page: Page, owner: User) {
  const sizes = [['', 1600], ['_feed', 1080], ['_thumb', 400]] as const;
  const images = await page.evaluate(
    (widths) =>
      widths.map((w) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: w, height: (w * 3) / 4 });
        const c = canvas.getContext('2d')!;
        // 固定的色塊：檔案大小接近真的照片，每次跑都一樣
        const cell = w / 80;
        for (let y = 0; y < 60; y++)
          for (let x = 0; x < 80; x++) {
            c.fillStyle = `hsl(${(x * 37 + y * 91) % 360} 60% ${30 + ((x * 13 + y * 7) % 40)}%)`;
            c.fillRect(x * cell, y * cell, cell + 1, cell + 1);
          }
        return canvas.toDataURL('image/webp', 0.8).split(',')[1]!;
      }),
    sizes.map(([, w]) => w),
  );
  const { url, secretKey } = backend();
  const names = execFileSync(
    'docker',
    ['exec', '-i', backend().dbContainer, 'psql', '-U', 'postgres', '-At', '-c',
      `select name from storage.objects where bucket_id = 'photos' and name like 'users/${owner.id}/%'`],
    { encoding: 'utf8' },
  ).trim().split('\n');
  await Promise.all(
    names.map(async (name) => {
      const i = name.endsWith('_feed.webp') ? 1 : name.endsWith('_thumb.webp') ? 2 : 0;
      const res = await fetch(`${url}/storage/v1/object/photos/${name}`, {
        method: 'POST',
        headers: { apikey: secretKey, authorization: `Bearer ${secretKey}`, 'content-type': 'image/webp', 'x-upsert': 'true' },
        body: Buffer.from(images[i]!, 'base64'),
      });
      expect(res.ok, `照片上傳失敗：${res.status}`).toBe(true);
    }),
  );
}

/** 一位看的人、兩位朋友、20 則有照片的動態，加上自己的紀錄與想做 */
async function seed(page: Page) {
  const me = createUser('小安');
  const friend = createUser('阿美');
  const other = createUser('阿傑');
  befriend(friend, me);
  befriend(other, me);
  const titles = ['番茄炒蛋', '滷肉飯', '三杯雞', '麻婆豆腐', '紅燒肉', '蔥油餅', '菜脯蛋', '蛤蜊湯', '炒高麗菜', '宮保雞丁'];
  for (let i = 0; i < 8; i++) publishCook(me, `${titles[i]}（我的）`, { body: '少放一點糖，起鍋前再加蒜。' });
  // 動態最新的 20 則：朋友的紀錄最後發
  for (let i = 0; i < 20; i++) {
    const owner = i % 2 === 0 ? friend : other;
    const cook = publishCook(owner, `${titles[i % 10]}${i + 1}`, { body: '這次火開小一點，煮久一些，味道比較進去。', photoCount: 1 + (i % 3) });
    if (i % 4 === 0) {
      addComment(me, cook, '看起來好好吃');
      addReaction(me, cook, 'yummy');
    }
  }
  for (let i = 0; i < 10; i++) addWish(me, titles[i]!);
  for (const user of [me, friend, other]) await uploadPhotos(page, user);
  return { me, friend };
}

/** 一次完整的量測：先開一次裝好 Service Worker、存好上次的畫面，再量兩種開 App 與一圈換頁 */
async function round(browser: Browser, auth: BrowserContextOptions['storageState'], friend: User) {
  const context = await browser.newContext({ storageState: auth });
  await context.addInitScript(catchVitals);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', NETWORK);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  const cards = page.getByRole('article');

  await page.goto('/');
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => onPhone(page), { timeout: 30_000 }).not.toBe('');
  // 預先快取裝好（active）才算數；下一次打開起由它接管
  await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !!r?.active), null, { timeout: 60_000 });
  await page.waitForLoadState('networkidle');
  // 照片要真的載得到，量到的畫面才像平常用的
  const photoWidth = () => cards.first().locator('img').evaluateAll((imgs) => Math.max(0, ...imgs.map((i) => (i as HTMLImageElement).naturalWidth)));
  await expect.poll(photoWidth, { message: '動態的照片沒有載到' }).toBeGreaterThan(400);
  const origin = new URL(page.url()).origin;

  const open = async () => {
    const sample = await measure(page, 'app_ready', 'home', () => page.goto('/'));
    const controlled = await page.evaluate(() => navigator.serviceWorker.controller !== null);
    expect(controlled, 'Service Worker 沒有接管，量到的不是裝好的 App').toBe(true);
    await page.waitForLoadState('networkidle');
    return sample;
  };
  await page.goto('about:blank');
  const cachedOpen = await open();
  await page.goto('about:blank');
  // 只清上次的畫面；Service Worker 與它的快取留著
  await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'indexeddb' });
  const coldOpen = await open();
  expect([coldOpen.cached, cachedOpen.cached], '兩種開 App 沒有分開').toEqual([false, true]);
  // 雲端的請求要照樣經過降速：沒有上次的畫面時，等資料至少一趟來回
  expect(coldOpen.waitMs, '網路降速沒有套用到資料的請求').toBeGreaterThan(NETWORK.latency);

  // 最新一則朋友的紀錄
  const card = cards.first();
  const nav = (screen: PerfSample['screen'], action: () => Promise<unknown>) => measure(page, 'nav', screen, action);
  const result: Record<Segment, PerfSample> = {
    app_ready_cold: coldOpen,
    app_ready_cached: cachedOpen,
    cook: await nav('cook', () => card.getByRole('link').first().click()),
    home: await nav('home', () => page.goBack()),
    mine: await nav('mine', () => tab(page, t('tab.mine')).click()),
    wishes: await nav('wishes', () => tab(page, t('tab.wish')).click()),
    me: await nav('me', () => tab(page, t('tab.me')).click()),
    person: await nav('person', () => page.getByText(friend.name).click()),
  };
  await context.close();
  return result;
}

/** 啟動時下載的檔案大小：和 pnpm check:size 同一支，量這次建置的版本 */
function startupSize(): string {
  const root = path.join(import.meta.dirname, '../../..');
  try {
    return execFileSync('node', [path.join(root, 'scripts/check-bundle-size.ts'), path.join(root, 'apps/web/dist-e2e')], { encoding: 'utf8' }).trim();
  } catch (e) {
    return String((e as { stdout?: string }).stdout ?? '').trim();
  }
}

function report(rounds: Record<Segment, PerfSample>[]) {
  const ms = (n: number) => Math.round(n);
  const rows = (Object.keys(SEGMENTS) as Segment[]).map((key) => {
    const samples = rounds.map((r) => r[key]);
    // 中位數那一次的等資料與畫畫面
    const median = [...samples].sort((a, b) => a.value - b.value)[Math.floor(RUNS / 2)]!;
    const over = ms(median.value) - budget[key];
    return { key, samples, median, over };
  });
  const lines = [
    '## 效能測試',
    '',
    `CPU 降速 ${CPU_SLOWDOWN} 倍、來回 ${NETWORK.latency} 毫秒、下載 1.6 Mbps；每段 ${RUNS} 次取中位數，單位毫秒。超過預算只提醒，不擋合併。`,
    '',
    '| 段落 | 代碼 | 中位數 | 三次 | 預算 | 超過 | 等資料 | 畫畫面 |',
    '|---|---|--:|---|--:|--:|--:|--:|',
    ...rows.map(
      (r) =>
        `| ${SEGMENTS[r.key]} | ${r.key} | ${ms(r.median.value)} | ${r.samples.map((s) => ms(s.value)).join('、')} | ${budget[r.key]} | ${r.over > 0 ? `⚠️ +${r.over}` : '—'} | ${ms(r.median.waitMs ?? 0)} | ${ms(r.median.paintMs ?? 0)} |`,
    ),
    '',
    ...startupSize().split('\n').map((l) => `- ${l}`),
    '',
  ].join('\n');

  console.log(lines);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines);
  if (process.env.GITHUB_ACTIONS) {
    for (const r of rows.filter((r) => r.over > 0)) {
      console.log(`::warning title=效能超過預算::${r.key} 中位數 ${ms(r.median.value)} 毫秒，預算 ${budget[r.key]} 毫秒`);
    }
  }
}

test('效能：開 App 與換頁，和預算比', async ({ browser, page }) => {
  // 預算檔少一段或多一段都要知道
  expect(Object.keys(budget).sort()).toEqual(Object.keys(SEGMENTS).sort());
  await page.goto('/login');
  const { me, friend } = await seed(page);
  await loginToApp(page, me);
  // 只帶登入狀態過去：上次的畫面、照片網址都從沒有開始
  const state = await page.context().storageState();
  const auth = { cookies: [], origins: state.origins.map((o) => ({ ...o, localStorage: o.localStorage.filter((i) => i.name.startsWith('sb-')) })) };
  await page.close();

  const rounds: Record<Segment, PerfSample>[] = [];
  for (let i = 0; i < RUNS; i++) rounds.push(await round(browser, auth, friend));
  report(rounds);
});
