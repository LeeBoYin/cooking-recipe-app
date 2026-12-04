import { describe, expect, it } from 'vitest';
import { initialNavState, nextNavState, type NavScrollInput, type NavScrollState } from './navVisibility.ts';

const at100: NavScrollState = { hidden: false, lastY: 100, accum: 0 };
const run = (start: NavScrollState, ys: number[], over: Partial<NavScrollInput> = {}) =>
  ys.reduce((s, y) => nextNavState(s, { y, maxY: 5000, forceShow: false, ...over }), start);

describe('nextNavState', () => {
  it('離頂端 56px 以內一定顯示', () => {
    expect(run(initialNavState, [10, 30, 56]).hidden).toBe(false);
  });
  it('下拉重新整理時（捲動位置在 0 或橡皮筋的負值）導覽一定顯示', () => {
    expect(run({ hidden: true, lastY: 0, accum: 0 }, [0]).hidden).toBe(false);
    expect(run({ hidden: true, lastY: 0, accum: 0 }, [-40]).hidden).toBe(false);
  });
  it('往下累積 12px 收起', () => {
    const s = run(at100, [105, 111]);
    expect(s.hidden).toBe(false);
    expect(run(s, [113]).hidden).toBe(true);
  });
  it('往上要累積 24px 才出現', () => {
    const hidden = run(initialNavState, [100, 120, 200]);
    expect(hidden.hidden).toBe(true);
    const a = run(hidden, [190, 177]);
    expect(a.hidden).toBe(true);
    expect(run(a, [175]).hidden).toBe(false);
  });
  it('換方向會重新累積', () => {
    const s = run(at100, [108, 104, 110]);
    expect(s.hidden).toBe(false);
  });
  it('捲到最底一定顯示', () => {
    const hidden = run(initialNavState, [100, 200, 300]);
    expect(nextNavState(hidden, { y: 5000, maxY: 5000, forceShow: false }).hidden).toBe(false);
  });
  it('橡皮筋超出底部不當作往上捲', () => {
    const s = run(initialNavState, [4000, 4990]);
    expect(nextNavState(s, { y: 5030, maxY: 5000, forceShow: false }).hidden).toBe(false);
  });
  it('頁面短到不用捲一定顯示', () => {
    expect(run(initialNavState, [100, 200, 300], { maxY: 0 }).hidden).toBe(false);
  });
  it('鍵盤或面板打開時一定顯示', () => {
    const hidden = run(initialNavState, [100, 200, 300]);
    expect(nextNavState(hidden, { y: 400, maxY: 5000, forceShow: true }).hidden).toBe(false);
  });
});
