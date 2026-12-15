import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPressPrefetch, PRESS_DELAY_MS, PRESS_SLOP_PX } from './pressPrefetch.ts';

describe('createPressPrefetch', () => {
  beforeEach(() => vi.useFakeTimers());

  it('按住超過延遲就讀一次', () => {
    const fire = vi.fn();
    const p = createPressPrefetch(fire);
    p.down(10, 10);
    vi.advanceTimersByTime(PRESS_DELAY_MS - 1);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
    // 之後放開不再讀第二次
    p.up();
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it('手指移動超過門檻（要捲動了）就不讀', () => {
    const fire = vi.fn();
    const p = createPressPrefetch(fire);
    p.down(10, 10);
    p.move(10 + PRESS_SLOP_PX + 1, 10);
    vi.advanceTimersByTime(PRESS_DELAY_MS * 2);
    expect(fire).not.toHaveBeenCalled();
  });

  it('小幅度晃動不算捲動', () => {
    const fire = vi.fn();
    const p = createPressPrefetch(fire);
    p.down(10, 10);
    p.move(12, 13);
    vi.advanceTimersByTime(PRESS_DELAY_MS);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it('瀏覽器接手捲動（pointercancel）就不讀', () => {
    const fire = vi.fn();
    const p = createPressPrefetch(fire);
    p.down(0, 0);
    p.cancel();
    vi.advanceTimersByTime(PRESS_DELAY_MS * 2);
    expect(fire).not.toHaveBeenCalled();
  });

  it('延遲內就放開（快速點一下）馬上讀，只讀一次', () => {
    const fire = vi.fn();
    const p = createPressPrefetch(fire);
    p.down(0, 0);
    p.up();
    expect(fire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(PRESS_DELAY_MS * 2);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it('沒按下就放開不會讀', () => {
    const fire = vi.fn();
    createPressPrefetch(fire).up();
    expect(fire).not.toHaveBeenCalled();
  });
});
