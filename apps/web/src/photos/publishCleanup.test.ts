import { describe, expect, it } from 'vitest';
import { unusedAfterPublish } from './publishCleanup.ts';

describe('unusedAfterPublish', () => {
  it('草稿的原圖和試過沒用到的輸出可以刪，發佈用的留著', () => {
    expect(unusedAfterPublish(['a', 'b'], ['a-tall', 'a-wide', 'b-wide'], [{ id: 'a-wide' }, { id: 'b-wide' }])).toEqual(['a', 'b', 'a-tall']);
  });
  it('比例本來就符合、直接用原圖發佈的不刪', () => {
    expect(unusedAfterPublish(['a'], [], [{ id: 'a' }])).toEqual([]);
  });
});
