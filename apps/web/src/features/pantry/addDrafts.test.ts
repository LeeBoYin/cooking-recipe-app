import { describe, expect, it } from 'vitest';
import type { PantryItem } from '../../data/pantry.ts';
import { draftChanges, draftLowChanges, newDraft, zoneOf } from './addDrafts.ts';

const row = (p: Partial<PantryItem>) =>
  ({ id: 'row', ingredient_id: 'egg', raw_name: '雞蛋', zone: 'fridge', want_to_use_soon: false, running_low: false, expires_at: null, ...p }) as PantryItem;

describe('放哪裡的預設', () => {
  const draft = newDraft('d', { ingredient_id: 'egg', raw_name: '蛋' });
  it('名稱用字典的', () => expect(draft.name).toBe('雞蛋'));
  it('使用者選的 → 現在那一筆 → 上次選的 → 字典 → 常溫', () => {
    expect(zoneOf({ ...draft, zone: 'seasoning' }, row({ zone: 'freezer' }), { egg: 'pantry' })).toBe('seasoning');
    expect(zoneOf(draft, row({ zone: 'freezer' }), { egg: 'pantry' })).toBe('freezer');
    expect(zoneOf(draft, undefined, { egg: 'pantry' })).toBe('pantry');
    expect(zoneOf(draft, undefined, {})).toBe('fridge');
    expect(zoneOf(newDraft('c', { ingredient_id: null, raw_name: '紅藜醬' }), undefined, {})).toBe('pantry');
  });
});

describe('送出的內容', () => {
  it('沒有的食材：新增，帶畫面上的放哪裡', () => {
    const draft = newDraft('d', { ingredient_id: 'egg', raw_name: '雞蛋' });
    expect(draftChanges([draft], [], { egg: 'freezer' })).toEqual({
      update: [],
      add: [{ id: 'd', raw_name: '雞蛋', ingredient_id: 'egg', zone: 'freezer', want_to_use_soon: false, running_low: false, expires_at: null }],
    });
  });
  it('已經有的食材：卡片帶現在的設定、取消快用完了；修改和新增一起送', () => {
    const existing = row({ zone: 'freezer', want_to_use_soon: true, running_low: true, expires_at: '2026-12-06' });
    const draft = newDraft('d', existing, existing);
    expect(draft).toMatchObject({ want_to_use_soon: true, running_low: false, expires_at: '2026-12-06' });
    const out = draftChanges([{ ...draft, zone: 'fridge', expires_at: null }], [existing], {});
    const settings = { zone: 'fridge', want_to_use_soon: true, running_low: false, expires_at: null };
    expect(out.update).toEqual([{ id: 'row', ...settings }]);
    expect(out.add).toEqual([{ id: 'd', raw_name: '雞蛋', ingredient_id: 'egg', ...settings }]);
  });
  it('已經有的自訂食材：只修改，不多一筆', () => {
    const existing = row({ ingredient_id: null, raw_name: '紅藜醬', zone: 'pantry' });
    const out = draftChanges([newDraft('d', existing, existing)], [existing], {});
    expect(out.add).toEqual([]);
    expect(out.update).toHaveLength(1);
  });
});

describe('快用完了怎麼變', () => {
  it('廚房有的比原本那一筆；沒有的從「沒有」開始、用新增的 ID', () => {
    const existing = row({ running_low: true });
    const old = { ...newDraft('d1', existing, existing), running_low: true };
    const fresh = { ...newDraft('d2', { ingredient_id: 'milk', raw_name: '牛奶' }), running_low: true };
    expect(draftLowChanges([old, fresh], [existing])).toEqual([
      { id: 'row', raw_name: '雞蛋', ingredient_id: 'egg', was: true, now: true },
      { id: 'd2', raw_name: '牛奶', ingredient_id: 'milk', was: false, now: true },
    ]);
  });
});
