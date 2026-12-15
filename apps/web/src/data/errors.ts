// 錯誤回報（04 ADR-21）：只送錯誤類型、發生的位置、版本與平台，不送任何內容。
// 回報本身失敗時不再回報、也不丟錯，免得錯誤引發更多錯誤。
import { supabase } from "./supabase.ts";

export type ErrorSeverity = "info" | "warning" | "critical";
export type ErrorPlatform = "ios" | "android" | "desktop";

// 回報時附的版本：「版本＋build id」（例 0.0.0+abc1234），後台才分得出是哪一次部署造成的；
// 本機沒有 build id 就只送版本。資料庫欄位上限 32 字元，build id 是 7 碼 commit。
export function appVersionLabel(version: string, buildId: string): string {
  return buildId ? `${version}+${buildId}` : version;
}

export const APP_VERSION_LABEL = appVersionLabel(__APP_VERSION__, __BUILD_ID__);

export function platformFromUserAgent(userAgent: string): ErrorPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  return "desktop";
}

// 錯誤類型只能是小寫英數與底線（資料庫也會檢查）
export function toErrorKind(raw: string): string {
  const kind = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return kind || "unknown";
}

// 同一種錯誤一分鐘內只送一次；資料庫端另外有一小時的合併
const recentlySent = new Map<string, number>();
const RESEND_AFTER_MS = 60_000;

export async function reportError(
  kind: string,
  location: string,
  severity: ErrorSeverity = "warning",
): Promise<void> {
  const key = `${kind}|${location}|${severity}`;
  const now = Date.now();
  const last = recentlySent.get(key);
  if (last !== undefined && now - last < RESEND_AFTER_MS) return;
  recentlySent.set(key, now);
  try {
    await supabase().rpc("log_error", {
      p_kind: toErrorKind(kind),
      p_location: location.slice(0, 100),
      p_severity: severity,
      p_app_version: APP_VERSION_LABEL,
      p_platform: platformFromUserAgent(navigator.userAgent),
    });
  } catch {
    // 回報失敗就算了
  }
}

// 動態載入的程式檔（lazy import、預先載入）失敗的錯誤訊息（Chrome、Safari、Firefox 各一種寫法）
const MODULE_LOAD_PATTERN =
  /dynamically imported module|importing a module script failed|error loading dynamically|failed to fetch dynamically|unable to preload css/i;

export function isModuleLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : typeof error === "string" ? error : "";
  return /ChunkLoadError/.test(message) || MODULE_LOAD_PATTERN.test(message);
}

// 錯誤的位置只放不含使用者內容的代號：React 的壓縮錯誤有編號（例 #300），其餘只分類
export function errorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const react = /Minified React error #(\d+)/.exec(message);
  if (react) return `react_${react[1]}`;
  return error instanceof Error ? toErrorKind(error.name) : "unknown";
}

// 畫面畫到一半出錯（error boundary 接到）：分成「程式檔載入失敗」與「畫面出錯」，位置帶錯誤代號
export function reportRenderError(error: unknown): void {
  if (isModuleLoadError(error)) void reportError("module_load_failed", "boundary", "critical");
  else void reportError("render_error", `boundary:${errorCode(error)}`, "critical");
}

// 沒被接住的錯誤也回報（畫面本身怎麼顯示，由各畫面決定）。
// 分開記：程式檔載入失敗（vite:preloadError、動態 import 失敗、<script> 載入不到）、一般錯誤、沒接住的 Promise 錯誤，
// 之後在後台才分得出「檔案沒載入」還是「程式寫錯」。
export function installGlobalErrorReporting(): void {
  window.addEventListener(
    "error",
    (e) => {
      // 資源載入失敗（例：<script>、<link>）的 error 事件不會冒泡，只在捕捉階段看得到
      const target = e.target;
      if (target instanceof HTMLScriptElement || target instanceof HTMLLinkElement) {
        void reportError("script_load_failed", "window", "critical");
        return;
      }
      if (isModuleLoadError(e.error)) void reportError("module_load_failed", "window", "critical");
      else void reportError("unhandled_error", `window:${errorCode(e.error)}`, "warning");
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) => {
    if (isModuleLoadError(e.reason)) void reportError("module_load_failed", "window", "critical");
    else void reportError("unhandled_rejection", `window:${errorCode(e.reason)}`, "warning");
  });
  // Vite 預先載入程式檔失敗（新版部署後舊頁面找不到舊檔名時常見）
  window.addEventListener("vite:preloadError", () => {
    void reportError("module_preload_failed", "window", "critical");
  });
}
