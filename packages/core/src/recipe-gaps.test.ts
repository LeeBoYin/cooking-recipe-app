import { describe, expect, it } from 'vitest';
import {
  filterRecipeAsks,
  RECIPE_CHAT_ASKS_PER_REPLY,
  RECIPE_CHAT_MAX_ASKS,
  RECIPE_CHAT_MAX_TURNS,
  RECIPE_LONG_STEP_CHARS,
  RECIPE_MAX_AMOUNT_GAPS,
  recipeGaps,
  type RecipeGapsInput,
} from './recipe-gaps.ts';

const complete: RecipeGapsInput = {
  title: '培根高麗菜',
  story: '很下飯。',
  tips: '培根很鹹，鹽少放。',
  servings: 2,
  ingredients: ['培根 4 片', '高麗菜 半顆'],
  steps: ['培根煎出油。', '放高麗菜炒軟。'],
};
const empty: RecipeGapsInput = { title: '', story: '', tips: '', servings: null, ingredients: [], steps: [] };
const recipe = (patch: Partial<RecipeGapsInput>): RecipeGapsInput => ({ ...complete, ...patch });

describe('常數', () => {
  it('照規格的上限', () => {
    expect([RECIPE_CHAT_MAX_ASKS, RECIPE_CHAT_MAX_TURNS, RECIPE_CHAT_ASKS_PER_REPLY]).toEqual([5, 10, 2]);
    expect([RECIPE_LONG_STEP_CHARS, RECIPE_MAX_AMOUNT_GAPS]).toEqual([80, 5]);
  });
});

describe('recipeGaps', () => {
  it('都填好了就沒有缺口', () => {
    expect(recipeGaps(complete)).toEqual([]);
  });

  it('空食譜：照主題表的順序', () => {
    expect(recipeGaps(empty)).toEqual([
      { topic: 'title' },
      { topic: 'method' },
      { topic: 'servings' },
      { topic: 'tips' },
      { topic: 'story' },
    ]);
  });

  it.each(['title', 'tips', 'story'] as const)('%s 空的或只有空白', (field) => {
    expect(recipeGaps(recipe({ [field]: '' }))).toEqual([{ topic: field }]);
    expect(recipeGaps(recipe({ [field]: ' 　\n' }))).toEqual([{ topic: field }]);
  });

  it('沒有份量', () => {
    expect(recipeGaps(recipe({ servings: null }))).toEqual([{ topic: 'servings' }]);
  });

  it('method：食材和步驟都沒有才算', () => {
    expect(recipeGaps(recipe({ ingredients: [] }))).toEqual([]);
    expect(recipeGaps(recipe({ steps: [] }))).toEqual([]);
    expect(recipeGaps(recipe({ ingredients: [' '], steps: [''] }))).toEqual([{ topic: 'method' }]);
  });

  it.each(['培根 4 片', '高麗菜 半顆', '蒜 2–3 瓣', '醬油 2大匙', '青菜一把', '雞蛋 2', '麵粉 1/2 杯', 'olive oil 1 tbsp'])(
    '有數量：%s',
    (line) => {
      expect(recipeGaps(recipe({ ingredients: [line] }))).toEqual([]);
    },
  );

  it.each(['黑胡椒 適量', '鹽 少許', '醬油', '五花肉', '三杯雞醬', '蔥 0 根', 'black pepper, to taste'])('沒有數量：%s', (line) => {
    expect(recipeGaps(recipe({ ingredients: [line] }))).toEqual([{ topic: 'amount', index: 1 }]);
  });

  it('amount 帶 1 起算的編號，空白項目不列但佔編號', () => {
    expect(recipeGaps(recipe({ ingredients: ['蛋 2 顆', '', '鹽 適量'] }))).toEqual([{ topic: 'amount', index: 3 }]);
  });

  it('剛好 5 樣全部列出，超過只列前 5 樣', () => {
    const names = ['鹽', '糖', '醬油', '米酒', '香油', '白胡椒'];
    const five = [1, 2, 3, 4, 5].map((index) => ({ topic: 'amount', index }));
    expect(recipeGaps(recipe({ ingredients: names.slice(0, 5) }))).toEqual(five);
    expect(recipeGaps(recipe({ ingredients: names }))).toEqual(five);
  });

  it('long_step：剛好 80 字不算，81 字才算', () => {
    expect(recipeGaps(recipe({ steps: ['炒'.repeat(80)] }))).toEqual([]);
    expect(recipeGaps(recipe({ steps: ['短。', '炒'.repeat(81)] }))).toEqual([{ topic: 'long_step', index: 2 }]);
  });

  it('long_step：前後空白不算，一個字元算一個字', () => {
    expect(recipeGaps(recipe({ steps: [`  ${'炒'.repeat(80)}\n`] }))).toEqual([]);
    expect(recipeGaps(recipe({ steps: ['𩵚'.repeat(80)] }))).toEqual([]);
  });

  it('不判斷 step_detail', () => {
    expect(recipeGaps(recipe({ steps: ['炒。'] }))).toEqual([]);
  });
});

