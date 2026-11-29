// recipe_chat（M1d-3）：和大廚一起寫。
// 流程：驗證輸入 → 帳號與開關 → 算出缺口、組提示詞、呼叫 Claude → 驗證格式 → 程式把修改驗證成變更清單
// → 套在目前的食譜上，用套用後的內容篩追問 → 回傳。
// 什麼都不存：手機把修改直接套進編輯頁還沒儲存的狀態，按儲存才寫入。紀錄只有數量與原因代號，不含使用者的話與食譜內容。
import {
  applyRefineChanges,
  cleanRecipeAsks,
  DICTATION_LIMITS,
  filterRecipeAsks,
  RECIPE_ASK_TOPICS,
  RECIPE_CHAT_CHEF_MAX_CHARS,
  RECIPE_CHAT_MAX_ASKS,
  RECIPE_CHAT_MAX_TURNS,
  RECIPE_CHAT_USER_MAX_CHARS,
  type RecipeAsk,
  type RecipeAskRef,
  type RecipeAskTopic,
  recipeChatReply,
  type RecipeChatInput,
  type RecipeChatResponse,
  type RecipeChatTurn,
  type RefineApplied,
  refineChanges,
  type RefineCurrent,
} from '../../../../packages/core/src/index.ts';
import { type AiErrorCode, type Deps, runAi, type TaskDefinition } from '../pipeline.ts';
import { recordOutcome, type Rpc } from '../usage.ts';
import { buildRecipeChatPrompt, type RawRecipeChat, RECIPE_CHAT_SCHEMA } from './prompt.ts';

export type RecipeChatRunResult = { ok: true; data: RecipeChatResponse } | { ok: false; error: AiErrorCode };

export interface RecipeChatDeps {
  ai: Deps;
  rpc: Rpc;
}

export const MAX_ATTEMPTS = 2; // 格式不對、被截斷：重試一次
// 編輯頁的份量加減鈕最多到 100（大廚改的範圍是 1–99，見 core 的 refineChanges）
const SERVINGS_INPUT_MAX = 100;

const len = (s: string) => [...s].length;

type Obj = Record<string, unknown>;
// 是物件，而且沒有清單以外的鍵
function only(v: unknown, keys: string[]): Obj | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  return Object.keys(v).every((k) => keys.includes(k)) ? (v as Obj) : null;
}

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && len(v) <= max;

function strings(v: unknown, maxItems: number, maxChars: number): string[] | null {
  if (!Array.isArray(v) || v.length > maxItems) return null;
  return v.every((x) => isText(x, maxChars) && x.trim() !== '') ? (v as string[]) : null;
}

// turns：使用者最多 10 則（10 輪）、大廚的話最多 20 則（每輪的回應與追問），最後一則是使用者的話
function parseTurns(v: unknown): RecipeChatTurn[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  const turns: RecipeChatTurn[] = [];
  for (const t of v) {
    const o = only(t, ['role', 'text', 'reverted']);
    if (!o || (o.role !== 'user' && o.role !== 'chef') || typeof o.text !== 'string') return null;
    if (o.reverted !== undefined && typeof o.reverted !== 'boolean') return null;
    const text = o.text.trim();
    if (text === '' || len(text) > (o.role === 'user' ? RECIPE_CHAT_USER_MAX_CHARS : RECIPE_CHAT_CHEF_MAX_CHARS)) return null;
    turns.push({ role: o.role, text, ...(o.reverted ? { reverted: true } : {}) });
  }
  if (turns.at(-1)?.role !== 'user') return null;
  const count = (r: RecipeChatTurn['role']) => turns.filter((t) => t.role === r).length;
  if (count('user') > RECIPE_CHAT_MAX_TURNS || count('chef') > RECIPE_CHAT_MAX_TURNS * 2) return null;
  return turns;
}

function parseCurrent(raw: unknown): RefineCurrent | null {
  const o = only(raw, ['title', 'story', 'tips', 'servings', 'ingredients', 'steps']);
  if (!o) return null;
  const { title, story, tips, servings } = o;
  if (!isText(title, DICTATION_LIMITS.title) || !isText(story, DICTATION_LIMITS.story) || !isText(tips, DICTATION_LIMITS.tips)) return null;
  if (servings !== null && !isInt(servings, 1, SERVINGS_INPUT_MAX)) return null;
  const ingredients = strings(o.ingredients, DICTATION_LIMITS.ingredients, DICTATION_LIMITS.ingredient);
  const steps = strings(o.steps, DICTATION_LIMITS.steps, DICTATION_LIMITS.step);
  if (!ingredients || !steps) return null;
  return { title, story, tips, servings, ingredients, steps };
}

