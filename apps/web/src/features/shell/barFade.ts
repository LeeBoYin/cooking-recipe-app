// 頂端列的底色：垂直漸層。狀態列的安全區域那一段不透明（和狀態列同色，沒有顏色分界），往下漸漸透出底下的內容，
// 列的底部約 70%；背景模糊（24px）反過來：上面一半全模糊、往下漸漸清晰，底部沒有模糊，字標和底下的字才不會疊在一起（before 用遮罩；越上面越模糊且不透明，越下面越清晰且透明）。內頁、動態、我的菜、想做的頂端列共用（17 第四節）
export const BAR_FADE =
  'bg-[linear-gradient(to_bottom,var(--color-bg)_0,var(--color-bg)_env(safe-area-inset-top),color-mix(in_srgb,var(--color-bg)_70%,transparent)_100%)] before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:backdrop-blur-xl before:[mask-image:linear-gradient(to_bottom,black_55%,transparent)]';
