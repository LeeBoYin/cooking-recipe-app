// CI 的效能測試（14 第三節 3）：和一般的端對端測試分開跑，免得互相干擾。只跑 e2e/*.perf.ts
import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

export default defineConfig(base, {
  testMatch: '**/*.perf.ts',
  outputDir: 'test-results-perf',
  fullyParallel: false,
  workers: 1,
  // 重跑會把不穩的數字藏起來
  retries: 0,
  timeout: 300_000,
  reporter: 'list',
});
