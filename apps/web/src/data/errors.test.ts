import { describe, expect, it } from "vitest";
import { appVersionLabel, errorCode, isModuleLoadError, platformFromUserAgent, toErrorKind } from "./errors.ts";

describe("platformFromUserAgent", () => {
  it("認得 iPhone 與 Android，其他算桌機", () => {
    expect(platformFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe(
      "ios",
    );
    expect(platformFromUserAgent("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe("android");
    expect(platformFromUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(
      "desktop",
    );
  });
});

describe("toErrorKind", () => {
  it("轉成小寫英數與底線，空的時候給 unknown", () => {
    expect(toErrorKind("Photo Upload Failed!")).toBe("photo_upload_failed");
    expect(toErrorKind("相片")).toBe("unknown");
    expect(toErrorKind("a".repeat(100))).toHaveLength(64);
  });
});

describe("isModuleLoadError", () => {
  it("認得各瀏覽器動態載入程式檔失敗的訊息", () => {
    expect(isModuleLoadError(new TypeError("Failed to fetch dynamically imported module: https://x/a.js"))).toBe(true);
    expect(isModuleLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isModuleLoadError(new TypeError("error loading dynamically imported module"))).toBe(true);
    expect(isModuleLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isModuleLoadError(undefined)).toBe(false);
  });
});

describe("errorCode", () => {
  it("React 的壓縮錯誤取編號，其他只留錯誤名稱，不帶訊息內容", () => {
    expect(errorCode(new Error("Minified React error #300; visit https://react.dev/errors/300"))).toBe("react_300");
    expect(errorCode(new TypeError("使用者的菜名"))).toBe("typeerror");
    expect(errorCode("字串")).toBe("unknown");
  });
});

describe("appVersionLabel", () => {
  it("有 build id 就接在版本後面，沒有就只送版本，長度放得進欄位上限", () => {
    expect(appVersionLabel("0.0.0", "abc1234")).toBe("0.0.0+abc1234");
    expect(appVersionLabel("0.0.0", "")).toBe("0.0.0");
    expect(appVersionLabel("12.34.56", "abc1234").length).toBeLessThanOrEqual(32);
  });
});
