// 動態的提醒小卡這支手機該問哪一件事（02 G）。一次只提一件：還沒安裝的手機提安裝，裝好了才提通知
import type { PromptKind } from '../data/promptCard.ts';
import type { PushState } from './push.ts';

export function promptKind(device: {
  phone: boolean;
  standalone: boolean;
  installedBefore: boolean;
  push: PushState;
  // 系統的通知權限已經允許（自己在設定頁關掉的人不再提）
  granted: boolean;
}): PromptKind | null {
  if (device.standalone) return device.push === 'off' && !device.granted ? 'push' : null;
  return device.phone && !device.installedBefore ? 'install' : null;
}
