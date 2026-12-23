export interface Case {
  kind: string;
  title: string;
  dish: string | null; // 最好的答案；null＝應該空著
  accept?: (string | null)[]; // 也算對的答案
}
export type Grade = 'right' | 'missed' | 'wrong';

// 該對到卻是空的叫「漏掉」（AI 還能補），對到不該對的叫「認錯」（比較糟，會把不同的菜混在一起）
export function grade(c: Case, got: string | null): Grade {
  if (got === c.dish || (c.accept ?? []).includes(got)) return 'right';
  return got === null ? 'missed' : 'wrong';
}

export interface Tally { total: number; right: number; missed: number; wrong: number }

export function summarize(graded: { kind: string; grade: Grade }[]): { all: Tally; byKind: Record<string, Tally> } {
  const empty = (): Tally => ({ total: 0, right: 0, missed: 0, wrong: 0 });
  const all = empty();
  const byKind: Record<string, Tally> = {};
  for (const g of graded)
    for (const t of [all, (byKind[g.kind] ??= empty())]) {
      t.total++;
      t[g.grade]++;
    }
  return { all, byKind };
}
