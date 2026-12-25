/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { filterPhotos } from './dev/filterPhotos.ts';
import { textsAreLoaded } from './i18nCheck.ts';
import pkg from './package.json' with { type: 'json' };

// index.html 的 og:url、og:image 要絕對網址：把 %VITE_PUBLIC_ORIGIN% 換成該部署情境的網址（netlify.toml），
// 沒設（本機、CI 建置）時用正式網址，免得 HTML 裡留著沒換掉的 %...%。
const PRODUCTION_ORIGIN = 'https://tsu-siann.today';
function publicOriginInHtml(mode: string): Plugin {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const origin = (process.env.VITE_PUBLIC_ORIGIN || env.VITE_PUBLIC_ORIGIN || PRODUCTION_ORIGIN).trim().replace(/\/+$/, '');
  return {
    name: 'public-origin-in-html',
    transformIndexHtml: { order: 'pre', handler: (html) => html.replaceAll('%VITE_PUBLIC_ORIGIN%', origin) },
  };
}

// 管理後台（02 L、04 ADR-15）、未登入的 Landing Page、邀請頁與公開分享頁：用 lazy() 分開打包，也不放進預先快取，
// 已登入使用者不下載。啟動時載入的檔案不能落在這裡：部署新版後舊檔名會是 404，舊版畫面就打不開。
const LAZY_ONLY = ['**/AdminApp-*.js', '**/LandingPage-*.{js,css}', '**/InvitePage-*.{js,css}', '**/PublicSharePage-*.{js,css}'];
const LAZY_ONLY_FILE = /^assets\/(AdminApp|LandingPage|InvitePage|PublicSharePage)-/;

// 建置檢查：從進入點一路靜態匯入到的檔案，不能是沒有預先快取的那幾個
function startupFilesArePrecached(): Plugin {
  return {
    name: 'startup-files-are-precached',
    apply: 'build',
    generateBundle(_, bundle) {
      const seen = new Set<string>();
      const queue = Object.values(bundle).filter((f) => f.type === 'chunk' && f.isEntry).map((f) => f.fileName);
      while (queue.length > 0) {
        const file = queue.pop()!;
        const chunk = bundle[file];
        if (seen.has(file) || chunk?.type !== 'chunk') continue;
        seen.add(file);
        const css = [...(chunk.viteMetadata?.importedCss ?? [])];
        const excluded = [file, ...css].find((f) => LAZY_ONLY_FILE.test(f));
        if (excluded) this.error(`啟動時會載入沒有預先快取的檔案：${excluded}`);
        queue.push(...chunk.imports);
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  // 單元測試直接查得到內頁的文字，不用先打開內頁
  test: { setupFiles: ['./src/i18n/inner.ts'] },
  // 錯誤紀錄用：回報時附上 App 版本
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Netlify 建置時的 commit，回報問題用來認是哪一版（本機是空字串）
    __BUILD_ID__: JSON.stringify(process.env.COMMIT_REF?.slice(0, 7) ?? ''),
  },
  plugins: [
    publicOriginInHtml(mode),
    startupFilesArePrecached(),
    textsAreLoaded(),
    filterPhotos(),
    react(),
    tailwindcss(),
    VitePWA({
      // 新版下載好先等著，由 App 決定什麼時候換，避免用到一半畫面重載（04 ADR-09；src/pwa/appUpdate.ts）
      registerType: 'prompt',
      includeAssets: ['apple-touch-icon-v2.png'],
      manifest: {
        name: '煮啥',
        short_name: '煮啥',
        lang: 'zh-Hant-TW',
        start_url: '/',
        display: 'standalone',
        // 直向：Android 安裝後會鎖住；iOS 不支援，不另外處理
        orientation: 'portrait',
        background_color: '#FFFFFF',
        theme_color: '#FFFFFF',
        // Android 的分享選單：把網址送到 /share（GET）；很多 App 把網址放在 text，由 /share 處理（spikes 13-2）
        share_target: { action: '/share', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
        // 檔名帶版本：換 icon 時改版本號，Android 與電腦版才會發現換了新的（iPhone 要重新加到主畫面）
        icons: [
          { src: '/icon-v2-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-v2-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-v2-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // 只預先快取 App 本身；資料一律即時向雲端讀取，不做離線（04 ADR-02）
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        // 管理後台（02 L、04 ADR-15）與未登入的 Landing Page 不放進已登入使用者的預先快取
        // 芫荽的小檔（做圖用，一百多個）不預先快取，用到才下載，下載過的留在快取
        runtimeCaching: [
          {
            urlPattern: /\/assets\/iansui-(\d+|latin|latin-ext|symbols2)-400-normal-[\w-]+\.woff2$/,
            handler: 'CacheFirst',
            options: { cacheName: 'card-font', expiration: { maxEntries: 200 } },
          },
        ],
        globIgnores: [...LAZY_ONLY, '**/iansui-*.woff2', '**/og-v*.png', '**/push-sw.js'],
        // 推播：收 push 與 notificationclick（public/push-sw.js）
        importScripts: ['push-sw.js'],
        navigateFallback: '/index.html',
        // 公開頁的預覽圖由 Edge Function 給，直接打開網址時不能換成 App 的頁面
        navigateFallbackDenylist: [/^\/s\/[^/]+\/og\.jpg/],
      },
    }),
  ],
}));
