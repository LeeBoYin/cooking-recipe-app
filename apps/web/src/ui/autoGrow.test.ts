import { describe, expect, it } from 'vitest';
import { fitHeight } from './autoGrow.ts';

describe('fitHeight', () => {
  it('內容少時用最小高度', () => expect(fitHeight(40, 96, 400)).toBe(96));
  it('內容多時跟著長高', () => expect(fitHeight(200, 96, 400)).toBe(200));
  it('超過最大高度就停在最大高度', () => expect(fitHeight(900, 96, 400)).toBe(400));
});
