import { describe, expect, it } from 'vitest';
import type { MyDish } from '../../data/cooks.ts';
import type { Ancestor } from '../../data/links.ts';
import { bodyLengthClass, canPublish, defaultCookedOn, discardNeedsConfirm, exitDelta, findDishGroup, leaveFirstStep, MAX_PHOTOS, movePhoto, recordStepPath, recordWritePath, resolveVersion, takePicked, wishIsDone, wishPickEffect } from './model.ts';

const dish = (over: Partial<MyDish>): MyDish => ({
  group_key: 'g', dish_id: 'braised-pork', dish_name: '紅燒肉', cover_cook_id: 'c', cover_photo_id: null, cover_thumb_path: null,
  last_cook_id: 'c', last_cooked_on: '2026-12-01', last_title: '阿嬤的紅燒肉', first_cooked_on: '2026-11-01', cook_count: 2,
  versions: [{ version_id: 'v1', label: null, name: '紅燒肉', starred: false, cook_count: 2, branched: false }], ...over,
});

describe('takePicked', () => {
  it('超過 10 張只收前面的', () => {
    expect(takePicked(8, [1, 2, 3, 4])).toEqual({ take: [1, 2], overflow: true });
    expect(takePicked(0, [1, 2])).toEqual({ take: [1, 2], overflow: false });
    expect(takePicked(MAX_PHOTOS, [1])).toEqual({ take: [], overflow: true });
  });
});

describe('movePhoto', () => {
  it('把一張移到另一個位置，不改原陣列', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(movePhoto(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(movePhoto(list, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(movePhoto(list, 1, 1)).toEqual(list);
    expect(list).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('findDishGroup / resolveVersion', () => {
  const dishes = [dish({})];
  it('菜名和字典名稱或最近一筆的菜名一樣（不分全半形、空白）', () => {
    expect(findDishGroup(dishes, ' 紅燒肉 ')?.group_key).toBe('g');
    expect(findDishGroup(dishes, '阿嬤的紅燒肉')?.group_key).toBe('g');
    expect(findDishGroup(dishes, '滷肉飯')).toBeNull();
    expect(findDishGroup(dishes, '')).toBeNull();
  });
  it('沒特別選：做過就接在最前面的版本，沒做過就新建', () => {
    expect(resolveVersion({ kind: 'auto' }, dishes, '紅燒肉', 'new')).toEqual({ id: 'v1' });
    expect(resolveVersion({ kind: 'auto' }, dishes, '滷肉飯', 'new')).toEqual({ id: 'new', new: true });
  });
  it('指定版本或另開版本', () => {
    expect(resolveVersion({ kind: 'existing', id: 'v9' }, dishes, '', 'new')).toEqual({ id: 'v9' });
    expect(resolveVersion({ kind: 'branch', id: 'b', label: '快速版', from: 'v1' }, dishes, '', 'new')).toEqual({
      id: 'b', new: true, label: '快速版', branched_from: 'v1',
    });
  });
});

describe('canPublish', () => {
  it('要有菜名、1–10 張、全部傳完', () => {
    expect(canPublish({ title: '紅燒肉', photoCount: 1, allUploaded: true })).toBe(true);
    expect(canPublish({ title: ' ', photoCount: 1, allUploaded: true })).toBe(false);
    expect(canPublish({ title: 'a', photoCount: 0, allUploaded: true })).toBe(false);
    expect(canPublish({ title: 'a', photoCount: 1, allUploaded: false })).toBe(false);
  });
});

describe('bodyLengthClass', () => {
  it('沒寫、短、長，分界 50 字', () => {
    expect(bodyLengthClass('  ')).toBe('none');
    expect(bodyLengthClass('好吃')).toBe('short');
    expect(bodyLengthClass('字'.repeat(49))).toBe('short');
    expect(bodyLengthClass('字'.repeat(50))).toBe('long');
  });
});

describe('離開發紀錄', () => {
  it('第一步：之前就存在的草稿直接離開', () => {
    expect(leaveFirstStep({ isNewDraft: false, hasContent: true })).toBe('leave_saved');
    expect(leaveFirstStep({ isNewDraft: false, hasContent: false })).toBe('leave_saved');
  });
  it('第一步：新草稿有內容要問，沒內容直接離開', () => {
    expect(leaveFirstStep({ isNewDraft: true, hasContent: true })).toBe('ask');
    expect(leaveFirstStep({ isNewDraft: true, hasContent: false })).toBe('leave');
  });
  it('退幾頁：有墊頁就退，沒有就回 null', () => {
    expect(exitDelta(3, 1)).toBe(-1);
    expect(exitDelta(0, 1)).toBeNull();
    expect(exitDelta(2, 2)).toBe(-2);
    expect(exitDelta(1, 2)).toBeNull();
    expect(exitDelta(0, 2)).toBeNull();
  });
  it('網址', () => {
    expect(recordStepPath('a')).toBe('/record/a');
    expect(recordWritePath('a')).toBe('/record/a/write');
  });
});

describe('discardNeedsConfirm', () => {
  it('這次才開、還沒有照片：直接離開', () => {
    expect(discardNeedsConfirm({ isNewDraft: true, hasPhotos: false })).toBe(false);
  });
  it('有照片或之前就存在的草稿：先確認', () => {
    expect(discardNeedsConfirm({ isNewDraft: true, hasPhotos: true })).toBe(true);
    expect(discardNeedsConfirm({ isNewDraft: false, hasPhotos: false })).toBe(true);
  });
});

describe('defaultCookedOn', () => {
  const at = (m: number, d: number) => new Date(2026, m - 1, d, 12).toISOString();
  it('照片最早的拍攝日期', () => {
    expect(defaultCookedOn([at(12, 3), at(11, 20), null], '2026-12-04')).toBe('2026-11-20');
  });
  it('晚於今天的不算', () => {
    expect(defaultCookedOn([at(12, 9), at(12, 3)], '2026-12-04')).toBe('2026-12-03');
    expect(defaultCookedOn([at(12, 9)], '2026-12-04')).toBe('2026-12-04');
  });
  it('都沒有拍攝時間就用今天', () => {
    expect(defaultCookedOn([], '2026-12-04')).toBe('2026-12-04');
    expect(defaultCookedOn([null, undefined, 'not a date'], '2026-12-04')).toBe('2026-12-04');
  });
});

describe('從想做挑', () => {
  const anc = { id: 'an1' } as Ancestor;
  const wish = { ancestors: anc, source_cook_id: 'friend-cook', cooked: null };
  it('帶進網址與接著做', () => {
    expect(wishPickEffect(wish, { sources: [], continueId: null })).toEqual({ ancestor: anc, continueId: 'friend-cook' });
  });
  it('已經有的不重複加、不換掉朋友', () => {
    expect(wishPickEffect(wish, { sources: [anc], continueId: 'other' })).toEqual({ ancestor: null, continueId: null });
  });
  it('做過了的不再帶接著做', () => {
    expect(wishPickEffect({ ...wish, cooked: {} }, { sources: [], continueId: null }).continueId).toBeNull();
    expect(wishIsDone({ cooked: {} })).toBe(true);
    expect(wishIsDone({ cooked: null })).toBe(false);
  });
  it('沒有來源就什麼都不帶', () => {
    expect(wishPickEffect({ ancestors: null, source_cook_id: null, cooked: null }, { sources: [], continueId: null })).toEqual({ ancestor: null, continueId: null });
  });
});
