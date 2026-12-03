import { relativeTime } from './index.ts';
import { useNow } from './useNow.ts';

/** 顯示相對時間的文字，每分鐘自己更新 */
export function RelativeTime({ value }: { value: string | number | Date }) {
  return <>{relativeTime(value, useNow())}</>;
}
