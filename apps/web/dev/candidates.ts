// 試色頁要比較的參數。選定之後寫進 src/photos/filter.ts 的 CORRECTION 與 STYLES。
import { CORRECTION, STYLES, type CorrectionParams, type StyleParams } from '../src/photos/filter.ts';

export type StyleFilter = keyof typeof STYLES;
type Candidate<T> = { name: string; note: string; params: T };

export const CORRECTIONS: Candidate<CorrectionParams>[] = [
  { name: 'A', note: '標準（暫定）', params: CORRECTION },
  { name: 'B', note: '保守：多留現場的光', params: { ...CORRECTION, whiteBalance: 0.6, maxCool: 0.22, maxTint: 0.12, maxExposure: 1.6, shadowLift: 0.4 } },
  { name: 'C', note: '積極：白就要白', params: { ...CORRECTION, whiteBalance: 0.95, maxCool: 0.45, maxTint: 0.26, maxExposure: 2.6, shadowLift: 0.8 } },
];

export const STYLE_CANDIDATES: Record<StyleFilter, Candidate<StyleParams>[]> = {
  bright: [
    { name: 'A', note: '乾淨變亮（暫定）', params: STYLES.bright },
    { name: 'B', note: '更亮、柔和', params: { brightness: 0.48, contrast: -0.1, warmth: 0, saturation: 1.04 } },
    { name: 'C', note: '亮、對比清楚', params: { brightness: 0.34, contrast: 0.22, warmth: 0.01, saturation: 1.08 } },
  ],
  fresh: [
    { name: 'A', note: '微冷、青菜鮮綠（暫定）', params: STYLES.fresh },
    { name: 'B', note: '偏冷、淡雅', params: { brightness: 0.26, contrast: -0.12, warmth: -0.09, fade: 0.03, saturation: 0.96 } },
    { name: 'C', note: '微綠、透亮', params: { brightness: 0.24, contrast: 0.08, warmth: -0.04, tint: -0.04, saturation: 1.14 } },
  ],
  warm: [
    { name: 'A', note: '微暖（暫定）', params: STYLES.warm },
    { name: 'B', note: '像傍晚的燈光', params: { brightness: 0.04, contrast: 0.05, warmth: 0.17, saturation: 1.04 } },
    { name: 'C', note: '暖、有一點底片感', params: { brightness: 0.1, contrast: 0, warmth: 0.12, tint: 0.03, fade: 0.05, saturation: 0.98 } },
  ],
  rich: [
    { name: 'A', note: '對比與飽和都加（暫定）', params: STYLES.rich },
    { name: 'B', note: '重對比、顏色少加', params: { brightness: -0.08, contrast: 0.45, warmth: 0.02, saturation: 1.06 } },
    { name: 'C', note: '顏色濃、對比少加', params: { brightness: 0, contrast: 0.16, warmth: 0.04, saturation: 1.3 } },
  ],
};
