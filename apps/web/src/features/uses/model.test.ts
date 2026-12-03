import { describe, expect, it } from 'vitest';
import { canPickUse, todayLocal, usesInput, type UsedItem } from './model.ts';

const item = (cookId: string | null): UsedItem => ({ key: cookId ?? 'k', cookId, title: 't', subtitle: null, cookedOn: '2026-11-01', thumbPath: null, deleted: cookId === null, authorId: null });

describe('usesInput', () => {
  it('整筆刪除的來源（沒有 ID）不送', () => {
    expect(usesInput([item('a'), item(null)])).toEqual([{ kind: 'uses', source_cook_id: 'a' }]);
  });
});

describe('canPickUse', () => {
  const ctx = { selfId: 'me', cookedOn: '2026-12-01', selected: [item('x')] };
  it('不列自己、晚做的、已選的', () => {
    expect(canPickUse({ id: 'me', cooked_on: '2026-11-01' }, ctx)).toBe(false);
    expect(canPickUse({ id: 'late', cooked_on: '2026-12-02' }, ctx)).toBe(false);
    expect(canPickUse({ id: 'x', cooked_on: '2026-11-01' }, ctx)).toBe(false);
  });
  it('同一天可以', () => {
    expect(canPickUse({ id: 'ok', cooked_on: '2026-12-01' }, ctx)).toBe(true);
  });
});

describe('todayLocal', () => {
  it('補零', () => {
    expect(todayLocal(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});
