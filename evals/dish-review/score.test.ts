import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { Suggestion } from '../../supabase/functions/background-jobs/dish-review.ts';
import { buildDictionary, buildNames, type DishReviewCase, score, validateCases } from './score.ts';

const CASES: DishReviewCase[] = JSON.parse(await Deno.readTextFile(new URL('./cases.json', import.meta.url))).cases;
const answer = (c: DishReviewCase, over: Partial<Suggestion> = {}): Suggestion => ({
  key: c.id, kind: c.kind, dish_id: c.dishId ?? null, new_name: null, reason: '', issue: null, issue_dish_id: null, ...over,
});

Deno.test('考題：格式正確、不在字典裡、候選裡有正確答案，四種分類都有', () => {
  assertEquals(validateCases(CASES), []);
  assert(CASES.length >= 60);
  assertEquals(new Set(CASES.map((c) => c.kind)).size, 4);
});

Deno.test('格式檢查抓得到錯', () => {
  const errors = validateCases([{ id: 'a', name: '蘿蔔糕', kind: 'not_dish' }, { id: 'a', name: '今天的晚餐', kind: 'alias' }]);
  assert(errors.includes('id 重複') && errors.some((e) => e.includes('已經在字典裡')) && errors.some((e) => e.includes('才要有 dishId')));
});

Deno.test('拿掉的別名不在字典、也不在送給 AI 的候選裡', () => {
  const removed = CASES.filter((c) => c.removeAlias).map((c) => c.name);
  assert(removed.length >= 30);
  const dictionary = buildDictionary(CASES);
  const names = buildNames(CASES);
  for (const n of removed) {
    assert(!dictionary.some((d) => d.aliases.includes(n)), n);
    assert(!names.some((x) => x.candidates.some((c) => c.aliases.includes(n))), n);
  }
  assert(names.every((n) => n.candidates.length <= 8 && n.candidates.every((c) => c.aliases.length <= 5)));
});

Deno.test('評分：全對及格；沒答到算錯', () => {
  assertEquals(score(CASES, CASES.map((c) => answer(c))).passed, true);
  const none = score(CASES, []);
  assertEquals([none.kindCorrect, none.passed, none.wrongDish.length], [0, false, 0]);
  assertEquals(score([], []).passed, false);
});

Deno.test('評分：指錯菜最多 1 題，不該補別名卻指了一道也算', () => {
  const wrong = (n: number) => {
    let left = n;
    return CASES.map((c) => (c.kind === 'alias' && left-- > 0 ? answer(c, { dish_id: 'nope' }) : answer(c)));
  };
  assertEquals(score(CASES, wrong(1)).passed, true);
  assertEquals(score(CASES, wrong(2)).passed, false);
  const c = CASES.find((x) => x.kind === 'new_dish')!;
  const r = score([c], [answer(c, { kind: 'alias', dish_id: 'fried-rice' })]);
  assertEquals([r.wrongDish, r.wrongKind], [[c.id], [{ id: c.id, expected: 'new_dish', got: 'alias' }]]);
});

Deno.test('評分：分類對的比例要到 85%', () => {
  const cases = Array.from({ length: 20 }, (_, i): DishReviewCase => ({ id: `x${i}`, name: `x${i}`, kind: 'not_dish' }));
  const answers = (wrong: number) => cases.map((c, i) => answer(c, i < wrong ? { kind: 'too_broad' } : {}));
  assertEquals(score(cases, answers(3)).passed, true);
  assertEquals(score(cases, answers(4)).passed, false);
});
