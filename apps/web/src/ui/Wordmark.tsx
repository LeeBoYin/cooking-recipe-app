import {
  WORDMARK_FLAME,
  WORDMARK_FLAME_TRANSFORM,
  WORDMARK_GLYPH,
  WORDMARK_GLYPH_STROKE,
  WORDMARK_GLYPH_TRANSFORM,
  WORDMARK_VIEWBOX,
} from './wordmarkPaths.ts';

// 字標「煮啥」：書法感的字（ink），「煮」最右下那點是 brand 的火苗（17 第三節）
export function Wordmark({ label, height = 28 }: { label: string; height?: number }) {
  return (
    <svg role="img" aria-label={label} viewBox={WORDMARK_VIEWBOX} height={height} width={(height * 81) / 32} className="text-ink">
      <path
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={WORDMARK_GLYPH_STROKE}
        strokeLinejoin="round"
        transform={WORDMARK_GLYPH_TRANSFORM}
        d={WORDMARK_GLYPH}
      />
      <path className="fill-brand" transform={WORDMARK_FLAME_TRANSFORM} d={WORDMARK_FLAME} />
    </svg>
  );
}
