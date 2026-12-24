// 每個 AI 任務的模型、effort、輸出上限（03〈模型選擇〉）。改這個檔就能換模型，不用動任務的程式。
// `background-jobs` 依這裡組請求；`admin` 函式把它唯讀地顯示在後台的系統設定。
// 只用標準 TypeScript，Deno 2.1 相容。

export type ModelId = 'claude-sonnet-5-5' | 'claude-haiku-5-5' | 'claude-opus-5-5';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface TaskConfig {
  model: ModelId;
  effort: Effort;
  // 'off'：關閉思考（只有 Haiku 5.5 能關；Sonnet 5.5 與 Opus 5.5 關不掉，只能用 effort 控制）
  thinking: 'adaptive' | 'off';
  // max_tokens：輸出（含思考）的上限
  maxOutputTokens: number;
  // false：全站預算用到提醒門檻時不降級（預設會改用 Haiku）
  degrade?: false;
}

// 任務名稱就是白名單；沒列在這裡的任務一律拒絕。AI 只在背景工作裡呼叫。
export const AI_TASKS = {
  // 整理一筆紀錄：認出一道菜、整理差異
  organize_cook: { model: 'claude-sonnet-5-5', effort: 'low', thinking: 'adaptive', maxOutputTokens: 1000 },
  // 比較兩個版本（階段三）
  compare_versions: { model: 'claude-sonnet-5-5', effort: 'low', thinking: 'adaptive', maxOutputTokens: 1000 },
  // 每月時節卡的標題與短文：一個月一次，不降級
  seasonal_card: { model: 'claude-sonnet-5-5', effort: 'medium', thinking: 'adaptive', maxOutputTokens: 1500, degrade: false },
  // 找延伸閱讀（網路搜尋）：一個月約 12 次，不降級；搜尋費另外算（background-jobs/seasonal-links.ts）
  seasonal_links: { model: 'claude-sonnet-5-5', effort: 'low', thinking: 'adaptive', maxOutputTokens: 1500, degrade: false },
  // 每月檢討字典：沒對到的菜名分類，一批 20 個；一個月最多一次，不降級
  dish_review: { model: 'claude-sonnet-5-5', effort: 'medium', thinking: 'adaptive', maxOutputTokens: 4000, degrade: false },
} as const satisfies Record<string, TaskConfig>;

export type TaskName = keyof typeof AI_TASKS;

export function isTaskName(name: unknown): name is TaskName {
  return typeof name === 'string' && Object.hasOwn(AI_TASKS, name);
}

// 後台顯示用
export function publicTaskList(): { task: string; model: ModelId; effort: Effort; thinking: 'adaptive' | 'off'; max_output_tokens: number }[] {
  return (Object.entries(AI_TASKS) as [string, TaskConfig][]).map(([task, c]) => ({ task, model: c.model, effort: c.effort, thinking: c.thinking, max_output_tokens: c.maxOutputTokens }));
}

// 模型價格：每百萬 token 的美元（03〈模型選擇〉）。改價格改這裡，不用動計算的程式。
// cacheWrite 是 5 分鐘快取的寫入價（輸入價的 1.25 倍）。
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const MODEL_PRICES: Record<ModelId, ModelPrice> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

// 回應裡的模型名稱可能帶日期尾巴（例：claude-haiku-5-5-20260101），依前綴對應；
// 認不得的模型一律照最貴的算（寧可多算，不讓預算保護失靈）。
export function priceOf(model: string): ModelPrice {
  const hit = (Object.keys(MODEL_PRICES) as ModelId[]).find((id) => model === id || model.startsWith(`${id}-`));
  return hit ? MODEL_PRICES[hit] : MODEL_PRICES['claude-opus-5-5'];
}

// 費用（美元），四捨五入到小數 8 位（資料庫欄位也是 8 位，小額呼叫不會被捨成 0）
export function costUsd(model: string, usage: TokenUsage): number {
  const p = priceOf(model);
  const total =
    (usage.inputTokens * p.input + usage.outputTokens * p.output + usage.cacheReadTokens * p.cacheRead + usage.cacheWriteTokens * p.cacheWrite) /
    1_000_000;
  return Math.round(total * 1e8) / 1e8;
}

// 全站預算用到提醒門檻（預設 80%）時的降級（03〈換模型的規則〉）：改用 Haiku 5.5；設定了 degrade: false 的任務維持原樣。
export function degradeConfig(config: TaskConfig): TaskConfig {
  return config.degrade === false ? config : { ...config, model: 'claude-haiku-5-5', thinking: 'off' };
}
