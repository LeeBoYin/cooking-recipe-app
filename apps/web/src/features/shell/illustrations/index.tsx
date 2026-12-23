import type { ReactNode } from 'react';
import { MONTH_ARTS, MONTH_VIEWBOX } from './months.ts';

// 空畫面的插圖（12 第四節、17）：手繪感線條，線寬 2.4、圓頭圓角、不填色；
// 主線條用 ink-muted，每張只有一個品牌色重點。顏色用 CSS 變數，深色模式自動跟著變。
// 旁邊都有文字說明，所以對讀屏隱藏。
export type IllustrationProps = { className?: string };

const ink = { stroke: 'var(--c-ink-muted)' };
const brand = { stroke: 'var(--c-brand)' };

function Art({ viewBox, className, strokeWidth = 2.4, children }: { viewBox: string; className?: string; strokeWidth?: number; children: ReactNode }) {
  return (
    <svg
      viewBox={viewBox}
      aria-hidden="true"
      focusable="false"
      className={className ?? 'w-36'}
      fill="none"
      strokeWidth={strokeWidth}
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

// 朋友的頁面・做過的：蓋著鍋蓋、還沒開火的鍋子（爐口的小火苗）
export function PotIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="18 22 104 86" className={className ?? 'w-28'}>
      <path {...ink} d="M36 46 c22 -1 46 1 68 0 c0 12 1 24 -3 32 c-4 7 -10 8 -16 8 c-10 0 -22 1 -32 0 c-7 0 -12 -2 -15 -9 c-3 -8 -2 -20 -2 -31 z" />
      <path {...ink} d="M36 54 c-7 -2 -13 0 -12 5 c1 4 6 5 12 4 M104 54 c7 -2 13 0 12 5 c-1 4 -6 5 -12 4" />
      <path {...ink} d="M32 45 c14 -14 62 -15 76 0 M64 33 c0 -7 12 -8 12 -1" />
      <path {...ink} d="M44 100 c16 1 36 -1 52 0 M48 100 c-1 -3 0 -5 1 -7 M92 100 c1 -3 0 -5 -1 -7" />
      <path {...brand} d="M70 89 c5 4 6 8 0 9 c-6 -1 -5 -5 0 -9 z" />
    </Art>
  );
}

// 朋友的頁面・想做：冰箱上一張空白便條（磁鐵）
export function FridgeNoteIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="24 2 92 106" className={className ?? 'w-24'}>
      <path {...ink} d="M30 104 c-1 -30 1 -66 0 -92 c0 -4 3 -6 7 -6 c22 -1 46 1 66 0 c5 0 7 3 7 7 c-1 28 1 62 0 91" />
      <path {...ink} d="M41 28 c0 10 1 22 0 32" />
      <path {...ink} d="M58 36 c14 -2 28 1 40 -1 c1 14 -1 28 1 40 l-10 11 c-10 -1 -21 1 -31 0 c1 -17 -1 -33 0 -50 z M99 75 c-4 1 -8 -1 -11 1 c1 4 -1 7 0 10" />
      <circle cx={78} cy={36} r={7} fill="var(--c-brand)" stroke="none" />
    </Art>
  );
}

// 我們之間：兩支湯匙從兩邊伸向同一個空盤（盤中的小火花）
export function SpoonsIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="6 10 148 84" className={className}>
      <path {...ink} d="M46 72 c0 -10 15 -17 34 -17 c20 0 34 7 34 17 c0 10 -15 17 -34 17 c-19 0 -34 -7 -34 -17 z M62 72 c0 -5 8 -8 18 -8 c11 0 18 3 18 8 c0 5 -8 8 -18 8 c-10 0 -18 -3 -18 -8 z" />
      <path {...ink} d="M12 16 c9 7 20 17 30 27 M42 43 c3 -4 11 -1 15 5 c4 6 2 11 -4 10 c-7 -1 -14 -8 -11 -15 z" />
      <path {...ink} d="M148 16 c-9 7 -20 17 -30 27 M118 43 c-3 -4 -11 -1 -15 5 c-4 6 -2 11 4 10 c7 -1 14 -8 11 -15 z" />
      <path {...brand} d="M80 46 l0 -11 M69 48 l-6 -8 M91 48 l6 -8" />
    </Art>
  );
}

// 空的想做清單：幾張疊起來的空白卡片（夾子）
export function CardsIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="20 2 100 98" className={className ?? 'w-24'}>
      <path {...ink} d="M37 29 c-4 1 -8 1 -11 2 c2 20 3 45 6 63 c4 0 6 -1 9 -1" />
      <path {...ink} d="M45 23 c-3 0 -6 0 -8 1 c1 23 2 46 4 68" />
      <path {...ink} d="M45 22 c22 1 46 -2 66 -1 c1 22 -1 48 1 72 c-22 1 -46 -1 -66 1 c-1 -24 1 -50 -1 -72 z" />
      <path {...brand} d="M70 36 c0 -6 0 -18 0 -20 c0 -9 16 -9 16 0 l0 26 c0 6 -10 6 -10 0 l0 -23" />
    </Art>
  );
}

// 看不到了（貼文、紀錄、朋友頁共用）：蓋著餐罩的空盤（餐罩的把手）
export function ClocheIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="18 18 114 84" className={className ?? 'w-28'}>
      <path {...ink} d="M32 82 c0 -28 19 -48 43 -48 c25 0 43 20 43 48" />
      <path {...ink} d="M24 83 c32 -2 70 1 102 0 M28 84 c6 9 18 12 47 12 c30 0 41 -3 47 -12" />
      <path {...ink} d="M45 70 c2 -10 8 -18 17 -22" />
      <path {...brand} d="M68 33 c-4 -12 18 -13 14 0" />
    </Art>
  );
}

