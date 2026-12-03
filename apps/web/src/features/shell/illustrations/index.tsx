import type { ReactNode } from 'react';

// 空畫面的插圖（12 第四節、17）：手繪感線條，線寬 2.4、圓頭圓角、不填色；
// 主線條用 ink-muted，每張只有一個品牌色重點。顏色用 CSS 變數，深色模式自動跟著變。
// 旁邊都有文字說明，所以對讀屏隱藏。
export type IllustrationProps = { className?: string };

const ink = { stroke: 'var(--c-ink-muted)' };
const brand = { stroke: 'var(--c-brand)' };

function Art({ viewBox, className, children }: { viewBox: string; className?: string; children: ReactNode }) {
  return (
    <svg
      viewBox={viewBox}
      aria-hidden="true"
      focusable="false"
      className={className ?? 'w-36'}
      fill="none"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

// 動態：兩碗飯並排＋愛心
export function FeedIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="42 42 156 96" className={className}>
      <path {...ink} d="M62 92 c14 -1 40 1 52 0 c0 18 -10 30 -26 31 c-16 0 -27 -12 -26 -31 z M126 92 c14 -1 40 1 52 0 c0 18 -10 30 -26 31 c-16 0 -27 -12 -26 -31 z" />
      <path {...ink} d="M66 92 c4 -9 14 -12 22 -7 c8 -6 20 -3 23 7 M130 92 c4 -9 14 -12 22 -7 c8 -6 20 -3 23 7" />
      <path {...ink} d="M50 128 c40 2 100 -1 140 1" />
      <path {...brand} d="M120 52 c-4 -6 -14 -4 -13 4 c1 7 13 13 13 13 c0 0 12 -6 13 -13 c1 -8 -9 -10 -13 -4 z" />
    </Art>
  );
}

// 通知：鈴鐺＋圓點
export function BellIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="300 44 80 94" className={className ?? 'w-24'}>
      <path {...ink} d="M318 112 c-1 -12 0 -34 6 -42 c8 -11 26 -11 33 0 c6 9 5 30 5 42 c4 3 7 6 8 9 c-22 1 -44 1 -60 0 c1 -3 4 -6 8 -9 z" />
      <path {...ink} d="M333 128 c3 7 13 7 16 0 M340 60 c0 -4 1 -7 1 -8" />
      <circle cx={364} cy={64} r={6} fill="var(--c-brand)" stroke="none" />
    </Art>
  );
}

// 想做：食譜筆記＋燈泡
export function WishIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="502 40 112 96" className={className}>
      <path {...ink} d="M512 66 c18 -2 40 1 54 -1 c1 20 -1 44 1 62 c-16 2 -38 -1 -55 1 c-1 -20 1 -42 0 -62 z M524 84 c10 0 22 1 30 0 M524 98 c8 0 16 1 22 0 M524 112 c10 0 18 0 24 0" />
      <path {...brand} d="M588 48 c9 -2 17 6 15 15 c-1 6 -6 8 -7 13 l-10 0 c-1 -5 -7 -8 -7 -14 c-1 -7 3 -13 9 -14 z M583 82 l11 0" />
    </Art>
  );
}

// 我的菜：空盤子＋筷子＋小火花
export function PlateIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="50 230 148 90" className={className}>
      <path {...ink} d="M120 280 m-46 0 c0 -18 20 -30 46 -30 c26 0 46 12 46 30 c0 18 -20 30 -46 30 c-26 0 -46 -12 -46 -30 z M92 280 c0 -9 12 -15 28 -15 c16 0 28 6 28 15 c0 9 -12 15 -28 15 c-16 0 -28 -6 -28 -15 z" />
      <path {...ink} d="M178 236 c-2 20 -4 50 -6 76 M188 238 c-2 20 -4 48 -6 74" />
      <path {...brand} strokeWidth={2} d="M58 246 l4 -8 l4 8 l-8 0 z" />
    </Art>
  );
}

// 草稿：摺角的紙＋鉛筆（筆尖是品牌色）
export function DraftIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="298 224 112 112" className={className ?? 'w-28'}>
      <path {...ink} d="M308 232 c18 -1 34 1 46 0 l14 14 c1 20 -1 48 1 68 c-20 1 -42 -1 -61 1 c-1 -26 1 -56 0 -83 z M354 232 c0 5 -1 10 0 14 c4 1 9 0 14 0" />
      <path {...ink} d="M320 262 c10 0 22 1 34 0 M320 276 c8 0 18 1 26 0" />
      <path {...ink} d="M352 314 l40 -48 l10 8 l-40 48 l-14 5 z" />
      <path {...brand} d="M352 314 l-4 13 l14 -5" />
    </Art>
  );
}

// 好友清單：兩個杯子碰杯＋火花
export function FriendsIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="480 216 156 108" className={className}>
      <path {...ink} d="M500 252 c10 -1 26 0 34 0 c1 12 1 28 -2 38 c-3 8 -10 10 -16 10 c-6 0 -12 -2 -15 -10 c-3 -10 -2 -26 -1 -38 z M534 262 c10 -2 14 6 12 12 c-2 6 -8 8 -13 7" />
      <path {...ink} d="M586 252 c10 -1 26 0 34 0 c1 12 1 28 -2 38 c-3 8 -10 10 -16 10 c-6 0 -12 -2 -15 -10 c-3 -10 -2 -26 -1 -38 z M586 262 c-10 -2 -14 6 -12 12 c2 6 8 8 13 7" />
      <path {...ink} d="M490 318 c40 2 100 -1 140 1" />
      <path {...brand} d="M560 236 l0 -12 M548 240 l-6 -9 M572 240 l6 -9" />
    </Art>
  );
}
