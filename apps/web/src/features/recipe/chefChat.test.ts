import { describe, expect, it } from 'vitest';
import { RECIPE_CHAT_MAX_ASKS, RECIPE_CHAT_MAX_TURNS, refineChanges, type RawRefine, type RecipeAsk } from '@zhusha/core';
import {
  askedForSend,
  asksById,
  askRemaining,
  chatTurns,
  chefRouteOf,
  countChanges,
  EMPTY_CHAT,
  firstChangedTarget,
  gapTopics,
  isFinished,
  isFull,
  skipAsk,
  turnDone,
  turnFailed,
  turnUndone,
  type ChatState,
  type PendingAsk,
} from './chefChat.ts';
import { emptyForm, type EditorForm } from './model.ts';
import { applyChanges, refineCurrentOf } from './refine.ts';

const form = (over: Partial<EditorForm> = {}): EditorForm => ({ ...emptyForm(), ...over });
const base = form({
  title: '培根高麗菜',
  ingredients: [{ id: 'i1', text: '培根' }, { id: 'blank', text: ' ' }, { id: 'i2', text: '高麗菜 半顆' }],
  steps: [{ id: 's1', text: '煎培根' }, { id: 's2', text: '下高麗菜' }],
});
const change = (f: EditorForm, raw: Partial<RawRefine>) =>
  applyChanges(f, refineChanges(refineCurrentOf(f), { fields: [], ingredients: [], steps: [], ...raw })).form;

const ask = (topic: PendingAsk['topic'], id?: string): PendingAsk => ({ topic, ...(id ? { id } : {}), question: `${topic}?`, options: ['好', '不好'] });
const done = (s: ChatState, asks: PendingAsk[] = [], changeCount = 1, f = base) => turnDone(s, { text: '話', reply: '好', changeCount, asks }, f);

describe('chefRouteOf', () => {
  it('沒有口述原文、食材和步驟都是空的才走口述整理', () => {
    expect(chefRouteOf(form({ title: '有標題', story: '有心得', tips: '有筆記', ingredients: [{ id: 'a', text: ' ' }] }), null)).toBe('dictate');
    expect(chefRouteOf(form(), '說過的話')).toBe('chat');
    expect(chefRouteOf(form({ ingredients: [{ id: 'a', text: '蛋' }] }), null)).toBe('chat');
    expect(chefRouteOf(form({ steps: [{ id: 'a', text: '炒' }] }), undefined)).toBe('chat');
  });
});

describe('問過的題目用 id 記', () => {
  const fromModel = (topic: RecipeAsk['topic'], index?: number): RecipeAsk => ({ topic, ...(index ? { index } : {}), question: '？', options: ['a', 'b'] });

  it('大廚回的編號（略過空白列）換成 id；對不到的丟掉', () => {
    const asks = asksById([fromModel('amount', 2), fromModel('step_detail', 1), fromModel('servings'), fromModel('long_step', 9)], base);
    expect(asks.map((a) => [a.topic, a.id])).toEqual([['amount', 'i2'], ['step_detail', 's1'], ['servings', undefined]]);
  });

  it('送出前換成當下的編號：新增、換順序都跟著走，被刪掉的拿掉', () => {
    const asked = [{ topic: 'amount' as const, id: 'i2' }, { topic: 'step_detail' as const, id: 's1' }, { topic: 'tips' as const }];
    expect(askedForSend(asked, base)).toEqual([{ topic: 'amount', index: 2 }, { topic: 'step_detail', index: 1 }, { topic: 'tips' }]);
    const added = change(base, { ingredients: [{ op: 'add', index: 0, text: '蒜頭' }], steps: [{ op: 'remove', index: 1, text: '' }] });
    expect(askedForSend(asked, added)).toEqual([{ topic: 'amount', index: 3 }, { topic: 'tips' }]);
  });
});

