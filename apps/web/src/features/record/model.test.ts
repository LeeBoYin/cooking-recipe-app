import { describe, expect, it } from 'vitest';
import type { MyDish } from '../../data/cooks.ts';
import type { Ancestor } from '../../data/links.ts';
import { bodyLengthClass, canPublish, defaultCookedOn, discardNeedsConfirm, exitDelta, findDishGroup, leaveFirstStep, MAX_PHOTOS, movePhoto, recordStepPath, recordWritePath, resolveVersion, resolveDishLink, findCloseDish, pickDish, effectivePick, lastDoneParts, dishOfVersion, takePicked, type DishLink, type VersionPick, autoWishId, wishIsDone, wishPickEffect, openingStep, recordOrder, stepDepth, withRecordOrder } from './model.ts';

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

describe('findDishGroup', () => {
  const dishes = [dish({})];
  it('菜名和字典名稱或最近一筆的菜名一樣（不分全半形、空白）', () => {
    expect(findDishGroup(dishes, ' 紅燒肉 ')?.group_key).toBe('g');
    expect(findDishGroup(dishes, '阿嬤的紅燒肉')?.group_key).toBe('g');
    expect(findDishGroup(dishes, '滷肉飯')).toBeNull();
    expect(findDishGroup(dishes, '')).toBeNull();
  });
});

const tomato = dish({
  group_key: 'tomato', dish_id: 'tomato-egg', dish_name: '番茄炒蛋', last_title: '番茄炒蛋 快速',
  versions: [
    { version_id: 'tv1', label: null, name: '番茄炒蛋', starred: false, cook_count: 2, branched: false },
    { version_id: 'tv2', label: '快速版', name: '快速版', starred: false, cook_count: 1, branched: true },
  ],
});
const unknown = dish({
  group_key: 'cong', dish_id: null, dish_name: null, last_title: '蔥油餅', versions: [{ version_id: 'cv1', label: null, name: '蔥油餅', starred: false, cook_count: 1, branched: false }],
});
const auto: VersionPick = { kind: 'auto' };
const link = (over: Partial<Parameters<typeof resolveDishLink>[0]>) =>
  resolveDishLink({ dishes: [tomato, unknown], title: '', dictName: null, pick: auto, notSameKey: null, prev: null, ...over });

describe('findCloseDish', () => {
  it('菜名裡有字典菜名，而且那道菜自己做過', () => {
    expect(findCloseDish([tomato], '蕃茄炒蛋', '番茄炒蛋')?.group_key).toBe('tomato');
    expect(findCloseDish([tomato], '蕃茄炒蛋', null)).toBeNull();
    expect(findCloseDish([tomato], '麻婆豆腐', '麻婆豆腐')).toBeNull();
  });
  it('AI 還沒認出來的菜：互相包含，短的至少 2 個字', () => {
    expect(findCloseDish([unknown], '蔥油餅 加蛋', null)?.group_key).toBe('cong');
    expect(findCloseDish([unknown], '油餅', null)?.group_key).toBe('cong');
    expect(findCloseDish([unknown], '餅', null)).toBeNull();
    expect(findCloseDish([dish({ dish_name: null, last_title: '蛋' })], '蛋', null)).toBeNull();
  });
  it('好幾道都接近時取最近做的（陣列前面的）', () => {
    const a = dish({ group_key: 'a', dish_name: null, last_title: '蔥油餅' });
    const b = dish({ group_key: 'b', dish_name: null, last_title: '蔥油餅加蛋' });
    expect(findCloseDish([a, b], '蔥油餅加蛋捲', null)?.group_key).toBe('a');
  });
});

