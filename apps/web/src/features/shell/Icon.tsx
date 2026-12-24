// 圓頭線條圖示（24px、2px 線寬），M0 先佔位，之後和手繪版一次替換（17 第七節）。
const PATHS = {
  home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-6h4v6',
  ratioTall: 'M6 4.5h12v15H6z',
  ratioSquare: 'M5 5h14v14H5z',
  ratioWide: 'M4 6h16v12H4z',
  recipes: 'M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3V4zM9 9h6M9 13h6',
  plus: 'M12 5v14M5 12h14',
  kitchen: 'M4 10h16v3a6 6 0 01-6 6h-4a6 6 0 01-6-6v-3zM8 10V8a4 4 0 018 0v2M20 12h2',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
  // 編輯照片：調整滑桿（編輯、調色）、裁切框（裁切）、逆時針的圓形箭頭（重置，取自 Lucide）
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  crop: 'M7 3v14h14M3 7h14v14',
  rotateCcw: 'M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8M3 3v5h5',
  back: 'M15 5l-7 7 7 7',
  forward: 'M9 5l7 7-7 7',
  // 上一個、下一個（時節卡換月份）：有桿子，和返回的「‹」分得開
  arrowLeft: 'M20 12H4M10 6l-6 6 6 6',
  arrowRight: 'M4 12h16M14 6l6 6-6 6',
  calendar: 'M6 5h12a2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V7a2 2 0 012-2zM4 10h16M8 3v4M16 3v4',
  // gear、clock、bulb、batteryLow 取自 Lucide（ISC 授權，https://lucide.dev），線寬與其他圖示一致
  gear: 'M9.671 4.136a2.34 2.34 0 014.659 0 2.34 2.34 0 003.319 1.915 2.34 2.34 0 012.33 4.033 2.34 2.34 0 000 3.831 2.34 2.34 0 01-2.33 4.033 2.34 2.34 0 00-3.319 1.915 2.34 2.34 0 01-4.659 0 2.34 2.34 0 00-3.32-1.915 2.34 2.34 0 01-2.33-4.033 2.34 2.34 0 000-3.831A2.34 2.34 0 016.35 6.051a2.34 2.34 0 003.319-1.915M15 12a3 3 0 11-6 0 3 3 0 016 0z',
  clock: 'M22 12a10 10 0 11-20 0 10 10 0 0120 0zM12 6v6l4 2',
  bulb: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 006 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4',
  batteryLow: 'M22 14v-4M6 14v-4M4 6h12a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2z',
  // 新清單：三條線加一個加號
  listAdd: 'M4 6h12M4 12h12M4 18h7M18 14v7M14.5 17.5h7',
  // select、cart 取自 Lucide 的 circle-check、shopping-cart（ISC 授權）
  select: 'M22 12a10 10 0 11-20 0 10 10 0 0120 0zM9 12l2 2 4-4',
  cart: 'M8 22a1 1 0 100-2 1 1 0 000 2zM19 22a1 1 0 100-2 1 1 0 000 2zM2.05 2.05h2l2.66 12.42a2 2 0 002 1.58h9.78a2 2 0 001.95-1.57l1.65-7.43H5.12',
  share: 'M12 15V4M8 7.5L12 4l4 3.5M6 11H5v9h14v-9h-1',
  more: 'M4 9h16M10 15h10',
  // 拼貼：大小不一的四塊
  collage: 'M4 4h7v10H4zM14 4h6v6h-6zM4 17h7v3H4zM14 13h6v7h-6z',
  // 拼一張的版型（填色的縮小輪廓）：大小拼、日子、格子
  layoutMosaic: 'M3.75 3.75h9v16.5h-9zM15.75 3.75h4.5v6.75h-4.5zM15.75 13.5h4.5v6.75h-4.5z',
  // 紀錄圖卡的版型：一張、大圖在上、大圖在下；只有兩張時換成上下、左右各半
  cardSingle: 'M4.75 4.75h14.5v14.5h-14.5z',
  cardTop: 'M4.75 4.75h14.5v8h-14.5zM4.75 16.75h2.5v2.5h-2.5zM10.75 16.75h2.5v2.5h-2.5zM16.75 16.75h2.5v2.5h-2.5z',
  cardBottom: 'M4.75 4.75h2.5v2.5h-2.5zM10.75 4.75h2.5v2.5h-2.5zM16.75 4.75h2.5v2.5h-2.5zM4.75 11.25h14.5v8h-14.5z',
  cardStack: 'M4.75 4.75h14.5v5.5h-14.5zM4.75 13.75h14.5v5.5h-14.5z',
  cardSide: 'M4.75 4.75h5.5v14.5h-5.5zM13.75 4.75h5.5v14.5h-5.5z',
  // 內文切換：圖片下面兩行字（有圖有文）、只有圖片（只有圖）
  withText: 'M4 3h16v9H4zM4 17h16M4 21h10',
  onlyPhoto: 'M4 4h16v16H4zM4 17l5-5 4 4 3-3 4 4M15.5 8.5h.01',
  layoutDays: 'M3.75 4.25h2v3.5h-2zM9.25 4.25h11v3.5h-11zM3.75 10.25h2v3.5h-2zM9.25 10.25h11v3.5h-11zM3.75 16.25h2v3.5h-2zM9.25 16.25h11v3.5h-11z',
  layoutGrid: 'M3.75 3.75h6v6h-6zM14.25 3.75h6v6h-6zM3.75 14.25h6v6h-6zM14.25 14.25h6v6h-6z',
  // 限時動態的比例（9:16）
  ratioStory: 'M7.5 4h9v16h-9z',
  // 拼一張的「選照片」：圖片加右下角打勾，取自 Tabler 的 photo-check（MIT 授權，https://tabler.io/icons）
  photoPick: 'M15 8h.01M11.5 21H6a3 3 0 01-3-3V6a3 3 0 013-3h12a3 3 0 013 3v6.5M3 16l5-5c.928-.893 2.072-.893 3 0l4 4M14 14l1-1c.67-.644 1.45-.824 2.182-.54M15 19l2 2 4-4',
  // bell 取自 Lucide（ISC 授權）
  bell: 'M10.268 21a2 2 0 003.464 0M3.262 15.326A1 1 0 004 17h16a1 1 0 00.74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 006 8c0 4.499-1.411 5.956-2.738 7.326',
  // megaphone 取自 Lucide（ISC 授權）：特地請朋友來看
  megaphone: 'M11 6a13 13 0 008.4-2.8A1 1 0 0121 4v12a1 1 0 01-1.6.8A13 13 0 0011 14H5a2 2 0 01-2-2V8a2 2 0 012-2zM6 14a12 12 0 002.4 7.2 2 2 0 003.2-2.4A8 8 0 0110 14M8 6v8',
  // sprout 取自 Lucide（ISC 授權）：朋友的第一次分享
  sprout: 'M14 9.536V7a4 4 0 014-4h1.5a.5.5 0 01.5.5V5a4 4 0 01-4 4 4 4 0 00-4 4c0 2 1 3 1 5a5 5 0 01-1 3M4 9a5 5 0 018 4 5 5 0 01-8-4M5 21h14',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  close: 'M6 6l12 12M18 6L6 18',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  trash: 'M5 7h14M10 4h4M7 7l1 13h8l1-13M10 11v6M14 11v6',
  copy: 'M9 9h10v11H9zM15 9V4H5v11h4',
  // 編輯照片的「貼上」（剪貼簿）與「全部套用」（照片加勾）
  paste: 'M8 5H5v15h14V5h-3M9 3.5h6v3H9zM9 12h6M9 16h4',
  photoCheck: 'M4 5h16v14H4zM8.5 12.5l2.5 2.5 4.5-5',
  check: 'M5 12.5l4.5 4.5L19 7',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  camera: 'M4 8h3l1.5-2h7L17 8h3v11H4zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z',
  retry: 'M19 8a7.5 7.5 0 10 1 6M20 3.5V8h-4.5',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3',
  people: 'M9 11.5a3 3 0 100-6 3 3 0 000 6zM3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8M16.5 12a2.4 2.4 0 100-4.8 2.4 2.4 0 000 4.8zM16.5 14.2c2.2 0 3.7 1.5 4.1 4.3',
  book: 'M12 6c-2-1.5-5-2-8-1.5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5v-13c-3-.5-6 0-8 1.5zM12 6v13',
  house: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 14h4v2h-4z',
  zoneSeasoning: 'M7 6h10v3H7zM8 9v10a1 1 0 001 1h6a1 1 0 001-1V9M10 14h4',
  zoneFridge: 'M7 3h10a1 1 0 011 1v16a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1zM6 10h12M9 6.5v1.5M9 13v3',
  zoneFreezer: 'M6 5h12a1 1 0 011 1v12a1 1 0 01-1 1H6a1 1 0 01-1-1V6a1 1 0 011-1zM8.5 9.5l2-2M8.5 13l5-5',
  zonePantry: 'M5 4h14v16H5zM12 4v16M10 11v2M14 11v2',
  // link 取自 Lucide（ISC 授權）；play 是實心三角的外框
  link: 'M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71',
  play: 'M8 5.5v13l11-6.5z',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z',
  // 我的菜分段切換：3×3、2×2 實心方格（FILLED 裡的圖示填色，線條只用來讓角變圓）
  grid3: 'M3.75 3.75h3.5v3.5h-3.5zM10.25 3.75h3.5v3.5h-3.5zM16.75 3.75h3.5v3.5h-3.5zM3.75 10.25h3.5v3.5h-3.5zM10.25 10.25h3.5v3.5h-3.5zM16.75 10.25h3.5v3.5h-3.5zM3.75 16.75h3.5v3.5h-3.5zM10.25 16.75h3.5v3.5h-3.5zM16.75 16.75h3.5v3.5h-3.5z',
  grid2: 'M3.25 3.25h7v7h-7zM13.75 3.25h7v7h-7zM3.25 13.75h7v7h-7zM13.75 13.75h7v7h-7z',
  // 送出：向上箭頭
  send: 'M12 19V5M6 11l6-6 6 6',
  comment: 'M4 5h16v11H11l-4 4v-4H4z',
  heart: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0016.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 002 8.5c0 2.3 1.5 4.05 3 5.5l7 7z',
  heartFilled: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0016.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 002 8.5c0 2.3 1.5 4.05 3 5.5l7 7z',
  pot: 'M4 10h16v6a3 3 0 01-3 3H7a3 3 0 01-3-3zM2 10h2M20 10h2M9 6.5c0-1 1-1.5 3-1.5s3 .5 3 1.5',
} as const;

