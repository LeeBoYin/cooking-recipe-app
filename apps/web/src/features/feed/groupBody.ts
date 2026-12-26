// 收合卡片的照片牆與清單不放進啟動檔（04 ADR-09）：和動態第一頁一起載入，畫出動態時已經在手上。
// 載不到（多半是沒網路）就照一般卡片一則一則顯示
import { useEffect, useState } from 'react';
import { importQuietly } from '../../pwa/bootDiagnostics.ts';
import { once } from '../shell/once.ts';

export const groupBody = once(() => import('./FeedGroupBody.tsx').then((m) => m.FeedGroupBody));

/** done：載到了、或確定載不到 */
export function useGroupBody() {
  const [state, setState] = useState(() => ({ Body: groupBody.get(), done: !!groupBody.get() }));
  useEffect(() => {
    if (state.done) return;
    let active = true;
    void importQuietly(groupBody.load).then((Body) => {
      if (active) setState({ Body, done: true });
    });
    return () => {
      active = false;
    };
  }, [state.done]);
  return state;
}
