import { describe, expect, it } from 'vitest';
import { continueList, lineKind, toggleLine } from './listEdit.ts';

describe('lineKind', () => {
  it('認出目前這行', () => {
    expect(lineKind('- a\n1. b\nc', 1)).toBe('bullet');
    expect(lineKind('- a\n1. b\nc', 6)).toBe('number');
    expect(lineKind('- a\n1. b\nc', 10)).toBe(null);
    expect(lineKind('', 0)).toBe(null);
  });
});

describe('toggleLine', () => {
  it('一般行加上列點，游標跟著往後', () => {
    expect(toggleLine('蛋', 1, 'bullet')).toEqual({ value: '- 蛋', caret: 3 });
  });
  it('只換目前這行，不動其他行', () => {
    expect(toggleLine('a\nb\nc', 3, 'bullet')).toEqual({ value: 'a\n- b\nc', caret: 5 });
  });
  it('再按一次取消', () => {
    expect(toggleLine('- 蛋', 3, 'bullet')).toEqual({ value: '蛋', caret: 1 });
  });
  it('列點換成編號、編號換成列點', () => {
    expect(toggleLine('- 蛋', 3, 'number')).toEqual({ value: '1. 蛋', caret: 4 });
    expect(toggleLine('1. 蛋', 4, 'bullet')).toEqual({ value: '- 蛋', caret: 3 });
  });
  it('編號接前一行的下一號，否則從 1', () => {
    expect(toggleLine('1. a\n2. b\nc', 11, 'number').value).toBe('1. a\n2. b\n3. c');
    expect(toggleLine('x\nc', 3, 'number').value).toBe('x\n1. c');
  });
  it('空行也能加', () => {
    expect(toggleLine('', 0, 'bullet')).toEqual({ value: '- ', caret: 2 });
  });
  it('游標在標記裡時退到標記後面', () => {
    expect(toggleLine('- 蛋', 0, 'number')).toEqual({ value: '1. 蛋', caret: 3 });
  });
});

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
