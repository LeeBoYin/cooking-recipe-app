// 評估的計分（03〈品質評估〉的四項指標）。純邏輯：輸入是案例、AI 的輸出與程式檢查後的結果，輸出是數字。
// 結果只含案例 ID 與字典 ID，不含任何案例的文字，可以貼進 spikes/README.md。
import type { CheckedOutput, Distance } from '../../supabase/functions/background-jobs/organize.ts';
import type { CaseKind, EvalCase, ExpectedChange } from './cases.ts';

type Keyed = { op: string; ingredientId?: unknown; replacesIngredientId?: unknown; techniqueId?: unknown; equipmentTypeId?: unknown };

// 一項改動的比對鍵：動作加字典 ID（label 是 AI 的說法，不比）
export function changeKey(c: Keyed | ExpectedChange): string {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  return [c.op, s(c.ingredientId), s(c.replacesIngredientId), s(c.techniqueId), s(c.equipmentTypeId)].join('|');
}

const ORDER: Distance[] = ['same', 'tweak', 'major', 'remix'];

export interface CaseScore {
  id: string;
  kind: CaseKind;
  failed: false;
  dish: { evaluated: boolean; expectedNull: boolean; correct: boolean };
  changes: { expected: number; predicted: number; matched: number; rawPredicted: number; rawFabricated: number; fabricatedKeys: string[]; missedKeys: string[] };
  distance: { evaluated: boolean; correct: boolean; gap: number };
}
export interface CaseFailure {
  id: string;
  kind: CaseKind;
  failed: true;
  error: string; // 錯誤代號
}

export function scoreCase(c: EvalCase, raw: { changes: Keyed[] }, checked: CheckedOutput): CaseScore {
  const expectedKeys = new Set(c.expected.changes.map(changeKey));
  const predicted = new Set(checked.changes.map(changeKey));
  const rawKeys = new Set(raw.changes.map(changeKey));
  const matched = [...predicted].filter((k) => expectedKeys.has(k));
  const dishEvaluated = !c.hasDish && 'dishId' in c.expected;
  const hasCompare = c.compare.length > 0;
  const expectedDistance = hasCompare ? (c.expected.distance ?? null) : null;
  const distanceEvaluated = hasCompare && 'distance' in c.expected;
  const gap = distanceEvaluated && expectedDistance && checked.distance ? Math.abs(ORDER.indexOf(expectedDistance) - ORDER.indexOf(checked.distance)) : 0;
  return {
    id: c.id,
    kind: c.kind,
    failed: false,
    dish: { evaluated: dishEvaluated, expectedNull: dishEvaluated && c.expected.dishId === null, correct: dishEvaluated && checked.dishId === (c.expected.dishId ?? null) },
    changes: {
      expected: expectedKeys.size,
      predicted: predicted.size,
      matched: matched.length,
      rawPredicted: rawKeys.size,
      rawFabricated: [...rawKeys].filter((k) => !expectedKeys.has(k)).length,
      fabricatedKeys: [...predicted].filter((k) => !expectedKeys.has(k)),
      missedKeys: [...expectedKeys].filter((k) => !predicted.has(k)),
    },
    distance: { evaluated: distanceEvaluated, correct: distanceEvaluated && checked.distance === expectedDistance, gap },
  };
}

const ratio = (n: number, d: number): number | null => (d === 0 ? null : n / d);

export interface Summary {
  cases: number;
  failedCases: number;
  dish: { evaluated: number; accuracy: number | null; nullEvaluated: number; nullAccuracy: number | null };
  changes: {
    precision: number | null; // 標出來的有多少是真的改動
    recall: number | null; // 真的改動有多少被標出來
    fabricatedRate: number | null; // 檢查後，標出來卻不是真的改動的比例（越低越好；最重要）
    rawFabricatedRate: number | null; // 程式檢查之前的同一個比例；和上一項的差就是檢查擋掉的
    casesWithFabricated: number;
  };
  distance: { evaluated: number; accuracy: number | null; meanGap: number | null };
  byKind: Record<string, { cases: number; recall: number | null; fabricatedRate: number | null }>;
}

export function summarize(results: (CaseScore | CaseFailure)[]): Summary {
  const ok = results.filter((r): r is CaseScore => !r.failed);
  const sum = (f: (s: CaseScore) => number, list = ok) => list.reduce((a, s) => a + f(s), 0);
  const dishEval = ok.filter((s) => s.dish.evaluated);
  const nullEval = dishEval.filter((s) => s.dish.expectedNull);
  const distEval = ok.filter((s) => s.distance.evaluated);
  const kinds: Record<string, { cases: number; recall: number | null; fabricatedRate: number | null }> = {};
  for (const kind of new Set(ok.map((s) => s.kind))) {
    const list = ok.filter((s) => s.kind === kind);
    kinds[kind] = {
      cases: list.length,
      recall: ratio(sum((s) => s.changes.matched, list), sum((s) => s.changes.expected, list)),
      fabricatedRate: ratio(sum((s) => s.changes.predicted - s.changes.matched, list), sum((s) => s.changes.predicted, list)),
    };
  }
  return {
    cases: results.length,
    failedCases: results.length - ok.length,
    dish: {
      evaluated: dishEval.length,
      accuracy: ratio(dishEval.filter((s) => s.dish.correct).length, dishEval.length),
      nullEvaluated: nullEval.length,
      nullAccuracy: ratio(nullEval.filter((s) => s.dish.correct).length, nullEval.length),
    },
    changes: {
      precision: ratio(sum((s) => s.changes.matched), sum((s) => s.changes.predicted)),
      recall: ratio(sum((s) => s.changes.matched), sum((s) => s.changes.expected)),
      fabricatedRate: ratio(sum((s) => s.changes.predicted - s.changes.matched), sum((s) => s.changes.predicted)),
      rawFabricatedRate: ratio(sum((s) => s.changes.rawFabricated), sum((s) => s.changes.rawPredicted)),
      casesWithFabricated: ok.filter((s) => s.changes.predicted > s.changes.matched).length,
    },
    distance: {
      evaluated: distEval.length,
      accuracy: ratio(distEval.filter((s) => s.distance.correct).length, distEval.length),
      meanGap: ratio(sum((s) => s.distance.gap, distEval), distEval.length),
    },
    byKind: kinds,
  };
}
