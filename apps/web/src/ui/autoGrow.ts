// 多行輸入框隨內容長高：高度 = 內容高度，但不低於最小高度、不高於最大高度（超過就在框裡捲動）
export function fitHeight(contentHeight: number, min: number, max: number): number {
  return Math.min(Math.max(contentHeight, min), max);
}
