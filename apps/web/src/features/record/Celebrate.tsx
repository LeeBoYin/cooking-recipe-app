import { useEffect } from 'react';
import { t } from '../../i18n/index.ts';
import { vibrate } from '../../ui/vibrate.ts';

const PIECES = Array.from({ length: 18 }, (_, i) => ({
  left: 8 + ((i * 53) % 84),
  delay: (i % 6) * 60,
  hue: ['bg-brand', 'bg-brand-soft', 'bg-ink-muted'][i % 3] as string,
}));

// 紙片往下飄一次（一般的慶祝和專屬慶祝畫面共用）。開了「減少動態」就不飄
export function Confetti() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden">
      {PIECES.map((p, i) => (
        <span
          key={i}
          className={`absolute -top-4 h-3 w-2 rounded-sm ${p.hue}`}
          style={{ left: `${p.left}%`, animation: `record-fall 1.2s ease-out ${p.delay}ms both` }}
        />
      ))}
    </div>
  );
}

// 每次發佈一筆紀錄的一點慶祝（發佈後的補寫不播）（17 第八節）：小紙片往下飄一下，約 1.4 秒後自己結束。
// 開了「減少動態」就只留一句話、不飄紙片。
export function Celebrate({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const id = window.setTimeout(onDone, 1400);
    return () => window.clearTimeout(id);
  }, [onDone]);
  useEffect(() => vibrate([20, 40, 20]), []);
  return (
    <div role="status" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-1 bg-bg">
      <Confetti />
      <p className="m-0 text-bar font-bold">{t('record.celebrate.title')}</p>
    </div>
  );
}
