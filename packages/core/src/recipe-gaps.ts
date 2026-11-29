// 和大廚一起寫（M1d，03〈和大廚一起寫〉）：程式做客觀的檢查找出「還可以補的地方」，並保證問過的不再問、題數有上限；
// 要不要問、怎麼問由模型決定。前端（AI 不能用時列出缺口）與 Edge Functions（給模型當候選、檢查追問）共用。
import { parseIngredient } from './units/ingredient-text.ts';

export const RECIPE_CHAT_MAX_ASKS = 5; // 一次打開面板最多問幾題
export const RECIPE_CHAT_MAX_TURNS = 10; // 一次打開面板最多幾輪
export const RECIPE_CHAT_ASKS_PER_REPLY = 2; // 大廚一次回覆最多帶幾個追問
export const RECIPE_LONG_STEP_CHARS = 80; // 步驟超過這個字數算太長
export const RECIPE_MAX_AMOUNT_GAPS = 5; // 沒有數量的食材最多列幾樣

// 追問的主題代號（順序同 03 的主題表）。step_detail 由模型判斷，recipeGaps 不會列出
export const RECIPE_ASK_TOPICS = ['title', 'method', 'servings', 'amount', 'long_step', 'step_detail', 'tips', 'story'] as const;
export type RecipeAskTopic = (typeof RECIPE_ASK_TOPICS)[number];
export type RecipeGapTopic = Exclude<RecipeAskTopic, 'step_detail'>;
type IndexedGapTopic = 'amount' | 'long_step';

// index 是 1 起算的編號（和給模型看的一樣）：amount 指第幾樣食材，long_step 指第幾步
export type RecipeGap =
  | { topic: Exclude<RecipeGapTopic, IndexedGapTopic> }
  | { topic: IndexedGapTopic; index: number };

// 一題追問指的是什麼：主題，amount、long_step、step_detail 再加編號（其他主題的編號不看）
export interface RecipeAskRef {
  topic: RecipeAskTopic;
  index?: number | null;
}

// 編輯頁目前的食譜（含還沒儲存的欄位）。空的欄位是空字串、空陣列或 null。
// 食材與步驟照畫面順序給；空白的項目不算數，但仍佔一個編號，所以呼叫端通常先濾掉
export interface RecipeGapsInput {
  title: string;
  story: string;
  tips: string;
  servings: number | null;
  ingredients: readonly string[];
  steps: readonly string[];
}

const blank = (s: string): boolean => s.trim() === '';

// 和存檔時的解析同一套規則：看第一個數量，要大於 0。「適量」「少許」沒有數字，算沒有
function hasAmount(line: string): boolean {
  const first = parseIngredient(line).find((s) => typeof s !== 'string');
  return first !== undefined && Number.isFinite(first.amount) && first.amount > 0;
}

export function recipeGaps(recipe: RecipeGapsInput): RecipeGap[] {
  const gaps: RecipeGap[] = [];
  if (blank(recipe.title)) gaps.push({ topic: 'title' });
  if (recipe.ingredients.every(blank) && recipe.steps.every(blank)) gaps.push({ topic: 'method' });
  if (recipe.servings === null) gaps.push({ topic: 'servings' });
  gaps.push(
    ...recipe.ingredients
      .flatMap((line, i): RecipeGap[] => (blank(line) || hasAmount(line) ? [] : [{ topic: 'amount', index: i + 1 }]))
      .slice(0, RECIPE_MAX_AMOUNT_GAPS),
  );
  recipe.steps.forEach((step, i) => {
    if ([...step.trim()].length > RECIPE_LONG_STEP_CHARS) gaps.push({ topic: 'long_step', index: i + 1 });
  });
  if (blank(recipe.tips)) gaps.push({ topic: 'tips' });
  if (blank(recipe.story)) gaps.push({ topic: 'story' });
  return gaps;
}

const isAskTopic = (topic: string): topic is RecipeAskTopic => (RECIPE_ASK_TOPICS as readonly string[]).includes(topic);

// 同一題的判斷：帶編號的主題比「主題＋編號」，其他只比主題
function askKey(topic: string, index: number | null | undefined): string {
  return topic === 'amount' || topic === 'long_step' || topic === 'step_detail' ? `${topic}:${index}` : topic;
}

// 模型給的追問 → 可以顯示的追問（依原本的重要性順序，物件原樣帶回）。丟掉：
// 不認得的主題、套用之後已經不是缺口（step_detail 是步驟不存在）、問過或略過、同一次重複的、超過還能問的題數
export function filterRecipeAsks<T extends { topic: string; index?: number | null }>(
  asks: readonly T[],
  recipe: RecipeGapsInput, // 套用這一輪修改之後的內容
  asked: readonly RecipeAskRef[], // 這次已經問過或略過的
  remaining: number, // 還能問幾題
): (T & { topic: RecipeAskTopic })[] {
  const limit = Math.max(0, Math.min(Math.floor(remaining), RECIPE_CHAT_ASKS_PER_REPLY));
  const gaps = new Set(recipeGaps(recipe).map((g) => askKey(g.topic, 'index' in g ? g.index : null)));
  const used = new Set(asked.map((a) => askKey(a.topic, a.index)));
  const out: (T & { topic: RecipeAskTopic })[] = [];
  for (const ask of asks) {
    if (out.length >= limit) break;
    const { topic, index } = ask;
    if (!isAskTopic(topic)) continue;
    const key = askKey(topic, index);
    if (used.has(key)) continue;
    if (topic === 'step_detail') {
      const step = typeof index === 'number' ? recipe.steps[index - 1] : undefined;
      if (step === undefined || blank(step)) continue;
    } else if (!gaps.has(key)) continue;
    used.add(key);
    out.push(ask as T & { topic: RecipeAskTopic });
  }
  return out;
}
