import type { ReactNode } from 'react';

// Landing Page 手繪線條插畫：沿用 App 既有插畫風格（illustrations/index.tsx）——
// 線寬 2.4、圓頭圓角、不填色、主線條用 ink-muted、每張只點綴一個 brand 火苗橘重點。
// 每條路徑帶 pathLength={1}，讓 CSS Scroll-Driven Animations 直接用 stroke-dashoffset 柔和描線。
type ArtProps = { className?: string };

const ink = { stroke: 'var(--c-ink-muted)', pathLength: 1 };
const brand = { stroke: 'var(--c-brand)', pathLength: 1 };

function LineArt({ viewBox, className, children }: { viewBox: string; className?: string; children: ReactNode }) {
  return (
    <svg
      viewBox={viewBox}
      aria-hidden="true"
      focusable="false"
      className={className}
      fill="none"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

// 圖卡同款橘色手繪波浪底線（intro-cards/gen.mjs）
export function HandUnderline({ className = 'w-44', hero = false }: { className?: string; hero?: boolean }) {
  return (
    <svg
      viewBox="0 0 480 24"
      aria-hidden="true"
      focusable="false"
      className={`block h-3.5 ${hero ? 'landing-hero-draw' : 'landing-underline'} ${className}`}
      fill="none"
    >
      <path
        d="M6 15 C 70 5, 120 20, 190 11 S 320 5, 380 13 S 450 18, 474 8"
        stroke="var(--c-brand)"
        strokeWidth={7}
        strokeLinecap="round"
        pathLength={1}
      />
    </svg>
  );
}

// 章節之間輕柔的垂直手繪引導線，隨捲動慢慢往下畫
export function FlowingThread({ flip = false }: { flip?: boolean }) {
  return (
    <div data-reveal="" className="landing-thread flex justify-center py-1" aria-hidden="true">
      <svg viewBox="0 0 48 84" className="h-12 w-9" fill="none" strokeLinecap="round">
        <path
          d={flip ? 'M24 4 C 14 26, 36 52, 24 80' : 'M24 4 C 34 26, 12 52, 24 80'}
          stroke="var(--c-line)"
          strokeWidth={2}
          pathLength={1}
        />
      </svg>
    </div>
  );
}

// 幕一「有些菜，只想給對的人看。」：一桌家常菜——熱騰騰的碗、菜盤、筷子與小火苗愛心
export function TableDishesArt({ className = 'w-44' }: ArtProps) {
  return (
    <LineArt viewBox="0 0 180 116" className={`landing-hero-draw ${className}`}>
      {/* 餐桌線 */}
      <path {...ink} d="M16 98 c48 2 100 -2 148 1" />
      {/* 左邊的菜盤與筷子 */}
      <path {...ink} d="M30 82 c0 -12 18 -20 38 -20 c20 0 38 8 38 20 c0 10 -18 16 -38 16 c-20 0 -38 -6 -38 -16 z" />
      <path {...ink} d="M46 80 c6 -6 14 -8 22 -4 c7 -5 16 -3 20 4" />
      <path {...ink} d="M22 64 l34 -12 M26 70 l34 -10" />
      {/* 右邊熱騰騰的碗 */}
      <path {...ink} d="M114 68 c10 -1 34 1 44 0 c0 16 -8 28 -22 29 c-14 0 -22 -12 -22 -29 z" />
      <path {...ink} d="M118 68 c4 -8 12 -10 18 -6 c7 -5 16 -2 19 6" />
      <path {...ink} d="M128 52 c-3 -5 3 -8 0 -13 M140 50 c-3 -5 3 -8 0 -13" />
      {/* 品牌色重點：漂在兩人餐桌上的小愛心 */}
      <path {...brand} d="M96 30 c-4 -6 -13 -4 -12 4 c1 7 12 12 12 12 c0 0 11 -5 12 -12 c1 -8 -8 -10 -12 -4 z" />
    </LineArt>
  );
}

// 幕二「一般的社群，有點太大了。／我身邊有幾個很會做菜的朋友。」：兩道朋友的拿手菜＋柔和香氣
export function FriendsCookArt({ className = 'w-44' }: ArtProps) {
  return (
    <LineArt viewBox="0 0 180 112" className={`landing-draw ${className}`}>
      <path {...ink} d="M20 96 c46 2 94 -1 140 1" />
      {/* 左碗 */}
      <path {...ink} d="M32 64 c14 -1 38 1 50 0 c0 18 -9 30 -25 31 c-16 0 -26 -12 -25 -31 z" />
      <path {...ink} d="M36 64 c4 -9 13 -12 21 -7 c8 -6 19 -3 22 7" />
      {/* 右鍋（帶把手的小鑄鐵鍋／湯鍋） */}
      <path {...ink} d="M104 66 c12 -1 36 1 46 0 c1 16 -5 28 -23 29 c-18 0 -24 -12 -23 -29 z" />
      <path {...ink} d="M97 70 c3 0 6 0 7 0 M150 70 c3 0 6 0 7 0" />
      <path {...ink} d="M108 66 c6 -10 18 -12 26 -7 c7 -4 14 0 14 7" />
      {/* 熱氣 */}
      <path {...ink} d="M50 48 c-3 -5 3 -8 0 -14 M64 46 c-3 -5 3 -8 0 -14" />
      {/* 品牌色重點：從拿手菜飄起的火苗橘香氣圈 */}
      <path {...brand} d="M124 46 c-4 -7 5 -11 1 -18 c-2 -4 1 -7 4 -9 M136 48 c-3 -6 4 -9 1 -15" />
    </LineArt>
  );
}

// 幕三「我想要的，其實很小。」：幾個朋友碰杯的小圈子
export function SmallCircleArt({ className = 'w-44' }: ArtProps) {
  return (
    <LineArt viewBox="0 0 180 112" className={`landing-draw ${className}`}>
      {/* 左杯 */}
      <path {...ink} d="M36 42 c10 -1 26 0 34 0 c1 12 1 28 -2 38 c-3 8 -10 10 -16 10 c-6 0 -12 -2 -15 -10 c-3 -10 -2 -26 -1 -38 z" />
      <path {...ink} d="M70 52 c10 -2 14 6 12 12 c-2 6 -8 8 -13 7" />
      {/* 右杯 */}
      <path {...ink} d="M110 42 c10 -1 26 0 34 0 c1 12 1 28 -2 38 c-3 8 -10 10 -16 10 c-6 0 -12 -2 -15 -10 c-3 -10 -2 -26 -1 -38 z" />
      <path {...ink} d="M110 52 c-10 -2 -14 6 -12 12 c2 6 8 8 13 7" />
      {/* 桌面 */}
      <path {...ink} d="M22 102 c44 2 92 -1 136 1" />
      {/* 品牌色重點：碰杯之間的小火花 */}
      <path {...brand} d="M90 28 l0 -12 M78 32 l-6 -9 M102 32 l6 -9" />
    </LineArt>
  );
}

// 幕四「備料的照片，也想好好放著。」：砧板、切好的蔥段、調味罐、煮到一半的小鍋與火苗
export function PrepBoardArt({ className = 'w-48' }: ArtProps) {
  return (
    <LineArt viewBox="0 0 200 116" className={`landing-draw ${className}`}>
      {/* 砧板 */}
      <path {...ink} d="M18 66 c24 -1 60 1 82 -1 c5 0 8 4 8 8 l0 18 c0 5 -4 8 -8 8 c-24 1 -58 -1 -82 1 c-5 0 -8 -4 -8 -8 l0 -18 c0 -5 4 -8 8 -8 z" />
      <circle {...ink} cx={24} cy={83} r={3.5} />
      {/* 切好的蔥段 */}
      <path {...ink} d="M44 78 l12 0 M46 86 l11 -2 M64 76 l10 4 M66 86 l11 0 M84 78 l10 -2 M85 87 l9 2" />
      {/* 排整齊的小調味罐 */}
      <path {...ink} d="M42 36 c5 -1 12 0 16 0 l1 20 c-6 1 -12 0 -18 0 z M46 30 l8 0 l0 6 l-8 0 z" />
      <path {...ink} d="M68 40 c5 -1 11 0 15 0 l1 16 c-5 1 -11 0 -17 0 z M72 34 l7 0 l0 6 l-7 0 z" />
      {/* 煮到一半的鍋子 */}
      <path {...ink} d="M126 56 c14 -1 38 1 50 0 c1 16 -4 26 -25 27 c-20 0 -26 -10 -25 -27 z" />
      <path {...ink} d="M176 62 l14 -4" />
      <path {...ink} d="M140 44 c-3 -5 3 -8 0 -13 M154 42 c-3 -5 3 -8 0 -13" />
      {/* 品牌色重點：鍋底溫柔的小火苗 */}
      <path {...brand} d="M151 104 c-6 0 -9 -6 -7 -12 c1 -4 4 -6 7 -11 c3 5 6 7 7 11 c2 6 -1 12 -7 12 z" />
    </LineArt>
  );
}

// 幕五「按讚看過，就忘了。」：疊著的紀錄卡＋熱騰騰的碗＋標星
export function SavedNotesArt({ className = 'w-44' }: ArtProps) {
  return (
    <LineArt viewBox="0 0 160 112" className={`landing-draw ${className}`}>
      <path {...ink} d="M30 30 c22 -3 44 -2 64 -4 c3 20 4 44 6 62 c-20 3 -42 3 -63 5 c-3 -20 -4 -44 -7 -63 z" />
      <path {...ink} d="M46 24 c22 -1 46 1 66 -1 c1 22 -1 46 1 64 c-22 1 -44 -1 -66 1 c-1 -22 1 -44 -1 -64 z" />
      <path {...ink} d="M58 62 c10 -1 30 1 38 0 c0 12 -7 19 -19 20 c-12 0 -19 -8 -19 -20 z M62 62 c3 -6 9 -8 14 -4 c5 -4 13 -2 16 4" />
      <path {...ink} d="M72 48 c-3 -4 3 -6 0 -10 M84 48 c-3 -4 3 -6 0 -10" />
      <path {...brand} d="M126 22 l4 9 l10 1 l-7 7 l2 10 l-9 -5 l-9 5 l2 -10 l-7 -7 l10 -1 z" />
    </LineArt>
  );
}

// 幕六「一邊做，一邊變得更會。」：兩碗飯傳下去，第三碗變成自己的版本
export function CookTogetherArt({ className = 'w-48' }: ArtProps) {
  return (
    <LineArt viewBox="0 0 168 110" className={`landing-draw ${className}`}>
      <path {...ink} d="M16 60 c8 -1 24 1 30 0 c0 11 -6 17 -15 17 c-9 0 -15 -6 -15 -17 z M68 60 c8 -1 24 1 30 0 c0 11 -6 17 -15 17 c-9 0 -15 -6 -15 -17 z" />
      <path {...brand} d="M120 60 c8 -1 24 1 30 0 c0 11 -6 17 -15 17 c-9 0 -15 -6 -15 -17 z M130 52 c-3 -4 3 -6 0 -10 M140 52 c-3 -4 3 -6 0 -10" />
      <path {...ink} d="M36 46 c6 -14 20 -14 28 -2 M88 46 c6 -14 20 -14 28 -2 M60 40 l4 4 l-5 3 M112 40 l4 4 l-5 3" />
      <path {...ink} d="M12 90 c48 2 96 -1 144 1" />
    </LineArt>
  );
}
