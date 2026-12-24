import { describe, expect, it } from 'vitest';
import { SHARE_DESCRIPTION_MAX, sharePreviewText, truncateText } from './preview.ts';

const base = { title: '三杯雞', subtitle: null, body: null, authorName: '小美' };
const description = (body: string | null, subtitle: string | null = null) => sharePreviewText({ ...base, body, subtitle }).description;

describe('sharePreviewText', () => {
  it('標題是「〇〇做的〔菜名〕」，中英文之間補空格', () => {
    expect(sharePreviewText(base).title).toBe('小美做的三杯雞');
    expect(sharePreviewText({ ...base, authorName: 'Alex', title: 'Pizza' }).title).toBe('Alex 做的 Pizza');
  });
  it('心得：拿掉列點與編號、連結只留文字、換行改成空格', () => {
    expect(description('這次少放糖\n\n- 雞腿\n- 九層塔\n1. 先煎\n看[阿嬤的作法](https://a.com/x)')).toBe(
      '這次少放糖 雞腿 九層塔 先煎 看阿嬤的作法',
    );
  });
  it('沒寫心得用副標題，都沒有時用預設的句子', () => {
    expect(description(null, '冬至版')).toBe('冬至版');
    expect(description(' \n ', '冬至版')).toBe('冬至版');
    expect(description(null)).toBe('點進來看看小美怎麼做的。');
  });
  it('最多 80 字，含「…」', () => {
    expect(description('好'.repeat(80))).toBe('好'.repeat(80));
    const long = description('好'.repeat(81));
    expect(long).toBe(`${'好'.repeat(SHARE_DESCRIPTION_MAX - 1)}…`);
  });
});

describe('truncateText', () => {
  it('不切開 emoji', () => {
    expect(truncateText('好吃👨‍👩‍👧‍👦真的', 4)).toBe('好吃👨‍👩‍👧‍👦…');
  });
  it('不切在英文單字中間，也不留結尾的空白', () => {
    expect(truncateText('加一點 butter 更香', 7)).toBe('加一點…');
    expect(truncateText('加一點 butter 更香', 11)).toBe('加一點 butter…');
  });
  it('整段是一個很長的字時照長度切', () => {
    expect(truncateText('a'.repeat(20), 10)).toBe(`${'a'.repeat(9)}…`);
  });
});
