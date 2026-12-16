import { describe, expect, it } from 'vitest';
import { continueList, lineCountChanged, renumberLists } from './listEdit.ts';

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

describe('renumberLists', () => {
  it('刪掉中間一行後，下面的往前', () => {
    expect(renumberLists('1. a\n3. c\n4. d', 9).value).toBe('1. a\n2. c\n3. d');
  });
  it('刪掉第一行後從 1 開始', () => {
    expect(renumberLists('2. b\n3. c', 0).value).toBe('1. b\n2. c');
  });
  it('空行、文字行、列點行把清單分開', () => {
    expect(renumberLists('1. a\n\n5. b\n字\n9. c\n- d\n7. e', 0).value).toBe('1. a\n\n1. b\n字\n1. c\n- d\n1. e');
  });
  it('編號本來就對、不是清單：原樣', () => {
    expect(renumberLists('1. a\n2. b', 3)).toEqual({ value: '1. a\n2. b', caret: 3 });
    expect(renumberLists('2026. 很棒的一年\nabc', 5)).toEqual({ value: '2026. 很棒的一年\nabc', caret: 5 });
  });
  it('位數變少、變多時，游標跟著同一行的字', () => {
    expect(renumberLists('10. a\nb', 7)).toEqual({ value: '1. a\nb', caret: 6 });
    const before = Array.from({ length: 9 }, () => '1. x').join('\n') + '\n1. yz';
    const r = renumberLists(before, before.length - 1);
    expect(r.value.slice(r.caret)).toBe('z');
  });
  it('游標在標記裡不跑到下一行', () => {
    expect(renumberLists('10. a', 3)).toEqual({ value: '1. a', caret: 3 });
  });
});

describe('清單中間按換行', () => {
  it('下面的編號往後', () => {
    expect(continueList('1. a\n2. b', 4)).toEqual({ value: '1. a\n2. \n3. b', caret: 8 });
  });
  it('空的一項結束清單後，下面那段從 1 開始', () => {
    expect(continueList('1. a\n2. \n3. c', 8)).toEqual({ value: '1. a\n\n1. c', caret: 5 });
  });
});

describe('lineCountChanged', () => {
  it('只有行數變了才算', () => {
    expect(lineCountChanged('1. a', '1. ab')).toBe(false);
    expect(lineCountChanged('a\nb', 'ab')).toBe(true);
  });
});
