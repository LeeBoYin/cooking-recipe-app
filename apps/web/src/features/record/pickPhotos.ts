// 系統的照片選擇器（PWA 讀不到相簿，只能開選擇器）。
// 一定要在點擊的事件裡同步呼叫，iPhone 才肯開。input 先放進頁面再 click，Safari 才不會忽略。
// 選好的檔案交給下一個畫面：放在這個模組裡，不放在路由的 state（檔案不該進瀏覽紀錄）。
import { track } from '../../data/track.ts';

export function openPhotoPicker(onPicked: (files: File[]) => void, onCancel?: () => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.multiple = true;
  input.hidden = true;
  const done = () => input.remove();
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []).filter((f) => f.type === '' || f.type.startsWith('image/'));
    done();
    track('cook.photos_picked', { picked: Math.min(files.length, 11), cancelled: files.length === 0 });
    if (files.length > 0) onPicked(files);
    else onCancel?.();
  });
  input.addEventListener('cancel', () => {
    track('cook.photos_picked', { picked: 0, cancelled: true });
    done();
    onCancel?.();
  });
  document.body.append(input);
  input.click();
}

let handoff: File[] = [];
export const setPickedFiles = (files: File[]) => void (handoff = files);
export function takePickedFiles(): File[] {
  const files = handoff;
  handoff = [];
  return files;
}