export type IconName = keyof typeof PATHS;

// 選取中的實心版（Icon 的 solid）：外輪廓和線條版相同，切換時圖示不會跳動。
// 鏤空的地方（門、食譜的兩條線）是反方向畫的內框，比看到的大 1px，因為線條會往內吃掉 1px
const SOLID: Partial<Record<IconName, string>> = {
  ratioTall: 'M6 4.5h12v15H6z',
  ratioSquare: 'M5 5h14v14H5z',
  ratioWide: 'M4 6h16v12H4z',
  home: 'M4 11l8-7 8 7M6 9.5L12 4.25 18 9.5V20h-3.5v-5h-5v5H6z',
  recipes: 'M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3V4zM7.5 7v4h9V7zM7.5 11v4h9v-4z',
  bulb: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 006 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5zM9 18h6M10 22h4',
  people: 'M9 11.5a3 3 0 100-6 3 3 0 000 6zM3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8zM16.5 12a2.4 2.4 0 100-4.8 2.4 2.4 0 000 4.8zM16.5 14.2c2.2 0 3.7 1.5 4.1 4.3H17z',
};

const FILLED = new Set<string>(['grid3', 'grid2', 'heartFilled', 'layoutMosaic', 'layoutDays', 'layoutGrid', 'cardSingle', 'cardTop', 'cardBottom', 'cardStack', 'cardSide']);

// solid：選取中的分頁用實心版；沒有實心版的圖示照樣畫線條
export function Icon({ name, size = 24, solid = false, className }: { name: IconName; size?: number; solid?: boolean; className?: string }) {
  const solidPath = solid ? SOLID[name] : undefined;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={solidPath || FILLED.has(name) ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={FILLED.has(name) ? 1.5 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d={solidPath ?? PATHS[name]} />
    </svg>
  );
}
