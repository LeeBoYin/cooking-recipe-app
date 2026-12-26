import { useEffect, useState } from 'react';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { vibrate } from '../../ui/vibrate.ts';

const HUES = ['bg-brand', 'bg-brand-soft', 'bg-ink-muted'];
const WAVE_MS = 2200;

// 第 wave 波的紙片：每一波的位置錯開，看起來不是同一批重播
function piecesOf(wave: number) {
  return Array.from({ length: 18 }, (_, i) => ({
    left: 8 + ((i * 53 + wave * 29) % 84),
    delay: (i % 6) * 60,
    hue: HUES[(i + wave) % 3] as string,
  }));
}

// 紙片往下飄（一般的慶祝和專屬慶祝畫面共用）。loop：停在畫面上時一波一波持續撒（每 2.2 秒一波）；
// 沒開就只飄一次。開了「減少動態」就不飄
export function Confetti({ loop = false }: { loop?: boolean }) {
  const [wave, setWave] = useState(0);
  useEffect(() => {
    if (!loop) return;
    const id = window.setInterval(() => setWave((w) => w + 1), WAVE_MS);
    return () => window.clearInterval(id);
  }, [loop]);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden">
      {piecesOf(wave).map((p, i) => (
        <span
          key={`${wave}-${i}`}
          className={`absolute -top-4 h-3 w-2 rounded-sm ${p.hue}`}
          style={{ left: `${p.left}%`, animation: `record-fall 1.2s ease-out ${p.delay}ms both` }}
        />
      ))}
    </div>
  );
}

// 每次發佈一筆紀錄的一點慶祝（發佈後的補寫不播）（17 第八節）：小紙片往下飄一下，約 1.4 秒後自己結束。
// 開了「減少動態」就只留一句話、不飄紙片。
// onInvite：第一篇朋友看得到的紀錄，停在這裡問要不要邀請朋友來看，按了才離開
export function Celebrate({ onDone, onInvite }: { onDone: () => void; onInvite?: () => void }) {
  const asking = onInvite !== undefined;
  useEffect(() => {
    if (asking) return;
    const id = window.setTimeout(onDone, 1400);
    return () => window.clearTimeout(id);
  }, [onDone, asking]);
  useEffect(() => vibrate([20, 40, 20]), []);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg px-4 pt-[env(safe-area-inset-top)] pb-[calc(env(safe-area-inset-bottom)+16px)]">
      <Confetti loop={asking} />
      <div role="status" className="flex flex-1 flex-col items-center justify-center gap-1 text-center">
        <p className="m-0 text-bar font-bold">{t('record.celebrate.title')}</p>
        {asking && <p className="m-0 text-body text-ink-muted">{t('record.celebrate.invite')}</p>}
      </div>
      {asking && (
        <div className="relative flex flex-col gap-1">
          <Button className="w-full" onClick={onInvite}>{t('record.celebrate.inviteButton')}</Button>
          <Button variant="text" onClick={onDone}>{t('record.celebrate.back')}</Button>
        </div>
      )}
    </div>
  );
}
