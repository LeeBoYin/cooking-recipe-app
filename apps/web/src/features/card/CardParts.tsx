// 「做成圖卡」的預覽、尺寸選擇、分享（17 畫面 9c）；尺寸記憶與重畫的部分「拼一張」也用。
import { useEffect, useState, type ReactNode } from 'react';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { useToast } from '../shell/Toast.tsx';
import { SIZE_KEY, readCardSize } from './cardSize.ts';
import { CARD_PIXELS, type CardSize } from './model.ts';
import { shareImage, type ImageShareResult } from './shareImage.ts';

// 尺寸記在手機
export function useCardSize(): [CardSize, (s: CardSize) => void] {
  const [size, set] = useState<CardSize>(readCardSize);
  return [
    size,
    (next) => {
      localStorage.setItem(SIZE_KEY, next);
      set(next);
    },
  ];
}

export interface Rendered {
  // 目前可以看、可以分享的成品；還沒做好是 null
  blob: Blob | null;
  url: string | null;
  // 預覽上那張（可能是上一版）
  shown: Blob | null;
  busy: boolean;
  failed: boolean;
  retry: () => void;
}

// key 一變就重畫；key 是 null 表示沒東西可畫。舊的成品留在預覽上直到新的做好，但不能分享
export function useRendered(key: string | null, draw: () => Promise<Blob>): Rendered {
  const [done, setDone] = useState<{ key: string; blob: Blob; url: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    setFailedKey(null);
    draw().then(
      (blob) => {
        if (!cancelled) setDone({ key, blob, url: URL.createObjectURL(blob) });
      },
      () => {
        if (!cancelled) setFailedKey(key);
      },
    );
    return () => {
      cancelled = true;
    };
    // draw 每次都是新的函式；要不要重畫只看 key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const url = done?.url;
  useEffect(() => (url ? () => URL.revokeObjectURL(url) : undefined), [url]);

  const current = done !== null && done.key === key;
  const failed = key !== null && failedKey === key;
  return {
    blob: current ? done.blob : null,
    url: key === null ? null : (done?.url ?? null),
    shown: key === null ? null : (done?.blob ?? null),
    busy: key !== null && !current && !failed,
    failed,
    retry: () => setAttempt((n) => n + 1),
  };
}

export function CardPreview({
  rendered,
  size,
  empty,
  art,
  label,
}: {
  rendered: Rendered;
  size: CardSize;
  empty?: string;
  /** 放在 empty 那句話上面的插圖 */
  art?: ReactNode;
  label: string;
}) {
  const { width, height } = CARD_PIXELS[size];
  return (
    <div className="-mx-4 flex justify-center bg-surface-2 px-8 py-5">
      <div
        aria-busy={rendered.busy}
        className="relative grid max-w-full place-items-center"
        style={{ width: `min(100%, calc(52dvh * ${width / height}))`, aspectRatio: `${width} / ${height}` }}
      >
        {empty !== undefined ? (
          <div className="flex flex-col items-center gap-3 text-center">
            {art}
            <p className="m-0 text-caption text-ink-muted">{empty}</p>
          </div>
        ) : rendered.failed ? (
          <div className="flex flex-col items-center gap-2">
            <p role="alert" className="m-0 text-caption text-error">{t('card.failed')}</p>
            <Button variant="outline" onClick={rendered.retry}>{t('common.loadMoreRetry')}</Button>
          </div>
        ) : (
          <>
            {rendered.url && <img src={rendered.url} alt={label} className="absolute inset-0 size-full" />}
            {rendered.busy && (
              <p role="status" className="absolute m-0 flex items-center gap-2 rounded-full bg-bg/85 px-4 py-2 text-caption text-ink">
                <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-solid border-line border-t-ink motion-reduce:animate-none" />
                {t('card.preparing')}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function SizeTabs({ value, onChange }: { value: CardSize; onChange: (s: CardSize) => void }) {
  return (
    <Tabs
      variant="segmented"
      label={t('card.size.label')}
      value={value}
      onChange={onChange}
      items={[
        { id: 'post', label: t('card.size.post') },
        { id: 'story', label: t('card.size.story') },
      ]}
    />
  );
}

export function ShareBar({ blob, filename, onShared }: { blob: Blob | null; filename: string; onShared: (result: ImageShareResult) => void }) {
  const toast = useToast();
  const [sharing, setSharing] = useState(false);
  const share = async () => {
    if (!blob) return;
    setSharing(true);
    try {
      const result = await shareImage(blob, filename);
      if (result === 'downloaded') toast(t('card.downloaded'));
      onShared(result);
    } finally {
      setSharing(false);
    }
  };
  return (
    <BottomActionBar
      primary={
        <Button disabled={!blob || sharing} onClick={() => void share()}>
          {t('card.share')}
        </Button>
      }
    />
  );
}
