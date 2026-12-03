// 登入方式（02 M、04 登入方式）：一律用 Google。
// email＋密碼只給開發用，只在「本機開發」與「測試站」出現，正式站不顯示。
// 判斷依據是建置時的設定，不看網址：
//   - `import.meta.env.DEV`（pnpm dev）→ 顯示
//   - `VITE_ENABLE_PASSWORD_LOGIN=true`（netlify.toml 只對 branch-deploy 與 deploy-preview 設定）→ 顯示
//   - 其他（正式站的 production 建置）→ 不顯示
export function passwordLoginEnabled(env: { DEV?: boolean; VITE_ENABLE_PASSWORD_LOGIN?: string } = import.meta.env): boolean {
  return env.DEV === true || env.VITE_ENABLE_PASSWORD_LOGIN === 'true';
}

// Google 不允許在 App 內建的瀏覽器（LINE、Facebook、Instagram…）登入。
// 認得到的才提示；認不到的照常顯示按鈕。
export function isInAppBrowser(userAgent: string): boolean {
  return /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|\bThreads\b/i.test(userAgent);
}
