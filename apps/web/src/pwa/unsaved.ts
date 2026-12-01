// 有改了還沒儲存的內容：編輯畫面登記，更新提示重新整理前看這裡（自動存的草稿不算）。
let unsaved = false;

export function setUnsavedEdits(value: boolean): void {
  unsaved = value;
}

export function hasUnsavedEdits(): boolean {
  return unsaved;
}
