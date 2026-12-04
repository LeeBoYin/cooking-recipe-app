import { describe, expect, it } from 'vitest';
import {
  MAX_PULL,
  PULL_THRESHOLD,
  canStartPull,
  classifyPull,
  pullDistance,
  pullProgress,
  reachedThreshold,
  type PullStartInput,
} from './pullToRefresh.ts';

describe('pullDistance', () => {
  it('沒往下拉就是 0', () => {
    expect(pullDistance(0)).toBe(0);
    expect(pullDistance(-30)).toBe(0);
  });
  it('一開始約是手指移動距離的一半', () => {
    expect(pullDistance(10)).toBeGreaterThan(4.5);
    expect(pullDistance(10)).toBeLessThan(5);
  });
  it('越拉越重：每多拉 100px，內容多移的越來越少', () => {
    const a = pullDistance(100) - pullDistance(0);
    const b = pullDistance(200) - pullDistance(100);
    const c = pullDistance(300) - pullDistance(200);
    expect(b).toBeLessThan(a);
    expect(c).toBeLessThan(b);
  });
  it('一直在變大，但到不了上限', () => {
    expect(pullDistance(400)).toBeGreaterThan(pullDistance(200));
    expect(pullDistance(5000)).toBeLessThanOrEqual(MAX_PULL);
  });
  it('手指拉一百多 px 就過門檻，不用拉到螢幕一半', () => {
    expect(reachedThreshold(pullDistance(120))).toBe(false);
    expect(reachedThreshold(pullDistance(200))).toBe(true);
  });
});

describe('pullProgress 與門檻', () => {
  it('弧線隨距離畫滿，過了門檻不再增加', () => {
    expect(pullProgress(0)).toBe(0);
    expect(pullProgress(PULL_THRESHOLD / 2)).toBe(0.5);
    expect(pullProgress(PULL_THRESHOLD)).toBe(1);
    expect(pullProgress(PULL_THRESHOLD * 2)).toBe(1);
  });
  it('門檻是 64px，剛好到就算', () => {
    expect(PULL_THRESHOLD).toBe(64);
    expect(reachedThreshold(63.9)).toBe(false);
    expect(reachedThreshold(64)).toBe(true);
  });
});

describe('classifyPull', () => {
  it('還沒移動夠遠先等', () => {
    expect(classifyPull(2, 5)).toBe('wait');
  });
  it('直向往下：接手', () => {
    expect(classifyPull(3, 20)).toBe('pull');
  });
  it('橫向（滑照片）：不接手', () => {
    expect(classifyPull(30, 6)).toBe('ignore');
    expect(classifyPull(-30, 6)).toBe('ignore');
  });
  it('往上（一般往下捲）：不接手', () => {
    expect(classifyPull(0, -30)).toBe('ignore');
  });
  it('斜著拉但橫向比較多：不接手', () => {
    expect(classifyPull(20, 22)).toBe('ignore');
  });
});

describe('canStartPull', () => {
  const ok: PullStartInput = { touches: 1, scrollTop: 0, busy: false, modalOpen: false, innerScrolled: false };
  it('一指、在最上面：可以開始', () => {
    expect(canStartPull(ok)).toBe(true);
  });
  it('兩指（放大）不開始', () => {
    expect(canStartPull({ ...ok, touches: 2 })).toBe(false);
  });
  it('頁面已經捲下去不開始', () => {
    expect(canStartPull({ ...ok, scrollTop: 1 })).toBe(false);
  });
  it('重新整理中、面板開著、區塊自己捲動過都不開始', () => {
    expect(canStartPull({ ...ok, busy: true })).toBe(false);
    expect(canStartPull({ ...ok, modalOpen: true })).toBe(false);
    expect(canStartPull({ ...ok, innerScrolled: true })).toBe(false);
  });
});
