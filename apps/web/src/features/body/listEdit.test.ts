import { describe, expect, it } from 'vitest';
import { continueList } from './listEdit.ts';

describe('continueList', () => {
  it('不是清單行回 null', () => {
    expect(continueList('abc', 3)).toBeNull();
    expect(continueList('', 0)).toBeNull();
  });
  it('列點接下一個 "- "', () => {
    expect(continueList('- a', 3)).toEqual({ value: '- a\n- ', caret: 6 });
  });
  it('編號接下一號', () => {
    expect(continueList('1. a\n2. b', 9)).toEqual({ value: '1. a\n2. b\n3. ', caret: 13 });
  });
  it('游標在中間：後面的字帶到下一項', () => {
    expect(continueList('- ab', 3)).toEqual({ value: '- a\n- b', caret: 6 });
  });
  it('清單中間按換行，插在那一項後面', () => {
    expect(continueList('- a\nz', 3)).toEqual({ value: '- a\n- \nz', caret: 6 });
  });
  it('空的一項按換行：拿掉標記、結束清單', () => {
    expect(continueList('- a\n- ', 6)).toEqual({ value: '- a\n', caret: 4 });
    expect(continueList('1. a\n2. ', 8)).toEqual({ value: '1. a\n', caret: 5 });
    expect(continueList('- ', 2)).toEqual({ value: '', caret: 0 });
  });
  it('游標在標記裡不攔截', () => {
    expect(continueList('- a', 1)).toBeNull();
    expect(continueList('- a', 0)).toBeNull();
  });
});
