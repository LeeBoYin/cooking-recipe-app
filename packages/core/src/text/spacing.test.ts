import { describe, expect, it } from 'vitest';
import { fillTemplate, needsSpace, spaceBetween, spaced } from './spacing.ts';

describe('fillTemplate', () => {
  const know = '你也認識{name}嗎？';
  it('英文名字兩側補空格', () => expect(fillTemplate(know, { name: 'Alex Chen' })).toBe('你也認識 Alex Chen 嗎？'));
  it('中文名字直接接', () => expect(fillTemplate(know, { name: '呆呆獸' })).toBe('你也認識呆呆獸嗎？'));
  it('兩側分開看', () => expect(fillTemplate(know, { name: 'handsome 的陳先生' })).toBe('你也認識 handsome 的陳先生嗎？'));
  it('結尾是英文、開頭是中文', () => expect(fillTemplate(know, { name: '陳 Amy' })).toBe('你也認識陳 Amy 嗎？'));
  it('值本身的內容不動', () => expect(fillTemplate(know, { name: 'handsome的陳先生' })).toBe('你也認識 handsome的陳先生嗎？'));
  it('全形標點旁邊不補', () => expect(fillTemplate('「{dish}」', { dish: 'Pasta' })).toBe('「Pasta」'));
  it('字串頭尾不補', () => expect(fillTemplate('{name}', { name: 'Amy' })).toBe('Amy'));
  it('已經有空格不再補', () => expect(fillTemplate('最近做了 {dish}', { dish: 'Pasta' })).toBe('最近做了 Pasta'));
  it('數字照模板原本寫的', () => {
    expect(fillTemplate('{month}月{day}日', { month: 12, day: 3 })).toBe('12月3日');
    expect(fillTemplate('其他 {n} 人', { n: 3 })).toBe('其他 3 人');
  });
  it('文字裡的數字算半形', () => expect(fillTemplate('{name}的菜', { name: 'Amy2' })).toBe('Amy2 的菜'));
  it('emoji 旁邊不補', () => expect(fillTemplate('{name}嗎', { name: 'Amy🍳' })).toBe('Amy🍳嗎'));
  it('全形英數不算半形', () => expect(fillTemplate('認識{name}嗎', { name: 'ＡＢ' })).toBe('認識ＡＢ嗎'));
  it('相鄰的兩個值之間也看', () => expect(fillTemplate('{who}{dish}', { who: '阿美', dish: 'Pasta' })).toBe('阿美 Pasta'));
  it('空字串不補', () => expect(fillTemplate('認識{name}嗎', { name: '' })).toBe('認識嗎'));
  it('沒給的值保留原樣', () => expect(fillTemplate('認識{name}嗎', {})).toBe('認識{name}嗎'));
  it('假名、注音也算中日文字', () => {
    expect(fillTemplate('{name}さん', { name: 'Amy' })).toBe('Amy さん');
    expect(fillTemplate('{name}ㄉ', { name: 'Amy' })).toBe('Amy ㄉ');
  });
  it('罕用漢字（surrogate pair）也認得', () => expect(fillTemplate('𠀋{name}', { name: 'Amy' })).toBe('𠀋 Amy'));
});

describe('spaced', () => {
  it('樣板字串', () => expect(spaced`${'Alex'}想做你的${'Pasta'}`).toBe('Alex 想做你的 Pasta'));
  it('數字不補', () => expect(spaced`其他${3}人`).toBe('其他3人'));
});

describe('needsSpace', () => {
  it('有重音的拉丁字母算半形', () => expect(needsSpace('é', '的')).toBe(true));
  it('中文接中文不補', () => expect(needsSpace('的', '陳')).toBe(false));
});

describe('spaceBetween：分開顯示的兩段文字', () => {
  it('英文或數字碰到中文補空格', () => {
    expect(spaceBetween('Amy', '想加入')).toBe(' ');
    expect(spaceBetween('的', 'BLT 三明治')).toBe(' ');
  });
  it('兩邊都是中文、emoji、已經有空格或空字串不補', () => {
    expect(spaceBetween('阿明', '想加入')).toBe('');
    expect(spaceBetween('𠮷', '想加入')).toBe('');
    expect(spaceBetween('Amy🍳', '想加入')).toBe('');
    expect(spaceBetween('Amy ', '想加入')).toBe('');
    expect(spaceBetween('', '想加入')).toBe('');
  });
});
