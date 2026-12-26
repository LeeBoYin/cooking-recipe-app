import { spaceBetween } from '@zhusha/core';
import { useEffect, useState } from 'react';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { vibrate } from '../../ui/vibrate.ts';
import { Icon } from '../shell/Icon.tsx';
import { Confetti } from './Celebrate.tsx';
import { momentSentence, type CookMoment } from './moment.ts';

// 專屬慶祝畫面（17 第八節）：停在這裡，按「我做到了！」才回動態。
// 想做做到了與接著朋友做是翻面（想做的縮圖或朋友那筆的代表照，翻成這次的照片）；第二次做是兩張並排。
// 左邊（或翻面前）的圖載好了再開始動，最多等 1.5 秒；翻面（或第二張出現）那一下震動
const START_DELAY_MS = 400;
const WAIT_IMAGE_MS = 1500;
// 翻面動畫（600ms）結束後，卡片可以再點著翻來翻去
const FLIP_MS = 600;

export function Moment({ moment, cookedOn, photo, onDone, onInvite }: { moment: CookMoment; cookedOn: string; photo: string; onDone: () => void; onInvite?: () => void }) {
  const thumbUrl = moment.kind === 'wish_done' ? moment.thumb_url : null;
  const path = thumbUrl ? null : moment.thumb_path;
  const urls = usePhotoUrls(path ? [path] : []);
  const before = thumbUrl ?? (path ? urls.data?.[path] : undefined);
  const hasBefore = Boolean(thumbUrl ?? path);

  const [loaded, setLoaded] = useState(!hasBefore);
  const [turned, setTurned] = useState(false);
  // 自動翻面結束後才能點；點了翻回想做的縮圖，再點翻回這次的照片
  const [canFlip, setCanFlip] = useState(false);
  const [showBefore, setShowBefore] = useState(false);
  // 圖壞掉（網址的縮圖過期、檔案不見了）就當沒有圖，不露出破圖
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (loaded) return;
    const id = window.setTimeout(() => setLoaded(true), WAIT_IMAGE_MS);
    return () => window.clearTimeout(id);
  }, [loaded]);
  useEffect(() => {
    if (!loaded) return;
    const id = window.setTimeout(() => {
      setTurned(true);
      vibrate([30, 60, 30, 60, 80]);
    }, START_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [loaded]);

  useEffect(() => {
    if (!turned) return;
    // 減少動態時不翻面，也就不能點
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setTimeout(() => setCanFlip(true), FLIP_MS);
    return () => window.clearTimeout(id);
  }, [turned]);

  const source = moment.kind === 'wish_done' ? moment.source : null;
  const beforeImage = before && !failed ? (
    <img
      src={before}
      alt=""
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={() => {
        setFailed(true);
        setLoaded(true);
      }}
      className="size-full object-cover"
    />
  ) : (
    <span className="grid size-full place-items-center bg-surface-2 text-ink-muted">
      {(failed || !hasBefore) && <Icon name={moment.kind === 'wish_done' ? 'bulb' : 'camera'} size={40} />}
    </span>
  );
  const afterImage = <img src={photo} alt={t('record.moment.thisPhoto')} className="size-full object-cover" />;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="moment-sentence"
      className="fixed inset-0 z-50 flex flex-col bg-bg px-4 pt-[env(safe-area-inset-top)] pb-[calc(env(safe-area-inset-bottom)+16px)]"
    >
      <Confetti loop />
      <div className="flex min-h-0 flex-[2] flex-col items-center justify-end pb-6">
        {moment.kind === 'wish_done' || moment.kind === 'continued' ? (
          <div className="relative size-[200px] [perspective:800px]">
            <div className={`moment-flip ${turned && !showBefore ? 'moment-flipped' : ''}`}>
              <div aria-hidden className="moment-face overflow-hidden rounded-[16px]">{beforeImage}</div>
              <div className="moment-face moment-back overflow-hidden rounded-[16px]">{afterImage}</div>
            </div>
            {canFlip && (
              <button
                type="button"
                aria-label={t('record.moment.flip')}
                onClick={() => setShowBefore((v) => !v)}
                className="absolute inset-0 cursor-pointer rounded-[16px] bg-transparent p-0"
              />
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center gap-3">
            <div className="size-[min(140px,40vw)] shrink-0 overflow-hidden rounded-[16px]">{beforeImage}</div>
            <div className={`moment-second size-[min(152px,43vw)] shrink-0 overflow-hidden rounded-[16px] ${turned ? 'moment-second-in' : ''}`}>
              {afterImage}
            </div>
          </div>
        )}
      </div>
      <div className="flex-[1.4] text-center">
        <p id="moment-sentence" className="m-0 text-bar font-bold">{momentSentence(moment, cookedOn)}</p>
        {source && (
          <p className="m-0 mt-2 text-body text-ink-muted">
            {source.kind === 'wish' ? (
              t('record.moment.withFriend', { name: source.name })
            ) : (
              <>
                {t('record.moment.fromCookBefore', { name: source.name })}
                {spaceBetween(t('record.moment.fromCookBefore', { name: source.name }), source.title)}
                <b>{source.title}</b>
                {spaceBetween(source.title, t('record.moment.fromCookAfter'))}
                {t('record.moment.fromCookAfter')}
              </>
            )}
          </p>
        )}
      </div>
      <Button className="relative w-full" onClick={onDone}>{t('record.moment.done')}</Button>
      {/* 第一篇朋友看得到的紀錄（同 Celebrate 的 onInvite） */}
      {onInvite && <Button variant="text" className="relative mt-1" onClick={onInvite}>{t('record.celebrate.inviteButton')}</Button>}
    </div>
  );
}
