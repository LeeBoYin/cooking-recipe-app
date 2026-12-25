import { useEffect, useState } from 'react';
import { t } from '../../i18n/index.ts';

export const UPDATING_AFTER_MS = 3000;

// 畫面上是上次的內容、重讀超過 3 秒還沒好：很淡的「更新中」，讀完就消失（17 第七節）
// 放在頂端列中間的空位，頂端列收起時留在原處；fixed 不佔版面，不會推到內容
export function Updating({ on }: { on: boolean }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLate(true), UPDATING_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [on]);
  if (!on || !late) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(10px+env(safe-area-inset-top))] z-30 flex h-11 items-center justify-center">
      <span role="status" className="rounded-full bg-bg/80 px-3 py-1 text-small text-ink-muted">{t('refresh.updating')}</span>
    </div>
  );
}
