import { describe, expect, it } from 'vitest';
import { findSharedTerms, normalizeTerm } from './normalize.ts';

describe('normalizeTerm', () => {
  it('全形轉半形、去空白、英文轉小寫', () => {
    expect(normalizeTerm('　ＢＢＱ 肋排 ')).toBe('bbq肋排');
    expect(normalizeTerm('Pad Kra Pao')).toBe('padkrapao');
  });
});

describe('findSharedTerms', () => {
  it('列出兩個項目共用的說法，同一個項目裡重複的不算', () => {
    expect(
      findSharedTerms([
        { id: 'a', name: '番茄', aliases: ['番 茄', 'Tomato'] },
        { id: 'b', name: '蕃茄', aliases: ['tomato'] },
      ]),
    ).toEqual([['tomato', ['a', 'b']]]);
  });
});
