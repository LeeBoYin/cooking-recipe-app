import { useRef, useState } from 'react';
import { t } from '../../i18n/index.ts';
import { WelcomeFriendsIllustration, WelcomeLineageIllustration, WelcomeRecordIllustration } from '../shell/illustrations/index.tsx';

const CARDS = ['1', '2', '3'] as const;
const ART = { '1': WelcomeFriendsIllustration, '2': WelcomeRecordIllustration, '3': WelcomeLineageIllustration } as const;

// ① 願景卡（12 ①）：三張左右滑的卡片，右上角「跳過」，最後一張按鈕「開始」
export function VisionStep({ onDone, onSkip }: { onDone: () => void; onSkip: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const last = index === CARDS.length - 1;

  const goTo = (i: number) => {
    const el = scroller.current;
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex justify-end">
        <button type="button" onClick={onSkip} className="h-11 border-0 bg-transparent px-1 font-[inherit] text-list text-ink-muted">
          {t('onboarding.skip')}
        </button>
      </div>
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          setIndex(Math.round(el.scrollLeft / el.clientWidth));
        }}
        className="-mx-5 flex flex-1 snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {CARDS.map((n) => {
          const Art = ART[n];
          return (
          <section
            key={n}
            aria-label={t('onboarding.vision.position', { index: Number(n), total: CARDS.length })}
            className="flex w-full shrink-0 snap-center flex-col gap-4 px-5"
          >
            <div className="flex justify-center pt-4 pb-2">
              <Art className="w-[60%] max-w-[280px]" />
            </div>
            <h1 className="m-0 whitespace-pre-line text-title leading-[1.4]">
              {t(`onboarding.vision.${n}.title`)}
            </h1>
            <p className="m-0 text-list leading-relaxed text-ink-muted">{t(`onboarding.vision.${n}.body`)}</p>
          </section>
          );
        })}
      </div>
      <div className="flex flex-col gap-3">
        <div role="group" aria-label={t('onboarding.vision.position', { index: index + 1, total: CARDS.length })} className="flex justify-center gap-1.5">
          {CARDS.map((n, i) => (
            <span key={n} className={`h-1.5 rounded-[3px] transition-[width] ${i === index ? 'w-[18px] bg-ink' : 'w-1.5 bg-line'}`} />
          ))}
        </div>
        <button
          type="button"
          onClick={() => (last ? onDone() : goTo(index + 1))}
          className="h-12 rounded-full border-0 bg-brand font-[inherit] text-body font-bold text-on-brand"
        >
          {t(last ? 'onboarding.vision.start' : 'onboarding.vision.next')}
        </button>
      </div>
    </div>
  );
}
