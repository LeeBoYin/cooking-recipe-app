// 「拼一張」與「做成圖卡」的整頁畫布（17 第七節〈拼一張的畫布〉）：畫布、頂端列、右上角的分享、浮動按鈕。
import { useState, type ReactNode } from 'react';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { CollageCanvas, type Flash, type HitArea } from './CollageCanvas.tsx';
import { CollageControls, type LayoutOption, type Tool } from './CollageControls.tsx';
import { CollageTopBar } from './CollageTopBar.tsx';
import type { Rendered } from './CardParts.tsx';
import type { CardSize } from './model.ts';
import { shareImage, type ImageShareResult } from './shareImage.ts';
import { HOME, type View } from './view.ts';

/** 畫布上暫時的狀態：放大到哪、版型選項有沒有展開、浮出的字 */
export function useCollageUi() {
  const [view, setView] = useState<View>(HOME);
  const [choosing, setChoosing] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const show = (text: string, ms: number, sub?: string) => setFlash((prev) => ({ n: (prev?.n ?? 0) + 1, text, sub, ms }));
  return {
    view,
    setView,
    choosing,
    setChoosing,
    flash,
    setFlash,
    show,
    // 換版型、尺寸：回到原本大小，中央浮出名稱
    announce: (text: string, sub?: string) => {
      setView(HOME);
      show(text, 1000, sub);
    },
  };
}

export function CollageScreen<L extends string>({
  title,
  ui,
  size,
  shownSize,
  rendered,
  label,
  message,
  hits,
  share,
  controls,
  children,
}: {
  // 頂端列的頁名
  title: string;
  ui: ReturnType<typeof useCollageUi>;
  size: CardSize;
  // 目前看到的那張成品的尺寸（新的還在做時是上一張的）
  shownSize: CardSize | undefined;
  rendered: Rendered;
  // 成品的替代文字
  label: string;
  // 放在成品位置的訊息（沒有東西可做、讀不到）；有的話沒有分享
  message?: ReactNode;
  hits: HitArea[];
  share: { filename: string; onShared: (result: ImageShareResult) => void };
  // null：還沒有照片、或沒有東西可做，不放浮動按鈕
  controls: {
    layouts: LayoutOption<L>[];
    layout: L;
    onLayout: (layout: L) => void;
    onSize: (size: CardSize) => void;
    tools: Tool[];
    toggle?: ReactNode;
  } | null;
  // 底部面板與對話框
  children?: ReactNode;
}) {
  const failed =
    rendered.failed && message === undefined ? (
      <div className="flex flex-col items-center gap-2">
        <p role="alert" className="m-0 text-caption text-error">
          {t('card.failed')}
        </p>
        <Button variant="outline" onClick={rendered.retry}>
          {t('common.loadMoreRetry')}
        </Button>
      </div>
    ) : undefined;
  const shown = message ?? failed;
  return (
    <section className="fixed inset-0 overflow-hidden bg-surface-2">
      <CollageCanvas
        size={shownSize ?? size}
        image={rendered.url}
        label={label}
        busy={shown === undefined && (rendered.url === null || rendered.busy)}
        hits={shown === undefined ? hits : []}
        view={ui.view}
        onView={ui.setView}
        onBlank={() => ui.setChoosing(false)}
        flash={ui.flash}
        onFlashEnd={() => ui.setFlash(null)}
        message={shown}
      />
      <CollageTopBar
        title={title}
        zoomed={ui.view.scale > 1}
        right={message === undefined ? <ShareButton blob={rendered.blob} {...share} /> : undefined}
      />
      {controls && <CollageControls {...controls} size={size} choosing={ui.choosing} onChoosing={ui.setChoosing} />}
      {children}
    </section>
  );
}

function ShareButton({ blob, filename, onShared }: { blob: Blob | null; filename: string; onShared: (result: ImageShareResult) => void }) {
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
    <button
      type="button"
      aria-label={t('card.share')}
      disabled={!blob || sharing}
      onClick={() => void share()}
      className="pointer-events-auto flex size-11 shrink-0 items-center justify-center rounded-full border-0 bg-brand p-0 text-on-brand disabled:opacity-40"
    >
      <Icon name="share" />
    </button>
  );
}
