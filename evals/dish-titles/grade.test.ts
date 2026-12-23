import { grade, summarize } from './grade.ts';

function eq(a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} 不等於 ${JSON.stringify(b)}`);
}

Deno.test('對、漏掉、認錯', () => {
  const c = { kind: 'k', title: 't', dish: 'a', accept: ['b'] };
  eq(['a', 'b', null, 'x'].map((g) => grade(c, g)), ['right', 'right', 'missed', 'wrong']);
});

Deno.test('應該空著的：空的是對、對到什麼都是認錯；accept 有 null 時空著也對', () => {
  eq(grade({ kind: 'k', title: 't', dish: null }, null), 'right');
  eq(grade({ kind: 'k', title: 't', dish: null }, 'a'), 'wrong');
  eq(grade({ kind: 'k', title: 't', dish: 'a', accept: [null] }, null), 'right');
});

Deno.test('依種類與合計', () => {
  const s = summarize([{ kind: 'x', grade: 'right' }, { kind: 'y', grade: 'wrong' }]);
  eq(s.all, { total: 2, right: 1, missed: 0, wrong: 1 });
  eq(s.byKind.y, { total: 1, right: 0, missed: 0, wrong: 1 });
});
