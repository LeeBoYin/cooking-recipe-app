import { describe, expect, it } from 'vitest';
import {
  buildPatch,
  cookedAtToSave,
  cookedDateOf,
  formFromRecipe,
  noonIn,
  emptyForm,
  hasContent,
  isBlank,
  knownHighlights,
  overBy,
  overLimit,
  patchToSave,
  photosChanged,
  recordProgress,
  startingForm,
  toFields,
  toIngredient,
  toPhotoInputs,
  type EditorForm,
  type EditorPhoto,
} from './model.ts';
import type { Photo } from '../../data/photos.ts';
import type { Recipe } from '../../data/recipes.ts';

const photo = (id: string): EditorPhoto => ({ id, width: 1200, height: 900 });
const base = (): EditorForm => ({ ...emptyForm(), title: '紅燒肉' });

describe('knownHighlights', () => {
  it('不認得的代碼略過、不報錯', () => {
    expect(knownHighlights(['improved', 'something_new', 'festive'])).toEqual(['improved', 'festive']);
    expect(knownHighlights(null)).toEqual([]);
  });
});

describe('overBy', () => {
  it('用字元數算，中文與表情符號都算一個字', () => {
    expect(overBy('一二三四五', 3)).toBe(2);
    expect(overBy('😋😋', 2)).toBe(0);
    expect(overBy('', 80)).toBe(0);
  });
});

describe('buildPatch', () => {
  it('沒改就是空的', () => {
    expect(buildPatch(base(), base())).toEqual({});
  });
  it('只送有改的欄位', () => {
    const current = { ...base(), story: '阿嬤的味道', highlights: ['improved' as const] };
    expect(buildPatch(base(), current)).toEqual({ story: '阿嬤的味道', highlights: ['improved'] });
  });
  it('清空的文字送 null', () => {
    expect(buildPatch(base(), { ...base(), title: '  ' })).toEqual({ title: null });
  });
  it('步驟依順序編號，空白的食材不送', () => {
    const current = {
      ...base(),
      steps: [
        { id: 's1', text: '燙過' },
        { id: 's2', text: '' },
      ],
      ingredients: [
        { id: 'i1', text: ' 五花肉 600 克 ' },
        { id: 'i2', text: '' },
      ],
    };
    const patch = buildPatch(base(), current);
    expect(patch.steps).toEqual([
      { id: 's1', order: 0, text: '燙過' },
      { id: 's2', order: 1, text: '' },
    ]);
    expect(patch.ingredients).toEqual([{ id: 'i1', raw_text: '五花肉 600 克', name: '五花肉', ingredient_id: 'pork-belly', amount: 600, unit: 'g', optional: false }]);
  });
  it('難易度：作者設定的是 author，AI 估的帶 estimated_from', () => {
    const d = { ingredients: 2, equipment: 1, time: 4, technique: 2, failure_risk: 3 };
    expect(buildPatch(base(), { ...base(), difficulty: { values: d, source: 'author' } }).difficulty).toEqual({ ...d, source: 'author' });
    expect(buildPatch(base(), { ...base(), difficulty: { values: d, source: 'ai', estimatedFrom: 'recipe' } }).difficulty).toEqual({ ...d, source: 'ai', estimated_from: 'recipe' });
  });
});

describe('照片清單', () => {
  const form = (): EditorForm => ({
    ...base(),
    photos: [photo('a'), photo('b')],
    steps: [{ id: 's1', text: '', photo: photo('c') }, { id: 's2', text: '' }],
  });
  const all = () => true;

  it('上方照片依序，接著是步驟照片', () => {
    expect(toPhotoInputs(form(), all).map((p) => [p.id, p.owner_type, p.owner_id])).toEqual([
      ['a', 'recipe', undefined],
      ['b', 'recipe', undefined],
      ['c', 'recipe_step', 's1'],
    ]);
  });
  it('還沒傳完的先不放', () => {
    expect(toPhotoInputs(form(), (id) => id !== 'b').map((p) => p.id)).toEqual(['a', 'c']);
  });
  it('調換順序、移除都算有改', () => {
    const saved = form();
    expect(photosChanged(saved, form(), all)).toBe(false);
    expect(photosChanged(saved, { ...form(), photos: [photo('b'), photo('a')] }, all)).toBe(true);
    expect(photosChanged(saved, { ...form(), photos: [photo('a')] }, all)).toBe(true);
  });
  it('剛選、還沒傳完的照片不算有改', () => {
    const current = { ...form(), photos: [...form().photos, photo('new')] };
    expect(photosChanged(form(), current, (id) => id !== 'new')).toBe(false);
    expect(photosChanged(form(), current, all)).toBe(true);
  });
});

