import { afterEach, describe, expect, it } from 'vitest';
import { hasUnsavedEdits, setUnsavedEdits } from './unsaved.ts';

describe('還沒儲存的內容', () => {
  afterEach(() => {
    setUnsavedEdits('form', false);
    setUnsavedEdits('comment', false);
  });

  it('登記了才算，清掉就沒有', () => {
    expect(hasUnsavedEdits()).toBe(false);
    setUnsavedEdits('form', true);
    expect(hasUnsavedEdits()).toBe(true);
    setUnsavedEdits('form', false);
    expect(hasUnsavedEdits()).toBe(false);
  });

  it('兩個畫面各記各的：一個清掉，另一個還在', () => {
    setUnsavedEdits('form', true);
    setUnsavedEdits('comment', true, true);
    setUnsavedEdits('comment', false);
    expect(hasUnsavedEdits()).toBe(true);
  });

  it('要去的就是同一頁：頁面上的留言不算，編輯畫面照算', () => {
    setUnsavedEdits('comment', true, true);
    expect(hasUnsavedEdits()).toBe(true);
    expect(hasUnsavedEdits({ samePage: true })).toBe(false);
    setUnsavedEdits('form', true);
    expect(hasUnsavedEdits({ samePage: true })).toBe(true);
  });
});
