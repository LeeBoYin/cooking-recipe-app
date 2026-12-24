import { describe, expect, it } from 'vitest';
import { HOME, MAX_ZOOM, clampView, panView, pinchView, settleView } from './view.ts';

const W = 300;
const H = 400;

describe('拼一張的放大', () => {
  it('原本大小時拖不動', () => {
    expect(panView(HOME, { x: 0, y: 0 }, { x: 50, y: 50 }, W, H)).toEqual(HOME);
  });

  it('邊緣最多拖到原本那塊區域的邊', () => {
    const view = panView({ scale: 2, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 999, y: -999 }, W, H);
    expect(view).toEqual({ scale: 2, x: 150, y: -200 });
  });

  it('兩指中心壓著的那一點跟著走', () => {
    // 中心在原點，兩指距離變兩倍：放大兩倍、不平移
    const view = pinchView(HOME, [{ x: -10, y: 0 }, { x: 10, y: 0 }], [{ x: -20, y: 0 }, { x: 20, y: 0 }], W, H);
    expect(view).toEqual({ scale: 2, x: 0, y: 0 });
    // 在右邊 50 的地方放大兩倍：那一點不動
    const off = pinchView(HOME, [{ x: 40, y: 0 }, { x: 60, y: 0 }], [{ x: 30, y: 0 }, { x: 70, y: 0 }], W, H);
    expect(off).toEqual({ scale: 2, x: -50, y: 0 });
  });

  it('最多 3 倍；縮到比原本小，放開彈回', () => {
    const big = pinchView(HOME, [{ x: -1, y: 0 }, { x: 1, y: 0 }], [{ x: -100, y: 0 }, { x: 100, y: 0 }], W, H);
    expect(big.scale).toBe(MAX_ZOOM);
    const small = pinchView(HOME, [{ x: -100, y: 0 }, { x: 100, y: 0 }], [{ x: -80, y: 0 }, { x: 80, y: 0 }], W, H);
    expect(small.scale).toBe(0.8);
    expect(settleView(small)).toEqual(HOME);
    expect(clampView({ scale: 1.5, x: 0, y: 0 }, W, H).scale).toBe(1.5);
  });
});
