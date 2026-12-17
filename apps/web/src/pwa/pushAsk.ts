// 什麼時候問使用者要不要開推播（12 第三節）：時機一到，先顯示 App 自己的說明面板。
// 一台手機只問一次（按「好」或「先不要」都算）；之後在設定頁還能開。
import { useSyncExternalStore } from 'react';
import { getPushState } from './push.ts';

export type PushAskReason = 'cook_activity' | 'wish_shared' | 'friend_activity';

const ASKED_KEY = 'push-asked';
let current: PushAskReason | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

// 這支手機問過了沒（說明面板或動態的通知小卡）
export function pushAsked(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markPushAsked(): void {
  try {
    localStorage.setItem(ASKED_KEY, '1');
  } catch {
    /* 沒辦法記就算了 */
  }
}

// 該問才問：還沒問過、而且這支手機現在能開（還沒開、沒被擋；iPhone 還沒安裝時改成引導）
export async function requestPushAsk(reason: PushAskReason): Promise<void> {
  if (current || pushAsked()) return;
  const state = await getPushState();
  if (state !== 'off' && state !== 'needs_install') return;
  current = reason;
  emit();
}

export function closePushAsk(): void {
  current = null;
  emit();
}

export function usePushAsk(): PushAskReason | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
