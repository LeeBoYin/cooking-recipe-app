import { describe, expect, it } from 'vitest';
import { peopleText } from './peopleLine.ts';

describe('朋友與你的一行文字', () => {
  it('沒有人、沒有名字就是 null', () => {
    expect(peopleText({ you: false, names: [], others: 0 })).toBeNull();
    expect(peopleText({ you: false, names: [], others: 2 })).toBeNull();
  });
  it('只有朋友', () => {
    expect(peopleText({ you: false, names: ['阿美'], others: 1 })).toBe('阿美');
    expect(peopleText({ you: false, names: ['阿美', '小華'], others: 2 })).toBe('阿美和小華');
    expect(peopleText({ you: false, names: ['阿美', '小華'], others: 5 })).toBe('阿美、小華和其他 3 位朋友');
  });
  it('加上你：你排第一', () => {
    expect(peopleText({ you: true, names: [], others: 0 })).toBe('你');
    expect(peopleText({ you: true, names: ['阿美'], others: 1 })).toBe('你和阿美');
    expect(peopleText({ you: true, names: ['阿美', '小華'], others: 4 })).toBe('你、阿美和其他 3 位朋友');
  });
  it('名字不夠時還是算進其他', () => {
    expect(peopleText({ you: false, names: ['阿美'], others: 3 })).toBe('阿美和其他 2 位朋友');
    expect(peopleText({ you: true, names: [], others: 2 })).toBe('你和其他 2 位朋友');
  });
});