describe('發佈與空白判斷', () => {
  it('有照片和菜名才能發佈', () => {
    expect(hasContent(emptyForm())).toBe(false);
    expect(hasContent({ ...emptyForm(), title: '番茄炒蛋' })).toBe(false);
    expect(hasContent({ ...emptyForm(), photos: [photo('a')] })).toBe(false);
    expect(hasContent({ ...emptyForm(), title: '  ', photos: [photo('a')] })).toBe(false);
    expect(hasContent({ ...emptyForm(), title: '番茄炒蛋', photos: [photo('a')] })).toBe(true);
    expect(hasContent({ ...emptyForm(), title: '番茄炒蛋', steps: [{ id: 's', text: '', photo: photo('a') }] })).toBe(true);
  });
  it('什麼都沒寫不留空草稿', () => {
    expect(isBlank(emptyForm())).toBe(true);
    expect(isBlank({ ...emptyForm(), steps: [{ id: 's', text: '' }] })).toBe(true);
    expect(isBlank({ ...emptyForm(), tips: '小心燙' })).toBe(false);
  });
  it('字太多', () => {
    expect(overLimit(base())).toBeNull();
    expect(overLimit({ ...base(), title: 'a'.repeat(86) })).toEqual({ field: 'title', over: 6 });
  });
});

describe('toIngredient：存檔時解析食材', () => {
  it('標準食材、數量、單位', () => {
    expect(toIngredient('a', '蒜 2–3 瓣')).toEqual({ id: 'a', raw_text: '蒜 2–3 瓣', name: '蒜', ingredient_id: 'garlic', amount: 2, amount_max: 3, unit: 'clove', optional: false });
    expect(toIngredient('b', '醬油 2 大匙')).toMatchObject({ ingredient_id: 'soy-sauce', amount: 2, unit: 'tbsp' });
    expect(toIngredient('c', '鹽 適量')).toEqual({ id: 'c', raw_text: '鹽 適量', name: '鹽', ingredient_id: 'salt', unit: 'to_taste', optional: false });
    expect(toIngredient('d', '豬絞肉 300 克')).toMatchObject({ ingredient_id: 'ground-pork', amount: 300, unit: 'g' });
  });
  it('對不到字典的食材沒有 ingredient_id，數量照解析', () => {
    expect(toIngredient('e', '阿嬤的辣醬 1 大匙')).toEqual({ id: 'e', raw_text: '阿嬤的辣醬 1 大匙', name: '阿嬤的辣醬', amount: 1, unit: 'tbsp', optional: false });
  });
});

describe('recordProgress（放棄時做到哪）', () => {
  it('依有沒有內容分四段，只看有沒有、不看內容', () => {
    const f = emptyForm();
    expect(recordProgress(f)).toBe('blank');
    expect(recordProgress({ ...f, photos: [photo('a')] })).toBe('photo');
    expect(recordProgress({ ...f, photos: [photo('a')], title: '紅燒肉' })).toBe('text');
    expect(recordProgress({ ...f, title: '紅燒肉', tips: '小火' })).toBe('method');
  });
});

describe('匯入的來源', () => {
  const source = { type: 'url', url: 'https://example.com/r', name: 'Example' } as const;
  it('新食譜帶來源：第一次存的變更裡有 source，之後不再重送', () => {
    const saved = startingForm(2, undefined, undefined);
    const current = startingForm(2, '烤雞', undefined, source);
    expect(buildPatch(saved, current).source).toEqual(source);
    expect(buildPatch(current, { ...current, title: '烤雞二號' }).source).toBeUndefined();
  });
  it('沒有來源的食譜 source 是 null', () => {
    expect(toFields(emptyForm()).source).toBeNull();
  });
});

