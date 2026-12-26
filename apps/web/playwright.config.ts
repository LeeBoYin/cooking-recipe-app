import { defineConfig, devices } from '@playwright/test';
import { backend } from './e2e/env.ts';

const PORT = 4173;
const { url, publishableKey } = backend();

export default defineConfig({
  testDir: './e2e',
  // 檔名用 .e2e.ts，vitest 才不會把它們當成單元測試
  testMatch: '**/*.e2e.ts',
  // 每個測試自己建帳號，彼此不相干，可以同時跑
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }], ['json']] : 'list',
  use: {
    ...devices['Pixel 7'],
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    // 預先快取會讓同一個測試裡的畫面來自舊的快取
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  // 時節卡所有人都看得到，會影響數動態卡片的測試：其他都跑完才跑
  projects: [
    { name: 'main', testIgnore: '**/seasonal.e2e.ts' },
    { name: 'seasonal', testMatch: '**/seasonal.e2e.ts', dependencies: ['main'] },
  ],
  webServer: {
    // 建置後的版本比開發伺服器接近正式環境；另外輸出到 dist-e2e，不蓋掉一般的建置
    command: `pnpm exec vite build --outDir dist-e2e && pnpm exec vite preview --outDir dist-e2e --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      VITE_SUPABASE_URL: url,
      VITE_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      // email＋密碼登入只給開發與測試用（src/features/auth/loginMethods.ts）
      VITE_ENABLE_PASSWORD_LOGIN: 'true',
      VITE_VAPID_PUBLIC_KEY: '',
    },
  },
});
