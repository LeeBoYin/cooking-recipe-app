// 頂端列的底色：垂直漸層。最上面不透明（和狀態列同色，沒有顏色分界），往下漸漸透出底下的內容，列的底部約 70%；
// 背景模糊（24px）上面一半全模糊、往下漸漸清晰，底部沒有模糊，字標和底下的字才不會疊在一起（before 用遮罩）。
// 頂端列是 sticky＋z-index，自成一個 stacking context，負 z-index 的子層會畫在它自己的底色上面，
// 所以模糊放 before（最下層）、底色漸層放 after（疊在模糊上面），不放在元素自己的 background。內頁、動態、我的菜、想做的頂端列共用（17 第四節）
export const BAR_FADE =
  'before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:backdrop-blur-xl before:[mask-image:linear-gradient(to_bottom,black_55%,transparent)] after:pointer-events-none after:absolute after:inset-0 after:-z-[5] after:bg-[linear-gradient(to_bottom,var(--color-bg)_0,var(--color-bg)_env(safe-area-inset-top),color-mix(in_srgb,var(--color-bg)_70%,transparent)_100%)]';
