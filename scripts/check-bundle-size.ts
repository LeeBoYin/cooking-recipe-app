// 效能的基本檢查：打開 App 一定要下載的程式與樣式（index.html 直接引用的），gzip 後不能超過上限。
// 超過時先看是不是把只有某一頁用得到的東西打包進啟動檔案（改用 lazy 載入）；確定需要才調高上限。
// 要先 `pnpm build`，而且要帶 Supabase 的設定：沒帶時 supabase-js 整包會被拿掉，量到的比真正上線的小很多，所以直接算失敗。
// 可以帶另一個建置輸出的資料夾當參數。
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const LIMIT_KB = { js: 275, css: 16 };

const dist = process.argv[2] ?? path.join(import.meta.dirname, '../apps/web/dist');
const html = readFileSync(path.join(dist, 'index.html'), 'utf8');
const files = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]!);

// apps/web/src/data/supabase.ts 的錯誤訊息：帶了設定，建置時會把這一段連同檢查拿掉
const startupJs = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(dist, f), 'utf8'));
if (startupJs.some((code) => code.includes('缺少 VITE_SUPABASE_URL'))) {
  console.error('這次建置沒有帶 VITE_SUPABASE_URL、VITE_SUPABASE_PUBLISHABLE_KEY，量到的不是真正上線的大小。設好 apps/web/.env.local（或環境變數）再 `pnpm build` 一次');
  process.exit(1);
}

let failed = false;
for (const kind of ['js', 'css'] as const) {
  const matched = files.filter((f) => f.endsWith(`.${kind}`));
  if (matched.length === 0) throw new Error(`index.html 裡找不到 .${kind}`);
  const kb = matched.reduce((sum, f) => sum + gzipSync(readFileSync(path.join(dist, f))).length, 0) / 1024;
  console.log(`啟動的 ${kind}：${kb.toFixed(1)} KB（上限 ${LIMIT_KB[kind]} KB，gzip）`);
  if (kb > LIMIT_KB[kind]) failed = true;
}
if (failed) process.exit(1);
