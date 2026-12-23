// Android 的返回（手勢與返回鍵）先交給 App：關最上面的面板、從其他分頁回動態、從墊出來的內頁回動態。
// 用瀏覽器的 CloseWatcher 接，不塞瀏覽紀錄：塞紀錄會和換頁、點推播互相影響。
// 只在 Android 啟用（useBackLayer.ts）。電腦的 Esc 也會觸發 CloseWatcher，但各元件已經自己處理 Esc。
// 只放不碰 DOM 的邏輯，好測。

export type Watcher = { onclose: ((e: Event) => void) | null; destroy: () => void };
/** overlay：面板、對話框、全螢幕檢視；page：整頁的返回。有 overlay 時一定先關 overlay */
export type LayerLevel = 'overlay' | 'page';

/**
 * 整個 App 只開一個 CloseWatcher，自己記有哪幾層。
 * 一層開一個的話，不是使用者點出來的那幾個會被瀏覽器併成一組，返回一次就全部關掉。
 */
export function createBackLayers(createWatcher: () => Watcher) {
  const layers: { level: LayerLevel; onBack: () => void }[] = [];
  let watcher: Watcher | null = null;
  let escaping = false;

  const top = () => layers.findLast((l) => l.level === 'overlay') ?? layers.at(-1);

  const sync = () => {
    if (layers.length === 0) {
      watcher?.destroy();
      watcher = null;
    } else if (!watcher) {
      const w = createWatcher();
      watcher = w;
      w.onclose = () => {
        // 已經被 destroy 換掉的不算
        if (watcher !== w) return;
        watcher = null;
        if (!escaping) top()?.onBack();
        // 還有別層（或這一層正在送出、不能關）：再接下一次返回
        sync();
      };
    }
  };

  return {
    /** 疊上一層；回傳拿掉的函式 */
    add(level: LayerLevel, onBack: () => void): () => void {
      const layer = { level, onBack };
      layers.push(layer);
      sync();
      return () => {
        const i = layers.indexOf(layer);
        if (i < 0) return;
        layers.splice(i, 1);
        sync();
      };
    },
    /** 這一次的 Esc 由各元件自己處理（接鍵盤的 Android），不要再當成返回 */
    setEscaping(value: boolean): void {
      escaping = value;
    },
  };
}
