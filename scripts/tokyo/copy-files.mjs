// 把 Storage 的檔案從舊專案複製到新專案，再逐檔下載比對內容。
// 清單從標準輸入讀（舊資料庫的 storage.objects）；金鑰從環境變數讀，不印出來。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`缺少 ${name}`);
  return value;
};
const side = (prefix) => {
  const key = env(`${prefix}_KEY`);
  // 新式 secret key 不是 JWT，只能放 apikey
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}) };
  return { base: `${env(`${prefix}_URL`)}/storage/v1/object`, headers };
};
const from = side('OLD');
const to = side('NEW');
const files = JSON.parse(readFileSync(0, 'utf8').trim() || '[]');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const path = (file) => [file.bucket, ...file.name.split('/')].map(encodeURIComponent).join('/');

async function download(target, file) {
  const res = await fetch(`${target.base}/${path(file)}`, { headers: target.headers });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : { status: res.status };
}

async function copy(file) {
  const source = await download(from, file);
  if (!Buffer.isBuffer(source)) return `舊專案下載失敗 ${source.status}`;
  const existing = await download(to, file);
  if (Buffer.isBuffer(existing) && sha(existing) === sha(source)) return 'same';
  const res = await fetch(`${to.base}/${path(file)}`, {
    method: 'POST',
    headers: {
      ...to.headers,
      'x-upsert': 'true',
      'content-type': file.type ?? 'application/octet-stream',
      'cache-control': file.cache ?? 'max-age=3600',
    },
    body: source,
  });
  if (!res.ok) return `上傳失敗 ${res.status} ${(await res.text()).slice(0, 200)}`;
  const copied = await download(to, file);
  return Buffer.isBuffer(copied) && sha(copied) === sha(source) ? 'copied' : '上傳後內容不一致';
}

const count = { copied: 0, same: 0, failed: 0 };
let next = 0;
let done = 0;
async function worker() {
  while (next < files.length) {
    const file = files[next++];
    const result = await copy(file).catch((error) => `錯誤 ${error.message}`);
    if (result === 'copied' || result === 'same') count[result] += 1;
    else {
      count.failed += 1;
      console.log(`  [失敗] ${file.bucket} 第 ${next} 個：${result}`);
    }
    if (++done % 50 === 0 || done === files.length) console.log(`  ${done}/${files.length}`);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
console.log(`  複製 ${count.copied}、原本就一樣 ${count.same}、失敗 ${count.failed}`);
process.exit(count.failed ? 1 : 0);
