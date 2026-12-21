// 試色頁要比較的參數。A 是選定的（src/photos/filter.ts 的 CORRECTION 與 STYLES），B、C 留著對照。
import { CORRECTION, STYLES, type CorrectionParams, type StyleParams } from '../src/photos/filter.ts';

export type StyleFilter = keyof typeof STYLES;
type Candidate<T> = { name: string; note: string; params: T };

export const CORRECTIONS: Candidate<CorrectionParams>[] = [
  { name: 'A', note: '標準（選定）', params: CORRECTION },
  { name: 'B', note: '保守：多留現場的光', params: { ...CORRECTION, whiteBalance: 0.6, maxCool: 0.22, maxTint: 0.12, maxExposure: 1.6, shadowLift: 0.4 } },
  { name: 'C', note: '積極：白就要白', params: { ...CORRECTION, whiteBalance: 0.95, maxCool: 0.45, maxTint: 0.26, maxExposure: 2.4, shadowLift: 0.8 } },
];

export const STYLE_CANDIDATES: Record<StyleFilter, Candidate<StyleParams>[]> = {
  bright: [
    { name: 'A', note: '乾淨變亮（選定）', params: STYLES.bright },
    { name: 'B', note: '最亮、柔和', params: { brightness: 0.7, contrast: -0.1, warmth: 0, fade: 0.02, saturation: 1.04 } },
    { name: 'C', note: '亮、立體', params: { brightness: 0.5, contrast: 0.4, warmth: 0.01, saturation: 1.12 } },
  ],
  fresh: [
    { name: 'A', note: '微冷、乾淨（選定）', params: STYLES.fresh },
    { name: 'B', note: '偏冷、淡雅', params: { brightness: 0.5, contrast: -0.2, warmth: -0.13, fade: 0.05, saturation: 0.85 } },
    { name: 'C', note: '青菜最綠', params: { brightness: 0.4, contrast: 0.15, warmth: -0.04, tint: -0.045, saturation: 1.25 } },
  ],
  warm: [
    { name: 'A', note: '微暖（選定）', params: STYLES.warm },
    { name: 'B', note: '像傍晚的燈光', params: { brightness: 0, contrast: 0.12, warmth: 0.27, saturation: 1.05 } },
    { name: 'C', note: '暖、有底片感', params: { brightness: 0.16, contrast: -0.1, warmth: 0.15, tint: 0.05, fade: 0.1, saturation: 0.9 } },
  ],
  rich: [
    { name: 'A', note: '對比與顏色都加（選定）', params: STYLES.rich },
    { name: 'B', note: '重對比、沉穩', params: { brightness: -0.18, contrast: 0.85, warmth: 0.02, saturation: 1.02 } },
    { name: 'C', note: '顏色最濃', params: { brightness: 0.02, contrast: 0.25, warmth: 0.05, saturation: 1.4 } },
  ],
};