describe('filterRecipeAsks', () => {
  const gappy = recipe({ servings: null, tips: '', ingredients: ['鹽 適量', '蛋 2 顆'], steps: ['炒'.repeat(81)] });

  it('是缺口的留下，物件原樣帶回、順序不變', () => {
    const asks = [
      { topic: 'servings', question: '幾個人吃？', options: ['1 人', '2 人'] },
      { topic: 'amount', index: 1, question: '鹽放多少？', options: ['一點', '很多'] },
    ];
    const out = filterRecipeAsks(asks, gappy, [], 5);
    expect(out).toEqual(asks);
    expect(out[0]).toBe(asks[0]);
  });

  it.each([
    { topic: 'title' },
    { topic: 'method' },
    { topic: 'servings' },
    { topic: 'amount', index: 1 },
    { topic: 'long_step', index: 1 },
    { topic: 'step_detail', index: 1 },
    { topic: 'tips' },
    { topic: 'story' },
  ])('每一種主題是缺口時可以問：$topic', (ask) => {
    const all = { ...empty, ingredients: ['鹽'], steps: ['炒'.repeat(81)] };
    const target = ask.topic === 'method' ? empty : all;
    expect(filterRecipeAsks([ask], target, [], 5)).toEqual([ask]);
  });

  it('丟掉已經不是缺口的主題', () => {
    const asks = [
      { topic: 'title' },
      { topic: 'method' },
      { topic: 'servings' },
      { topic: 'amount', index: 1 },
      { topic: 'long_step', index: 1 },
      { topic: 'tips' },
      { topic: 'story' },
    ];
    expect(filterRecipeAsks(asks, complete, [], 5)).toEqual([]);
  });

  it('amount、long_step 的編號要對得上缺口', () => {
    const asks = [
      { topic: 'amount', index: 2 },
      { topic: 'amount', index: 9 },
      { topic: 'amount' },
      { topic: 'long_step', index: 2 },
      { topic: 'long_step', index: null },
    ];
    expect(filterRecipeAsks(asks, gappy, [], 5)).toEqual([]);
  });

  it('超過列出上限的食材不能問', () => {
    const six = recipe({ ingredients: ['鹽', '糖', '醬油', '米酒', '香油', '白胡椒'] });
    expect(filterRecipeAsks([{ topic: 'amount', index: 6 }], six, [], 5)).toEqual([]);
  });

  it('step_detail 指到不存在或空白的步驟就丟掉', () => {
    const asks = [0, 3, -1, 1.5, null, undefined].map((index) => ({ topic: 'step_detail', index }));
    expect(filterRecipeAsks(asks, complete, [], 5)).toEqual([]);
    expect(filterRecipeAsks([{ topic: 'step_detail', index: 1 }], recipe({ steps: [' '] }), [], 5)).toEqual([]);
    expect(filterRecipeAsks([{ topic: 'step_detail', index: 2 }], complete, [], 5)).toEqual([{ topic: 'step_detail', index: 2 }]);
  });

  it('丟掉不認得的主題', () => {
    expect(filterRecipeAsks([{ topic: 'highlights' }], empty, [], 5)).toEqual([]);
  });

  it('問過或略過的不再問', () => {
    const asks = [{ topic: 'servings' }, { topic: 'amount', index: 1 }, { topic: 'step_detail', index: 1 }, { topic: 'tips' }];
    const asked = [{ topic: 'servings' }, { topic: 'amount', index: 1 }, { topic: 'step_detail', index: 1 }] as const;
    expect(filterRecipeAsks(asks, gappy, asked, 5)).toEqual([{ topic: 'tips' }]);
  });

  it('帶編號的主題：同主題不同編號可以再問', () => {
    const two = recipe({ ingredients: ['鹽', '糖'] });
    expect(filterRecipeAsks([{ topic: 'amount', index: 2 }], two, [{ topic: 'amount', index: 1 }], 5)).toHaveLength(1);
    expect(filterRecipeAsks([{ topic: 'step_detail', index: 2 }], two, [{ topic: 'step_detail', index: 1 }], 5)).toHaveLength(1);
  });

  it('不帶編號的主題：模型多給編號也算同一題', () => {
    expect(filterRecipeAsks([{ topic: 'servings', index: 0 }], gappy, [{ topic: 'servings' }], 5)).toEqual([]);
    expect(filterRecipeAsks([{ topic: 'servings', index: 0 }], gappy, [], 5)).toHaveLength(1);
  });

  it('同一次重複的題目只留第一個', () => {
    const asks = [{ topic: 'servings', index: 0 }, { topic: 'servings' }, { topic: 'tips' }];
    expect(filterRecipeAsks(asks, gappy, [], 5)).toEqual([asks[0], asks[2]]);
  });

  it('丟掉的題目不佔名額，一次最多 2 題', () => {
    const asks = [{ topic: 'title' }, { topic: 'servings' }, { topic: 'tips' }, { topic: 'long_step', index: 1 }];
    expect(filterRecipeAsks(asks, gappy, [], 5)).toEqual([{ topic: 'servings' }, { topic: 'tips' }]);
  });

  it('不超過還能問的題數', () => {
    const asks = [{ topic: 'servings' }, { topic: 'tips' }];
    expect(filterRecipeAsks(asks, gappy, [], 1)).toEqual([{ topic: 'servings' }]);
  });

  it.each([0, -1])('題數用完（%i）就沒有追問', (remaining) => {
    expect(filterRecipeAsks([{ topic: 'servings' }], gappy, [], remaining)).toEqual([]);
  });
});
