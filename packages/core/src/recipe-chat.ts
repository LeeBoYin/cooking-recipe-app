// 和大廚一起寫（M1d，03〈和大廚一起寫〉）：`ai` 函式 recipe_chat 任務的輸入與回傳，以及追問的格式檢查。
// 追問要不要顯示（缺口、問過、題數）在 recipe-gaps.ts。前端與 Edge Functions 共用。
import { DICTATION_MAX_CHARS } from './dictation.ts';
import type { RecipeAskRef, RecipeAskTopic } from './recipe-gaps.ts';
import type { RefineChange, RefineCurrent } from './refine.ts';

export const RECIPE_CHAT_CHEF_MAX_CHARS = 300; // 送回後端的大廚的話，每則上限
export const RECIPE_CHAT_USER_MAX_CHARS = DICTATION_MAX_CHARS; // 使用者的話每則上限
export const RECIPE_CHAT_REPLY_MAX = 60;
export const RECIPE_ASK_QUESTION_MAX = 60;
export const RECIPE_ASK_OPTION_MAX = 12;
export const RECIPE_ASK_MIN_OPTIONS = 2;
export const RECIPE_ASK_MAX_OPTIONS = 4;

// 一句話。reverted：這一輪的修改被使用者復原了（使用者的話與大廚的回應都標）
export interface RecipeChatTurn {
  role: 'user' | 'chef';
  text: string;
  reverted?: boolean;
}

export interface RecipeChatInput {
  turns: RecipeChatTurn[]; // 照時間順序，最後一則是使用者這一輪的話
  lang: string;
  current: RefineCurrent; // 編輯頁目前的食譜（含還沒儲存的）
  asked: RecipeAskRef[]; // 這次已經問過或略過的；index 是 current 裡的編號（1 起算）
  askRemaining: number; // 還能問幾題
  // 平常煮幾人份。只在 current.servings 是 null 時帶，給大廚問「幾人份」時放第一個選項；不是作者填的值
  defaultServings?: number;
}

// 一題追問。index 只有 amount、long_step、step_detail 有：套用這一輪修改之後的編號（1 起算）
export interface RecipeAsk {
  topic: RecipeAskTopic;
  index?: number;
  question: string;
  options: string[];
}

export interface RecipeChatResponse {
  status: 'ok';
  reply: string;
  changes: RefineChange[];
  asks: RecipeAsk[];
}

// 模型回傳的追問（還沒檢查）
export interface RawRecipeAsk {
  topic: string;
  index?: number | null;
  question: string;
  options: string[];
}

const len = (s: string): number => [...s].length;

export const recipeChatReply = (reply: string): string => [...reply.trim()].slice(0, RECIPE_CHAT_REPLY_MAX).join('');

// 格式不能用的追問丟掉：沒有問題或超過長度、能用的選項不到 2 個。選項去掉空白、重複與太長的，最多 4 個。
// 沒有編號的主題不帶 index
export function cleanRecipeAsks(asks: readonly RawRecipeAsk[]): RawRecipeAsk[] {
  return asks.flatMap((a): RawRecipeAsk[] => {
    const question = a.question.trim();
    const options = [...new Set(a.options.map((o) => o.trim()))]
      .filter((o) => o !== '' && len(o) <= RECIPE_ASK_OPTION_MAX)
      .slice(0, RECIPE_ASK_MAX_OPTIONS);
    if (question === '' || len(question) > RECIPE_ASK_QUESTION_MAX || options.length < RECIPE_ASK_MIN_OPTIONS) return [];
    const indexed = a.topic === 'amount' || a.topic === 'long_step' || a.topic === 'step_detail';
    return [{ topic: a.topic, ...(indexed && typeof a.index === 'number' ? { index: a.index } : {}), question, options }];
  });
}
