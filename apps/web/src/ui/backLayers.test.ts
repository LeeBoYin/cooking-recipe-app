import { describe, expect, it, vi } from 'vitest';
import { createBackLayers, type Watcher } from './backLayers.ts';

function setup() {
  const alive: Watcher[] = [];
  let made = 0;
  const layers = createBackLayers(() => {
    made++;
    const w: Watcher = { onclose: null, destroy: () => void alive.splice(alive.indexOf(w), 1) };
    alive.push(w);
    return w;
  });
  // 瀏覽器：返回一次，關掉目前的 CloseWatcher；沒有的話就是離開 App
  const back = () => {
    const w = alive.pop();
    w?.onclose?.(new Event('close'));
    return w ? 'handled' : 'left';
  };
  return { layers, back, alive, made: () => made };
}

describe('createBackLayers', () => {
  it('沒有任何一層：不接返回', () => {
    const { layers, back, alive } = setup();
    layers.add('page', vi.fn())();
    expect(alive).toHaveLength(0);
    expect(back()).toBe('left');
  });

  it('疊了幾層都只開一個，返回一次只關最上面那一層', () => {
    const { layers, back, alive } = setup();
    const removeSheet = layers.add('overlay', () => removeSheet());
    const dialog = vi.fn(() => removeDialog());
    const removeDialog = layers.add('overlay', dialog);
    expect(alive).toHaveLength(1);
    back();
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(alive).toHaveLength(1);
    expect(back()).toBe('handled');
    expect(alive).toHaveLength(0);
    expect(back()).toBe('left');
  });

  it('面板比整頁的返回先登記，也是先關面板', () => {
    const { layers, back } = setup();
    const page = vi.fn();
    const sheet = vi.fn(() => remove());
    const remove = layers.add('overlay', sheet);
    layers.add('page', page);
    back();
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(page).not.toHaveBeenCalled();
    back();
    expect(page).toHaveBeenCalledTimes(1);
  });

  it('正在送出、不能關：返回沒有反應，也不會離開 App', () => {
    const { layers, back } = setup();
    layers.add('overlay', () => undefined);
    expect([back(), back(), back()]).toEqual(['handled', 'handled', 'handled']);
  });

  it('Esc 觸發的不算返回，之後的返回照常', () => {
    const { layers, back } = setup();
    const onBack = vi.fn();
    layers.add('page', onBack);
    layers.setEscaping(true);
    back();
    layers.setEscaping(false);
    expect(onBack).not.toHaveBeenCalled();
    back();
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
