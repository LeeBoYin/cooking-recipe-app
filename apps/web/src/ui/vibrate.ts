// 震動（17 第八節）：只有支援 navigator.vibrate 的手機（Android）有感覺，iPhone 什麼都不會發生。
// App 不在前景時不震動
export function vibrate(pattern: number | number[]): void {
  if (document.visibilityState !== 'visible') return;
  navigator.vibrate?.(pattern);
}
