// 新手引導的步驟（12 第三節）。目前只有外框：歡迎、安裝、收尾。最後一步做完才算走完引導。
export const STEPS = ['vision', 'install', 'done'] as const;

export type StepId = (typeof STEPS)[number];

// 從 `after` 的下一步開始，找第一個還沒做完的步驟。沒有了回傳 null（走完了）
export function nextStepId(after: StepId | null, completed: readonly string[]): StepId | null {
  const start = after === null ? 0 : STEPS.indexOf(after) + 1;
  return STEPS.slice(start).find((id) => !completed.includes(id)) ?? null;
}

export const isLastStep = (id: StepId) => id === STEPS[STEPS.length - 1];