function parseAsked(v: unknown): RecipeAskRef[] | null {
  if (!Array.isArray(v) || v.length > RECIPE_CHAT_MAX_ASKS) return null;
  const out: RecipeAskRef[] = [];
  for (const a of v) {
    const o = only(a, ['topic', 'index']);
    if (!o || !(RECIPE_ASK_TOPICS as readonly unknown[]).includes(o.topic)) return null;
    if (o.index !== undefined && o.index !== null && !isInt(o.index, 1, DICTATION_LIMITS.ingredients)) return null;
    out.push({ topic: o.topic as RecipeAskTopic, ...(typeof o.index === 'number' ? { index: o.index } : {}) });
  }
  return out;
}

export function parseRecipeChatInput(raw: unknown): { ok: true; value: RecipeChatInput } | { ok: false } {
  const o = only(raw, ['turns', 'lang', 'current', 'asked', 'askRemaining', 'defaultServings']);
  if (!o) return { ok: false };
  const turns = parseTurns(o.turns);
  const current = parseCurrent(o.current);
  const asked = parseAsked(o.asked);
  if (!turns || !current || !asked) return { ok: false };
  if (typeof o.lang !== 'string' || o.lang.length === 0 || o.lang.length > 20) return { ok: false };
  if (!isInt(o.askRemaining, 0, RECIPE_CHAT_MAX_ASKS)) return { ok: false };
  const defaultServings = o.defaultServings;
  if (defaultServings !== undefined && !isInt(defaultServings, 1, SERVINGS_INPUT_MAX)) return { ok: false };
  return {
    ok: true,
    value: { turns, lang: o.lang, current, asked, askRemaining: o.askRemaining, ...(defaultServings === undefined ? {} : { defaultServings }) },
  };
}

// 「問過的」是套用前的編號；追問是套用後的編號。把問過的換成套用後的編號，被拿掉的那一項一起拿掉
export function askedAfter(asked: readonly RecipeAskRef[], applied: RefineApplied): RecipeAskRef[] {
  return asked.flatMap((a): RecipeAskRef[] => {
    if (typeof a.index !== 'number') return [a];
    const origins = a.topic === 'amount' ? applied.ingredientOrigins : applied.stepOrigins;
    const at = origins.indexOf(a.index - 1);
    return at < 0 ? [] : [{ topic: a.topic, index: at + 1 }];
  });
}

// 模型的輸出（格式已驗證）→ 回給手機的內容
export function buildRecipeChatResult(input: RecipeChatInput, raw: RawRecipeChat): RecipeChatResponse {
  const changes = refineChanges(input.current, raw);
  const applied = applyRefineChanges(input.current, changes);
  const asks = filterRecipeAsks(cleanRecipeAsks(raw.asks), applied.recipe, askedAfter(input.asked, applied), input.askRemaining) as RecipeAsk[];
  return { status: 'ok', reply: recipeChatReply(raw.reply), changes, asks };
}

export async function runRecipeChat(deps: RecipeChatDeps, userId: string, rawInput: unknown): Promise<RecipeChatRunResult> {
  const parsed = parseRecipeChatInput(rawInput);
  if (!parsed.ok) return { ok: false, error: 'invalid_input' };
  const input = parsed.value;

  const account = await deps.ai.getContext(userId);
  if (!account || account.status !== 'active') return { ok: false, error: 'account_inactive' };
  if (account.ai_paused) return { ok: false, error: 'ai_paused' };
  if (!account.ai_enabled) return { ok: false, error: 'ai_disabled' };

  const said = len(input.turns.at(-1)!.text);
  const def: TaskDefinition<Record<string, never>> = {
    parseInput: () => ({ ok: true, value: {} }),
    buildPrompt: () => buildRecipeChatPrompt(input),
    outputSchema: RECIPE_CHAT_SCHEMA,
    inputSize: () => ({ length: said, limit: RECIPE_CHAT_USER_MAX_CHARS }),
  };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // 第三個參數只用來算「是不是同樣的輸入」的雜湊，不存內容
    const result = await runAi({ ...deps.ai, tasks: { recipe_chat: def as never } }, userId, 'recipe_chat', { attempt, turns: input.turns });
    const raw = result.ok ? (result.output as RawRecipeChat) : null;
    if (!raw || recipeChatReply(raw.reply) === '') {
      const error = result.ok ? 'invalid_output' : result.error;
      if ((error === 'invalid_output' || error === 'truncated') && attempt < MAX_ATTEMPTS) continue;
      if (error === 'invalid_output' || error === 'truncated') await recordOutcome(deps.rpc, userId, 'recipe_chat', 'blocked');
      return { ok: false, error };
    }
    const data = buildRecipeChatResult(input, raw);
    console.log('ai: recipe_chat checked', JSON.stringify({ attempt, turns: input.turns.length, changes: data.changes.length, asks: data.asks.length }));
    await recordOutcome(deps.rpc, userId, 'recipe_chat', attempt === 1 ? 'passed' : 'rewritten');
    return { ok: true, data };
  }
  return { ok: false, error: 'invalid_output' };
}
