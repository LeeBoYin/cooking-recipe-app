import { describe, expect, it } from 'vitest';
import { classifySwipe, dragStyle, shouldDismiss, shouldDismissUp, upSwipeOffset } from './swipeDismiss.ts';

const still = (y: number) => [{ t: 0, y }, { t: 100, y }];

describe('classifySwipe', () => {
  it('移動不到 10px 還不判斷', () => expect(classifySwipe(4, 8)).toBe('wait'));
  it('往下且直向大於橫向才算往下', () => {
    expect(classifySwipe(5, 20)).toBe('down');
    expect(classifySwipe(5, -20)).toBe('up');
    expect(classifySwipe(20, 15)).toBe('ignore');
  });
});

describe('dragStyle', () => {
  it('往下 1:1 跟手，左右跟 0.3 倍，縮小與變淡有下限', () => {
    expect(dragStyle('down', 100, 60)).toMatchObject({ x: 30, y: 60, fade: 0.8 });
    expect(dragStyle('down', 0, 1000)).toMatchObject({ scale: 0.85, fade: 0 });
  });
  it('往上最多 24px，不縮小、不變淡', () => {
    const s = dragStyle('up', 50, -500);
    expect(s.y).toBeGreaterThanOrEqual(-24);
    expect(s).toMatchObject({ x: 0, scale: 1, fade: 1 });
    expect(dragStyle('up', 0, 80).y).toBe(0);
  });
});

describe('shouldDismiss', () => {
  it('超過 100px 就關', () => {
    expect(shouldDismiss(101, still(101))).toBe(true);
    expect(shouldDismiss(80, still(80))).toBe(false);
  });
  it('往下甩：速度夠而且移動至少 24px', () => {
    const fling = [{ t: 0, y: 0 }, { t: 20, y: 40 }];
    expect(shouldDismiss(40, fling)).toBe(true);
    expect(shouldDismiss(20, fling)).toBe(false);
  });
  it('正在往回推就不關', () => {
    expect(shouldDismiss(150, [{ t: 0, y: 200 }, { t: 50, y: 150 }])).toBe(false);
  });
});

describe('往上滑關閉提示', () => {
  it('往上 1:1 跟手，往下最多 24px', () => {
    expect(upSwipeOffset(-40)).toBe(-40);
    expect(upSwipeOffset(500)).toBeLessThanOrEqual(24);
  });
  it('往上超過 16px 就關，不到就彈回', () => {
    expect(shouldDismissUp(-17, still(-17))).toBe(true);
    expect(shouldDismissUp(-10, still(-10))).toBe(false);
  });
  it('往上甩一下就關', () => expect(shouldDismissUp(-8, [{ t: 0, y: 0 }, { t: 10, y: -8 }])).toBe(true));
  it('往下滑、滑上去又往回推都不關', () => {
    expect(shouldDismissUp(60, still(60))).toBe(false);
    expect(shouldDismissUp(-30, [{ t: 0, y: -40 }, { t: 50, y: -30 }])).toBe(false);
  });
});