describe('resolveDishLink', () => {
  it('菜名一樣：自動接上；都沒有就是新的菜', () => {
    expect(link({ title: '番茄炒蛋' })).toMatchObject({ kind: 'joined', how: 'same', dish: { group_key: 'tomato' } });
    expect(link({ title: '番茄炒蛋 快速' })).toMatchObject({ kind: 'joined', how: 'same' });
    expect(link({ title: '麻婆豆腐' })).toEqual({ kind: 'new' });
  });
  it('很接近：問一句', () => {
    expect(link({ title: '蕃茄炒蛋', dictName: '番茄炒蛋' })).toMatchObject({ kind: 'ask', dish: { group_key: 'tomato' } });
    expect(link({ title: '蔥油餅加蛋' })).toMatchObject({ kind: 'ask', dish: { group_key: 'cong' } });
  });
  it('回答過「不是」的那道菜不再問，但菜名一樣仍自動接上', () => {
    expect(link({ title: '蕃茄炒蛋', dictName: '番茄炒蛋', notSameKey: 'tomato' })).toEqual({ kind: 'new' });
    expect(link({ title: '番茄炒蛋', notSameKey: 'tomato' })).toMatchObject({ kind: 'joined', how: 'same' });
  });
  it('清空菜名保留原本的結果', () => {
    const prev: DishLink = { kind: 'ask', dish: tomato };
    expect(link({ title: '  ', prev })).toBe(prev);
    expect(link({ title: '' })).toEqual({ kind: 'new' });
  });
  it('自己選的：菜名沒改就一直接著，改了仍一樣或很接近也接著，對不上才取消', () => {
    const pick = pickDish(tomato, '番茄炒蛋 快速', true);
    expect(link({ title: '番茄炒蛋 快速', pick })).toMatchObject({ kind: 'joined', how: 'confirmed' });
    expect(link({ title: '番茄炒蛋', pick })).toMatchObject({ kind: 'joined', how: 'confirmed' });
    expect(link({ title: '蕃茄炒蛋', dictName: '番茄炒蛋', pick })).toMatchObject({ kind: 'joined', how: 'confirmed' });
    expect(link({ title: '麻婆豆腐', pick })).toEqual({ kind: 'new' });
  });
  it('又做了一次：版本的菜名和整道菜最近一筆不一樣也接著', () => {
    const pick: VersionPick = { kind: 'existing', id: 'tv1', atTitle: '番茄炒蛋舊寫法' };
    expect(link({ title: '番茄炒蛋舊寫法', pick })).toMatchObject({ kind: 'joined', how: 'picked' });
    expect(link({ title: '番茄炒蛋舊寫法 2', pick })).toEqual({ kind: 'new' });
  });
  it('版本已經不在了（那道菜唯一的一筆被刪掉）就重新判斷', () => {
    const pick: VersionPick = { kind: 'existing', id: 'gone', atTitle: '番茄炒蛋' };
    expect(dishOfVersion([tomato], 'gone')).toBeNull();
    expect(link({ title: '麻婆豆腐', pick })).toEqual({ kind: 'new' });
    expect(link({ title: '番茄炒蛋', pick })).toMatchObject({ kind: 'joined', how: 'same' });
  });
});

describe('resolveVersion', () => {
  const joined: DishLink = { kind: 'joined', dish: tomato, how: 'same' };
  it('沒特別選：接在最前面的版本；沒接上就新建', () => {
    expect(resolveVersion(joined, auto, 'new')).toEqual({ id: 'tv1' });
    expect(resolveVersion({ kind: 'new' }, auto, 'new')).toEqual({ id: 'new', new: true });
    expect(resolveVersion({ kind: 'ask', dish: tomato }, auto, 'new')).toEqual({ id: 'new', new: true });
  });
  it('指定版本或另開版本', () => {
    expect(resolveVersion(joined, { kind: 'existing', id: 'tv2', atTitle: '' }, 'new')).toEqual({ id: 'tv2' });
    expect(resolveVersion(joined, { kind: 'branch', id: 'b', label: '快速版', from: 'tv1', atTitle: '' }, 'new')).toEqual({
      id: 'b', new: true, label: '快速版', branched_from: 'tv1',
    });
  });
  it('選的版本不在這道菜裡就當沒選', () => {
    expect(effectivePick(joined, { kind: 'existing', id: 'other', atTitle: '' })).toEqual(auto);
    expect(resolveVersion(joined, { kind: 'existing', id: 'other', atTitle: '' }, 'new')).toEqual({ id: 'tv1' });
  });
});

describe('lastDoneParts', () => {
  it('今年不寫年份，往年寫年份', () => {
    const now = new Date('2026-12-04T00:00:00');
    expect(lastDoneParts('2026-11-20', now)).toEqual({ year: null, month: 11, day: 20 });
    expect(lastDoneParts('2025-11-20', now)).toEqual({ year: 2025, month: 11, day: 20 });
  });
});