// 一個腳印：腳掌加三個腳趾
const FOOT = 'M0 -6 c6 0 8 6 6 11 c-2 4 -2 7 -3 10 c-1 4 -7 4 -7 0 c0 -4 -3 -8 -3 -12 c0 -5 2 -9 7 -9 z M-5 -12 h0.1 M0 -14 h0.1 M5 -12 h0.1';

// 料理足跡的區間沒有紀錄：一串小腳印（最後一個腳印）
export function FootprintsIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="6 4 148 94" className={className}>
      <path {...ink} d={FOOT} transform="translate(24 80) rotate(52)" />
      <path {...ink} d={FOOT} transform="translate(56 78) rotate(70)" />
      <path {...ink} d={FOOT} transform="translate(80 52) rotate(32)" />
      <path {...ink} d={FOOT} transform="translate(114 48) rotate(66)" />
      <path {...brand} d={FOOT} transform="translate(136 24) rotate(38)" />
    </Art>
  );
}

// 歡迎卡 1：朋友真的做過的菜（桌上的菜、碗、旁邊的人頭像、品牌色的書籤）
export function WelcomeFriendsIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="0 0 160 110" className={className ?? 'w-[60%]'}>
      <path {...ink} d="M30 18 c26 -1 58 1 86 -1 c1 24 -1 52 1 76 c-28 1 -58 -1 -87 1 c-1 -24 1 -52 0 -76 z" />
      <path {...ink} d="M46 66 c10 -1 34 1 42 0 c0 14 -8 22 -21 23 c-13 0 -21 -9 -21 -23 z M50 66 c3 -7 10 -9 16 -5 c6 -5 15 -2 18 5" />
      <path {...ink} d="M60 52 c-3 -4 3 -6 0 -11 M72 52 c-3 -4 3 -6 0 -11" />
      <circle {...ink} cx={132} cy={34} r={9} />
      <path {...ink} d="M118 60 c2 -10 26 -10 28 0" />
      <path {...brand} d="M100 16 l0 22 l7 -6 l7 6 l0 -22" />
    </Art>
  );
}

// 歡迎卡 2：每做一次，就記一筆（疊著的紀錄卡、熱騰騰的碗、品牌色的星星）
export function WelcomeRecordIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="0 0 160 110" className={className ?? 'w-[60%]'}>
      <path {...ink} d="M34 30 c22 -3 44 -2 64 -4 c3 20 4 44 6 62 c-20 3 -42 3 -63 5 c-3 -20 -4 -44 -7 -63 z" />
      <path {...ink} d="M50 24 c22 -1 46 1 66 -1 c1 22 -1 46 1 64 c-22 1 -44 -1 -66 1 c-1 -22 1 -44 -1 -64 z" />
      <path {...ink} d="M62 62 c10 -1 30 1 38 0 c0 12 -7 19 -19 20 c-12 0 -19 -8 -19 -20 z M66 62 c3 -6 9 -8 14 -4 c5 -4 13 -2 16 4" />
      <path {...ink} d="M76 48 c-3 -4 3 -6 0 -10 M88 48 c-3 -4 3 -6 0 -10" />
      <path {...brand} d="M128 22 l4 9 l10 1 l-7 7 l2 10 l-9 -5 l-9 5 l2 -10 l-7 -7 l10 -1 z" />
    </Art>
  );
}

// 歡迎卡 3：接著朋友的版本做（兩碗飯傳下去，第三碗是自己的版本）
export function WelcomeLineageIllustration({ className }: IllustrationProps) {
  return (
    <Art viewBox="0 0 160 110" className={className ?? 'w-[60%]'}>
      <path {...ink} d="M14 60 c8 -1 24 1 30 0 c0 11 -6 17 -15 17 c-9 0 -15 -6 -15 -17 z M64 60 c8 -1 24 1 30 0 c0 11 -6 17 -15 17 c-9 0 -15 -6 -15 -17 z" />
      <path {...brand} d="M114 60 c8 -1 24 1 30 0 c0 11 -6 17 -15 17 c-9 0 -15 -6 -15 -17 z M124 52 c-3 -4 3 -6 0 -10 M134 52 c-3 -4 3 -6 0 -10" />
      <path {...ink} d="M34 46 c6 -14 20 -14 26 -2 M84 46 c6 -14 20 -14 26 -2 M56 40 l4 4 l-5 3 M106 40 l4 4 l-5 3" />
      <path {...ink} d="M10 90 c46 2 94 -1 140 1" />
    </Art>
  );
}

// 每個月的時節卡插圖：卡片頂端的橫幅，寬度跟著卡片（路徑資料在 months.ts）
// thumbnail：「所有月份」的縮圖，線條不跟著變細（主線條與品牌色 1.2px、細節 1px）
export function MonthIllustration({ month, className, thumbnail }: IllustrationProps & { month: number; thumbnail?: boolean }) {
  const art = MONTH_ARTS.find((a) => a.month === month);
  if (!art) return null;
  const fixed = thumbnail ? { vectorEffect: 'non-scaling-stroke' as const } : {};
  return (
    <Art viewBox={MONTH_VIEWBOX} className={className ?? 'w-full'} strokeWidth={thumbnail ? 1.2 : 2.2}>
      <path {...ink} {...fixed} d={art.ink} />
      <path {...ink} {...fixed} strokeWidth={thumbnail ? 1 : 1.8} d={art.detail} />
      <path {...brand} {...fixed} d={art.brand} />
    </Art>
  );
}
