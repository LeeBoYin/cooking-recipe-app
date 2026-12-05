// 通知中心最上面的推播提示卡（02 K〈通知中心的提示卡〉）：只在這支手機的推播還沒開、而且沒被關掉過時顯示。
// 關掉記在這支手機（localStorage），之後不再出現；設定頁照樣能開。
import type { PushState } from './push.ts';

const DISMISSED_KEY = 'push-card-dismissed';

export type PushCardKind = 'off' | 'needs_install' | 'blocked';

// on、unsupported 不顯示；關掉過也不顯示
export function pushCardKind(state: PushState | null, dismissed: boolean): PushCardKind | null {
  if (dismissed || !state) return null;
  return state === 'off' || state === 'needs_install' || state === 'blocked' ? state : null;
}

export function isPushCardDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissPushCard(): void {
  try {
    localStorage.setItem(DISMISSED_KEY, '1');
  } catch {
    /* 沒辦法記就算了 */
  }
}