describe('canPublish', () => {
  it('要有菜名、1–10 張（照片還沒傳完也能按）', () => {
    expect(canPublish({ title: '紅燒肉', photoCount: 1 })).toBe(true);
    expect(canPublish({ title: ' ', photoCount: 1 })).toBe(false);
    expect(canPublish({ title: 'a', photoCount: 0 })).toBe(false);
    expect(canPublish({ title: 'a', photoCount: 11 })).toBe(false);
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

describe('兩步的順序', () => {
  const draft = { state: null, isWrite: false, hasPhotos: true, title: '紅燒肉' };
  it('有照片和菜名的草稿先看到寫內容，缺一個就先整理照片', () => {
    expect(openingStep(draft)).toBe('write');
    expect(openingStep({ ...draft, title: '' })).toBe('photos');
    expect(openingStep({ ...draft, hasPhotos: false })).toBe('photos');
  });
  it('直接打開寫內容的網址：先看到寫內容', () => {
    expect(openingStep({ ...draft, isWrite: true, title: '' })).toBe('write');
  });
  it('已經記過順序（重新整理）就不動', () => {
    expect(openingStep({ ...draft, state: withRecordOrder(null, 'photos') })).toBeNull();
    expect(openingStep({ ...draft, state: withRecordOrder(null, 'write') })).toBeNull();
  });
  it('順序記在 state 裡，原本的內容留著；沒記過或認不得是 null', () => {
    expect(withRecordOrder({ title: 'a' }, 'write')).toEqual({ title: 'a', recordOrder: 'write' });
    expect(recordOrder(withRecordOrder(null, 'write'))).toBe('write');
    for (const state of [null, undefined, 'x', {}, { recordOrder: 'other' }]) expect(recordOrder(state)).toBeNull();
  });
  it('先看到的那一頁是第 1 層，疊上去的是第 2 層', () => {
    expect([stepDepth('photos', 'photos'), stepDepth('photos', 'write')]).toEqual([1, 2]);
    expect([stepDepth('write', 'write'), stepDepth('write', 'photos')]).toEqual([1, 2]);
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
  const wish = { title: '三杯雞', ancestors: anc, source_cook_id: 'friend-cook', cooked: null };
  it('帶進網址與接著做', () => {
    expect(wishPickEffect(wish, { title: '', sources: [], continueId: null })).toEqual({ title: '三杯雞', ancestor: anc, continueId: 'friend-cook' });
  });
  it('已經有的不重複加、不換掉朋友', () => {
    expect(wishPickEffect(wish, { title: '我的三杯雞', sources: [anc], continueId: 'other' })).toEqual({ title: null, ancestor: null, continueId: null });
  });
  it('做過了的不再帶接著做', () => {
    expect(wishPickEffect({ ...wish, cooked: {} }, { title: '', sources: [], continueId: null }).continueId).toBeNull();
    expect(wishIsDone({ cooked: {} })).toBe(true);
    expect(wishIsDone({ cooked: null })).toBe(false);
  });
  it('沒有來源就什麼都不帶', () => {
    expect(wishPickEffect({ ...wish, ancestors: null, source_cook_id: null }, { title: '  ', sources: [], continueId: null })).toEqual({ title: '三杯雞', ancestor: null, continueId: null });
  });
});

describe('autoWishId', () => {
  const fromThis = { wishId: 'w', relation: 'from_this' as const };
  it('從那一筆收進來的想做自動帶入', () => {
    expect(autoWishId('c', fromThis, { wishId: null, continueId: 'c' })).toBe('w');
  });
  it('只是同一道菜、或沒有想做時不帶', () => {
    expect(autoWishId('c', { wishId: 'w', relation: 'same_dish' }, { wishId: null, continueId: 'c' })).toBeNull();
    expect(autoWishId('c', { wishId: 'w', relation: 'same_name' }, { wishId: null, continueId: 'c' })).toBeNull();
    expect(autoWishId('c', null, { wishId: null, continueId: 'c' })).toBeNull();
  });
  it('已經挑了別則想做、或朋友已經拿掉換掉時不帶', () => {
    expect(autoWishId('c', fromThis, { wishId: 'other', continueId: 'c' })).toBeNull();
    expect(autoWishId('c', fromThis, { wishId: null, continueId: null })).toBeNull();
    expect(autoWishId('c', fromThis, { wishId: null, continueId: 'd' })).toBeNull();
  });
});
