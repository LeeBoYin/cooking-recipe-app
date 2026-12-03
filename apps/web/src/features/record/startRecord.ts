import type { NavigateFunction } from 'react-router';

// 「發一筆紀錄」：先進 5a-0（/record），在那裡按「選照片」才開系統的照片選擇器（17 第四節）。
// `then` 在導向之前呼叫（例如關掉面板）。
export function startRecord(navigate: NavigateFunction, then?: () => void): void {
  then?.();
  void navigate('/record');
}
