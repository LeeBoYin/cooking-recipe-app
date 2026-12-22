import { useEffect, useRef } from 'react';
import { isAndroid } from '../pwa/install.ts';
import { createBackLayers, type LayerLevel, type Watcher } from './backLayers.ts';

type CloseWatcherCtor = new () => Watcher;

function create() {
  const Ctor = (window as { CloseWatcher?: CloseWatcherCtor }).CloseWatcher;
  // 不支援的瀏覽器維持原本的返回
  if (!isAndroid() || !Ctor) return null;
  const layers = createBackLayers(() => new Ctor());
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      // 瀏覽器在同一輪處理完 Esc 才關 CloseWatcher，下一輪就能放開
      layers.setEscaping(true);
      setTimeout(() => layers.setEscaping(false), 0);
    },
    { capture: true },
  );
  return layers;
}

let shared: ReturnType<typeof create> | undefined;

/** active 時，Android 的返回改成呼叫 onBack（規則見 backLayers.ts）；iPhone 與電腦不做任何事 */
export function useBackLayer(level: LayerLevel, onBack: () => void, active = true): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => {
    if (!active) return;
    shared ??= create();
    return shared?.add(level, () => latest.current());
  }, [level, active]);
}
