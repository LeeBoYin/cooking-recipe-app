// 芫荽（Iansui，SIL OFL 1.1；授權檔在 public/fonts/iansui-OFL.txt）：字型檔放在自己的網站，
// 做圖時才用 FontFace 載入畫面上的字所在的那幾檔。檔案不預先快取，載過的由 Service Worker 快取（vite.config.ts）。
import unicode from '@fontsource/iansui/unicode.json';
import { neededSlices } from './fontSlices.ts';

export const CARD_FONT = '"Iansui", "PingFang TC", "Noto Sans TC", sans-serif';

const files = import.meta.glob<string>('/node_modules/@fontsource/iansui/files/*-400-normal.woff2', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
});

const ranges = unicode as Record<string, string>;
const loading = new Map<string, Promise<unknown>>();

function loadSlice(key: string): Promise<unknown> {
  const hit = loading.get(key);
  if (hit) return hit;
  // unicode.json 的鍵是「[12]」或「latin」；檔名是 iansui-12-400-normal.woff2
  const name = key.replace(/^\[|\]$/g, '');
  const url = files[`/node_modules/@fontsource/iansui/files/iansui-${name}-400-normal.woff2`];
  if (!url) return Promise.resolve();
  const face = new FontFace('Iansui', `url(${url})`, { unicodeRange: ranges[key] });
  const done = face.load().then(() => {
    document.fonts.add(face);
  });
  loading.set(key, done);
  // 載不到就忘掉，下次重試
  done.catch(() => loading.delete(key));
  return done;
}

export async function loadCardFont(text: string): Promise<void> {
  await Promise.all(neededSlices(text, ranges).map(loadSlice));
}