describe('一輪', () => {
  it('一次顯示一題；顯示過的就算問過', () => {
    const s = done(EMPTY_CHAT, [ask('servings'), ask('tips')]);
    expect(s.current?.topic).toBe('servings');
    expect(s.asked).toEqual([{ topic: 'servings' }]);
    expect(askRemaining(s)).toBe(RECIPE_CHAT_MAX_ASKS - 1);
    expect(s.lines.map((l) => l.kind)).toEqual(['user', 'reply', 'question']);
    expect(isFinished(s)).toBe(false);
  });

  it('略過：顯示下一題；沒有下一題就什麼都不顯示，算問完', () => {
    const first = done(EMPTY_CHAT, [ask('servings'), ask('amount', 'i1')]);
    const second = skipAsk(first, base);
    expect(second.current).toMatchObject({ topic: 'amount', id: 'i1' });
    expect(second.asked).toHaveLength(2);
    expect(second.rounds).toBe(1);
    const third = skipAsk(second, base);
    expect(third.current).toBeNull();
    expect(isFinished(third)).toBe(true);
  });

  it('問過的不再顯示', () => {
    const s = done(skipAsk(done(EMPTY_CHAT, [ask('servings')]), base), [ask('servings'), ask('amount', 'i1')]);
    expect(s.current).toMatchObject({ topic: 'amount' });
  });

  it('最多問 5 題', () => {
    let s = EMPTY_CHAT;
    for (const topic of ['title', 'servings', 'tips', 'story', 'method'] as const) s = done(s, [ask(topic)]);
    s = done(s, [ask('amount', 'i1')]);
    expect(s.current).toBeNull();
    expect(s.asked).toHaveLength(RECIPE_CHAT_MAX_ASKS);
    expect(askRemaining(s)).toBe(0);
  });

  it('最多 10 輪：大廚說一句，不再問', () => {
    let s = EMPTY_CHAT;
    for (let i = 0; i < RECIPE_CHAT_MAX_TURNS - 1; i++) s = done(s);
    expect(isFull(s)).toBe(false);
    s = done(s, [ask('servings')]);
    expect(isFull(s)).toBe(true);
    expect(isFinished(s)).toBe(true);
    expect(s.current).toBeNull();
    expect(s.lines.at(-1)).toEqual({ kind: 'limit' });
    // 送給後端的對話不超過上限：使用者 10 則
    expect(chatTurns(s, '再一句').filter((t) => t.role === 'user')).toHaveLength(RECIPE_CHAT_MAX_TURNS + 1);
  });

  it('失敗的那一句不算一輪、不送給大廚，正在問的題目留著', () => {
    const s = turnFailed(done(EMPTY_CHAT, [ask('servings')]), '沒送成', 'chat', ['tips']);
    expect(s.rounds).toBe(1);
    expect(s.current?.topic).toBe('servings');
    expect(chatTurns(s, '新的話')).toEqual([
      { role: 'user', text: '話' },
      { role: 'chef', text: '好' },
      { role: 'chef', text: 'servings?' },
      { role: 'user', text: '新的話' },
    ]);
    expect(isFinished(turnFailed(EMPTY_CHAT, 'x', 'dictate', []))).toBe(false);
  });
});

describe('復原', () => {
  it('只有最近一輪；復原過的那一輪標 reverted', () => {
    const s = done(done(EMPTY_CHAT), [ask('tips')]);
    expect(s.undoable).toBe(2);
    const undone = turnUndone(s, base);
    expect(undone.undoable).toBeNull();
    expect(turnUndone(undone, base)).toBe(undone);
    expect(chatTurns(undone, '下一句').map((t) => !!t.reverted)).toEqual([false, false, true, true, true, false]);
  });

  it('沒改到東西的一輪沒有復原，前一輪的也收起來', () => {
    expect(done(done(EMPTY_CHAT), [], 0).undoable).toBeNull();
  });

  it('正在問的那一項跟著不見了，題目收起來；其他題目留著', () => {
    const gone = turnUndone(done(EMPTY_CHAT, [ask('amount', 'new'), ask('tips')], 1, form({ ingredients: [{ id: 'new', text: '蔥' }] })), base);
    expect(gone.current).toBeNull();
    expect(gone.queue).toEqual([]);
    expect(turnUndone(done(EMPTY_CHAT, [ask('servings')]), base).current?.topic).toBe('servings');
  });
});

describe('改了哪裡', () => {
  it('只改份量（跟預設值一樣）也算一處', () => {
    const next = form({ servingsIsDefault: false });
    expect(countChanges(form(), next)).toBe(1);
    expect(firstChangedTarget(form(), next)).toBe('servings');
  });

  it('照畫面順序找第一個改到的地方', () => {
    const next = change(base, { fields: [{ field: 'tips', value: '少放鹽' }], steps: [{ op: 'replace', index: 2, text: '大火下高麗菜' }] });
    expect(countChanges(base, next)).toBe(2);
    expect(firstChangedTarget(base, next)).toBe('step:s2');
  });

  it('只拿掉東西時指向整份清單', () => {
    const next = change(base, { ingredients: [{ op: 'remove', index: 1, text: '' }] });
    expect(countChanges(base, next)).toBe(1);
    expect(firstChangedTarget(base, next)).toBe('ingredients');
  });

  it('沒改到是 0 與 null', () => {
    expect(countChanges(base, base)).toBe(0);
    expect(firstChangedTarget(base, base)).toBeNull();
  });

  it('AI 不能用時只列主題，不重複', () => {
    expect(gapTopics(form({ ingredients: [{ id: 'a', text: '蛋' }, { id: 'b', text: '蔥' }] }))).toEqual(['title', 'servings', 'amount', 'tips', 'story']);
  });
});
