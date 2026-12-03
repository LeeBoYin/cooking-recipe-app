// 新手引導的步驟（12 第三節）：① 歡迎、② 安裝、④ 看邀請者的紀錄、⑤ 發第一道菜、⑥ 收尾。③ 建立帳號在登入之前。
// 最後一步做完才算走完引導。
export const STEPS = ['vision', 'install', 'inviter_cooks', 'first_cook', 'done'] as const;

export type StepId = (typeof STEPS)[number];

// 從 `after` 的下一步開始，找第一個還沒做完的步驟。沒有了回傳 null（走完了）
export function nextStepId(after: StepId | null, completed: readonly string[]): StepId | null {
  const start = after === null ? 0 : STEPS.indexOf(after) + 1;
  return STEPS.slice(start).find((id) => !completed.includes(id)) ?? null;
}

export const isLastStep = (id: StepId) => id === STEPS[STEPS.length - 1];
