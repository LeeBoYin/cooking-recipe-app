import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { CheckedOutput } from '../../supabase/functions/background-jobs/organize.ts';
import { buildContext, deriveCandidates, type EvalCase, validateCaseFile } from './cases.ts';
import { changeKey, scoreCase, summarize } from './score.ts';

const BASE: EvalCase = {
  id: 'a', kind: 'follow', cook: { title: '媽媽的滷肉飯', body: '冰糖少放，加一顆蛋。' }, compare: [{ title: '滷肉飯', body: '冰糖 2 大匙，醬油。' }],
  ancestors: [], hasDish: false,
  expected: { dishId: 'lu-rou-fan', changes: [{ op: 'less', ingredientId: 'sugar' }, { op: 'add', ingredientId: 'egg' }], distance: 'tweak' },
};
const checked = (over: Partial<CheckedOutput>): CheckedOutput => ({ dishId: 'lu-rou-fan', suggestedName: null, changes: [], distance: 'tweak', dropped: 0, ...over });

Deno.test('示範評估集的格式正確、案例的 ID 都在字典裡', async () => {
  const raw = JSON.parse(await Deno.readTextFile(new URL('./cases.example.json', import.meta.url)));
  assertEquals(validateCaseFile(raw), []);
});

Deno.test('格式檢查：抓得到常見的標註錯誤，錯誤訊息不含案例文字', () => {
  const bad = { schemaVersion: 1, cases: [{ ...BASE, kind: 'solo', expected: { ...BASE.expected, dishId: 'no-such-dish', changes: [{ op: 'add', ingredientId: 'no-such' }] } }, { ...BASE, expected: { changes: [] } }, BASE, BASE] };
  const errors = validateCaseFile(bad);
  assert(errors.some((e) => e.includes('cases[0].compare')), 'solo 不能有比較對象');
  assert(errors.some((e) => e.includes('cases[0].expected.dishId')));
  assert(errors.some((e) => e.includes('cases[0].expected.changes[0].ingredientId')));
  assert(errors.some((e) => e.includes('cases[1].expected.dishId')) && errors.some((e) => e.includes('cases[1].expected.distance')));
  assert(errors.some((e) => e.includes('重複')));
  assert(errors.every((e) => !e.includes('滷肉飯')));
  assertEquals(validateCaseFile({ cases: [] }).length, 1);
});

Deno.test('比對鍵只看動作與字典 ID', () => {
  assertEquals(changeKey({ op: 'less', ingredientId: 'sugar', label: '少糖' } as never), 'less|sugar|||');
  assertEquals(changeKey({ op: 'replace', ingredientId: 'a', replacesIngredientId: 'b' }), 'replace|a|b||');
});

Deno.test('單筆計分：找全、多出、漏掉', () => {
  const s = scoreCase(BASE, { changes: [{ op: 'less', ingredientId: 'sugar' }, { op: 'add', ingredientId: 'truffle' }, { op: 'add', ingredientId: 'salt' }] },
    checked({ changes: [{ op: 'less', ingredientId: 'sugar', label: '少糖' }, { op: 'add', ingredientId: 'salt', label: '加鹽' }] }));
  assertEquals([s.changes.matched, s.changes.predicted, s.changes.expected], [1, 2, 2]);
  assertEquals(s.changes.fabricatedKeys, ['add|salt|||']);
  assertEquals(s.changes.missedKeys, ['add|egg|||']);
  assertEquals([s.changes.rawPredicted, s.changes.rawFabricated], [3, 2]);
  assert(s.dish.evaluated && s.dish.correct && s.distance.evaluated && s.distance.correct);
});

Deno.test('一道菜：字典沒有時要回 null；版本已經有 dish_id 的不評', () => {
  const nullCase: EvalCase = { ...BASE, id: 'n', expected: { dishId: null, changes: [], distance: 'same' } };
  const right = scoreCase(nullCase, { changes: [] }, checked({ dishId: null }));
  const wrong = scoreCase(nullCase, { changes: [] }, checked({ dishId: 'lu-rou-fan' }));
  assertEquals([right.dish.expectedNull, right.dish.correct, wrong.dish.correct], [true, true, false]);
  assertEquals(scoreCase({ ...BASE, hasDish: true }, { changes: [] }, checked({})).dish.evaluated, false);
});

Deno.test('distance：沒有比較對象時不評；差幾級', () => {
  const solo: EvalCase = { ...BASE, kind: 'solo', compare: [], expected: { dishId: 'lu-rou-fan', changes: [] } };
  assertEquals(scoreCase(solo, { changes: [] }, checked({ distance: null })).distance.evaluated, false);
  const far = scoreCase(BASE, { changes: [] }, checked({ distance: 'remix' }));
  assertEquals([far.distance.correct, far.distance.gap], [false, 2]);
});

Deno.test('總結：準確率、找全、憑空多出的比例（檢查前後）、分類', () => {
  const a = scoreCase(BASE, { changes: [{ op: 'less', ingredientId: 'sugar' }, { op: 'add', ingredientId: 'truffle' }] },
    checked({ changes: [{ op: 'less', ingredientId: 'sugar', label: '少糖' }] }));
  const b = scoreCase({ ...BASE, id: 'b', kind: 'solo', compare: [], expected: { dishId: null, changes: [] } }, { changes: [{ op: 'add', ingredientId: 'salt' }] },
    checked({ dishId: null, changes: [{ op: 'add', ingredientId: 'salt', label: '加鹽' }], distance: null }));
  const s = summarize([a, b, { id: 'c', kind: 'follow', failed: true, error: 'upstream_error' }]);
  assertEquals([s.cases, s.failedCases], [3, 1]);
  assertEquals(s.changes.precision, 0.5); // 2 個標出來、1 個是真的
  assertEquals(s.changes.recall, 0.5); // 2 個真的改動、找到 1 個
  assertEquals(s.changes.fabricatedRate, 0.5);
  assertEquals(s.changes.rawFabricatedRate, 2 / 3);
  assertEquals(s.changes.casesWithFabricated, 1);
  assertEquals([s.dish.evaluated, s.dish.accuracy, s.dish.nullAccuracy], [2, 1, 1]);
  assertEquals(s.byKind.follow.recall, 0.5);
  assertEquals(summarize([]).changes.precision, null);
});

Deno.test('案例 → 送給 AI 的內容：從字典挑候選；指定候選時照指定', () => {
  const ctx = buildContext(BASE);
  assert(ctx.dishes.some((d) => d.id === 'lu-rou-fan'));
  assert(ctx.ingredients.some((i) => i.id === 'sugar') && ctx.ingredients.some((i) => i.id === 'egg'));
  assert(ctx.compare_ids.length === 1 && ctx.has_dish === false);
  const fixed = buildContext({ ...BASE, candidates: { dishes: ['kong-rou-fan'], ingredients: ['sugar'], techniques: [], equipment: [] } });
  assertEquals(fixed.dishes.map((d) => d.id), ['kong-rou-fan']);
  assertEquals(fixed.ingredients.map((i) => i.id), ['sugar']);
  assertEquals(deriveCandidates({ ...BASE, hasDish: true }).ingredients.length > 0, true);
  assertEquals(buildContext({ ...BASE, hasDish: true }).dishes, []);
});
