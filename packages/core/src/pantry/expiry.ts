// 期限的提醒分級（02〈期限（選填）與到期提醒〉）。日期都是 YYYY-MM-DD，
// 「今天」由呼叫端依廚房時區算好（todayInTimeZone）再傳進來。

// soon＝🟡 盡快使用、urgent＝🟠 即將到期、expired＝🔴 已過期
export type ExpiryLevel = 'soon' | 'urgent' | 'expired';

// 剩餘天數 ≤ 總效期 × ratio（夾在 min 到 max 天之間）就進入這一級
export const EXPIRY_SOON_RULE = { ratio: 0.25, min: 1, max: 30 };
export const EXPIRY_URGENT_RULE = { ratio: 0.1, min: 0, max: 7 };

function daysFromTo(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function threshold(total: number, rule: typeof EXPIRY_SOON_RULE): number {
  return Math.min(rule.max, Math.max(rule.min, total * rule.ratio));
}

// 總效期＝到期日 − 設定期限的那天。沒有設定日（資料庫的限制讓它不會發生）時當成 0，
// 只用下限提醒：寧可晚一點，不亂猜效期長度。
export function expiryLevel(
  expiresAt: string | null | undefined,
  setOn: string | null | undefined,
  today: string,
): ExpiryLevel | null {
  if (!expiresAt) return null;
  const left = daysFromTo(today, expiresAt);
  if (left < 0) return 'expired';
  const total = setOn ? daysFromTo(setOn, expiresAt) : 0;
  if (left <= threshold(total, EXPIRY_URGENT_RULE)) return 'urgent';
  if (left <= threshold(total, EXPIRY_SOON_RULE)) return 'soon';
  return null;
}
