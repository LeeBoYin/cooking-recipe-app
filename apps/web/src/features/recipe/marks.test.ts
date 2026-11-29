import { describe, expect, it } from 'vitest';
import { refineChanges, type DictationResult, type RawRefine } from '@zhusha/core';
import { applyResult } from './dictation.ts';
import { markChefChanges, NO_MARKS, unmark } from './marks.ts';
import { emptyForm, type EditorForm } from './model.ts';
import { applyChanges, refineCurrentOf } from './refine.ts';

const form = (over: Partial<EditorForm> = {}): EditorForm => ({ ...emptyForm(), ...over });
const photo = { id: 'p1', width: 1, height: 1 };
const base = form({
  title: '炒飯',
  tips: '先放涼',
  ingredients: [{ id: 'i1', text: '蛋 2 顆' }, { id: 'i2', text: '蔥花' }],
  steps: [{ id: 's1', text: '炒蛋', photo }, { id: 's2', text: '起鍋' }],
});

describe('markChefChanges', () => {
  it('改過的記原本的內容，原本沒有的是「大廚加的」，沒動的不標', () => {
    const next = form({
      ...base,
      title: '蒜香炒飯',
      story: '很香',
      tips: '',
      servings: 4,
      ingredients: [{ id: 'i1', text: '蛋 3 顆' }, { id: 'i2', text: '蔥花' }, { id: 'i3', text: '蒜頭' }],
    });
    expect([...markChefChanges(NO_MARKS, base, next)]).toEqual([
      ['title', { before: '炒飯' }],
      ['story', { before: null }],
      ['tips', { before: '先放涼' }],
      ['servings', { before: '2' }],
      ['ingredient:i1', { before: '蛋 2 顆' }],
      ['ingredient:i3', { before: null }],
    ]);
  });

  it('只調整順序、前後空白、或換步驟照片不算改', () => {
    const next = { ...base, title: ' 炒飯 ', ingredients: [...base.ingredients].reverse(), steps: [{ id: 's2', text: '起鍋' }, { id: 's1', text: '炒蛋' }] };
    expect(markChefChanges(NO_MARKS, base, next).size).toBe(0);
  });

  it('改了兩次，原本是第一次改之前的內容；大廚加的再改還是「大廚加的」', () => {
    const one = form({ ...base, title: 'A', ingredients: [...base.ingredients, { id: 'i3', text: '蒜' }] });
    const two = form({ ...one, title: 'B', ingredients: [...base.ingredients, { id: 'i3', text: '蒜末' }] });
    const marks = markChefChanges(markChefChanges(NO_MARKS, base, one), one, two);
    expect(marks.get('title')).toEqual({ before: '炒飯' });
    expect(marks.get('ingredient:i3')).toEqual({ before: null });
  });

  it('改回原本的樣子就拿掉標記', () => {
    const one = form({ ...base, title: 'A' });
    expect(markChefChanges(markChefChanges(NO_MARKS, base, one), one, base).size).toBe(0);
  });
});

describe('和用說的、改食譜接起來', () => {
  it('用說的整理：新填的欄位與列是「大廚加的」，作者原本的不標', () => {
    const result: DictationResult = {
      title: '別的名字', story: '很開心', tips: '', servings: null, highlights: [], difficulty: null,
      ingredients: [{ text: '蛋 2 顆', from: 0 }, { text: '蔥花', from: 1 }, { text: '鹽 適量', from: null }],
      steps: [{ text: '炒蛋', from: 0 }, { text: '起鍋', from: 1 }],
    };
    const { form: next } = applyResult(base, result, null);
    const marks = markChefChanges(NO_MARKS, base, next);
    expect([...marks.keys()]).toEqual(['story', `ingredient:${next.ingredients[2]!.id}`]);
    expect([...marks.values()]).toEqual([{ before: null }, { before: null }]);
  });

  it('改食譜：換掉的記原本的字，新增的是「大廚加的」；拿掉有照片步驟的文字也看得到原本寫什麼', () => {
    const raw: RawRefine = {
      fields: [],
      ingredients: [{ op: 'replace', index: 1, text: '蛋 3 顆' }],
      steps: [{ op: 'remove', index: 1, text: '' }, { op: 'add', index: 2, text: '撒蔥花' }],
    };
    const { form: next } = applyChanges(base, refineChanges(refineCurrentOf(base), raw));
    const marks = markChefChanges(NO_MARKS, base, next);
    expect(marks.get('ingredient:i1')).toEqual({ before: '蛋 2 顆' });
    expect(marks.get('step:s1')).toEqual({ before: '炒蛋' });
    expect(marks.get(`step:${next.steps.at(-1)!.id}`)).toEqual({ before: null });
    expect(marks.size).toBe(3);
  });
});

describe('unmark', () => {
  const marks = markChefChanges(NO_MARKS, base, { ...base, title: 'A', servings: 3 });
  it('作者編輯過那一項就拿掉，其他留著', () => {
    expect([...unmark(marks, ['title']).keys()]).toEqual(['servings']);
  });
  it('沒有要拿掉的就回傳同一份', () => {
    expect(unmark(marks, ['story'])).toBe(marks);
  });
});
