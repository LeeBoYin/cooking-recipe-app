import { useEffect, useState } from 'react';
import { importQuietly } from '../../../pwa/bootDiagnostics.ts';
import { once } from '../once.ts';
import { Art, brand, ink, type IllustrationProps } from './index.tsx';

// 路徑資料有十二幅，不放進啟動檔：動態裡有時節卡時和那一頁一起載入（feed/useFeed.ts），
// 其他地方用到才載入。還沒到之前先空出一樣大的位置，旁邊的文字不會跳
export const monthArts = once(() => import('./months.ts').then((m) => m.MONTH_ARTS));

// 每個月的時節卡插圖：卡片頂端的橫幅，寬度跟著卡片（路徑資料在 months.ts）
// thumbnail：「所有月份」的縮圖，線條不跟著變細（主線條與品牌色 1.2px、細節 1px）
export function MonthIllustration({ month, className, thumbnail }: IllustrationProps & { month: number; thumbnail?: boolean }) {
  const [arts, setArts] = useState(monthArts.get);
  useEffect(() => {
    if (arts) return;
    let active = true;
    void importQuietly(monthArts.load).then((loaded) => {
      if (active && loaded) setArts(loaded);
    });
    return () => {
      active = false;
    };
  }, [arts]);
  const art = arts?.find((a) => a.month === month);
  const fixed = thumbnail ? { vectorEffect: 'non-scaling-stroke' as const } : {};
  return (
    <Art viewBox="0 0 320 160" className={className ?? 'w-full'} strokeWidth={thumbnail ? 1.2 : 2.2}>
      {art && (
        <>
          <path {...ink} {...fixed} d={art.ink} />
          <path {...ink} {...fixed} strokeWidth={thumbnail ? 1 : 1.8} d={art.detail} />
          <path {...brand} {...fixed} d={art.brand} />
        </>
      )}
    </Art>
  );
}
