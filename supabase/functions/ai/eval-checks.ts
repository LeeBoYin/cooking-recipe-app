// 口述整理與和大廚一起寫的評估共用的自動斷言（03〈和大廚一起寫〉）：每一組都檢查大廚的一句話與追問的寫法。
import type { RecipeAsk } from '../../../packages/core/src/index.ts';

// 一句話只講這道菜：不催人補東西、不用驚嘆號
const NAGGING = /補|還需要|還缺|記得.{0,4}記下|[！!]/;
// 寫「適量」就很合理的配料
const MINOR_INGREDIENT = /蔥花|香菜|鹽|胡椒/;

export function writingFails(reply: string, asks: RecipeAsk[], lang: string): string[] {
  return [
    ...(NAGGING.test(reply) ? ['reply 在催人補東西或用了驚嘆號'] : []),
    ...(asks.some((a) => a.topic === 'amount' && MINOR_INGREDIENT.test(a.question)) ? ['追問了配料的數量'] : []),
    ...(lang === 'zh-TW' && asks.some((a) => a.topic === 'servings' && !a.options.every((o) => /人份/.test(o))) ? ['份量選項沒寫成「N 人份」'] : []),
  ];
}