describe('做的日期', () => {
  const now = new Date('2026-11-29T01:00:00Z'); // 台北 11/29 09:00
  const created = '2026-11-20T10:00:00.123456+00:00';
  const taken = '2026-11-18T11:30:00.000Z';
  const shot = (id: string, takenAt?: string): EditorPhoto => ({ ...photo(id), ...(takenAt ? { takenAt } : {}) });
  const recipe = (cooked_at: string | null) =>
    ({ title: '', story: null, servings: 2, ingredients: [], steps: [], tips: null, highlights: [], difficulty: null, visibility: 'friends', source: null, created_at: created, cooked_at }) as unknown as Recipe;
  const row = (takenAt: string) => ({ id: 'p', owner_type: 'recipe', owner_id: 'r', width: 1, height: 1, taken_at: takenAt, thumb_path: 't', storage_path: 's' }) as unknown as Photo;

  it('預設用照片順序裡第一張讀得到的拍攝時間', () => {
    expect(cookedAtToSave(null, [shot('a'), shot('b', taken)], recipe(null), now)).toBe(taken);
  });
  it('沒有照片時間就用建立時間；還沒建立先不送', () => {
    expect(cookedAtToSave(null, [], recipe(null), now)).toBe(created);
    expect(cookedAtToSave(null, [], null, now)).toBeUndefined();
  });
  it('寫成未來的拍攝時間不算', () => {
    expect(cookedAtToSave(null, [shot('a', '2027-01-01T00:00:00Z')], recipe(null), now)).toBe(created);
  });
  it('原本是自動帶的，放了照片就跟著照片', () => {
    expect(cookedAtToSave(null, [shot('a', taken)], recipe(created), now)).toBe(taken);
  });
  it('作者改過的日期不被照片蓋掉', () => {
    const chosen = '2026-11-01T04:00:00.000Z';
    expect(cookedAtToSave(chosen, [shot('a', taken)], recipe(null), now)).toBe(chosen);
    expect(cookedAtToSave(chosen, [shot('a', taken)], recipe(chosen), now)).toBeUndefined();
  });
  it('和存的一樣（寫法不同）就不送', () => {
    expect(cookedAtToSave(null, [shot('a', taken)], recipe('2026-11-18T11:30:00+00:00'), now)).toBeUndefined();
  });
  it('重新打開時分得出日期是不是作者改的', () => {
    expect(formFromRecipe(recipe(null), []).cookedAt).toBeNull();
    expect(formFromRecipe(recipe(created), [row(taken)]).cookedAt).toBeNull();
    expect(formFromRecipe(recipe(taken), [row(taken)]).cookedAt).toBeNull();
    expect(formFromRecipe(recipe('2026-11-01T04:00:00+00:00'), [row(taken)]).cookedAt).toBe('2026-11-01T04:00:00+00:00');
  });
  it('顯示的日期依廚房時區', () => {
    const form = { ...base(), photos: [shot('a', '2026-11-18T18:00:00Z')] };
    expect(cookedDateOf(form, created, 'Asia/Taipei', now)).toBe('2026-11-19');
    expect(cookedDateOf(form, created, 'America/Los_Angeles', now)).toBe('2026-11-18');
    expect(cookedDateOf(base(), undefined, 'Asia/Taipei', now)).toBe('2026-11-29');
  });
  it('選的日期存成廚房時區的中午；今天還沒到中午就用現在', () => {
    expect(noonIn('2026-11-10', 'Asia/Taipei', now)).toBe('2026-11-10T04:00:00.000Z');
    expect(noonIn('2026-07-10', 'America/Los_Angeles', now)).toBe('2026-07-10T19:00:00.000Z');
    expect(noonIn('2026-11-29', 'Asia/Taipei', now)).toBe(now.toISOString());
  });
});

describe('patchToSave', () => {
  const stored = (servings: number | null) => ({ servings }) as unknown as Recipe;

  it('第一次存檔送出沒動過的預設份量', () => {
    expect(patchToSave(startingForm(4, undefined, undefined), startingForm(4, '紅燒肉', undefined), null)).toEqual({ title: '紅燒肉', servings: 4 });
  });
  it('匯入沒寫份量的也送畫面上的預設值', () => {
    const imported = startingForm(3, '湯', { servings: 3, servingsIsDefault: true, ingredients: [], steps: [], tips: '' });
    expect(patchToSave(startingForm(3, undefined, undefined), imported, null).servings).toBe(3);
  });
  it('資料庫還沒有份量的食譜，下一次存檔補上', () => {
    expect(patchToSave(base(), base(), stored(null))).toEqual({ servings: 2 });
  });
  it('已經有份量、沒改就不送', () => {
    expect(patchToSave(base(), base(), stored(2))).toEqual({});
  });
});
