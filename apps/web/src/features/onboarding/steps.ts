// 新手引導的步驟（12 第三節）：登入前已在 Landing Page 介紹理念並完成註冊，
// 登入後依序走：看邀請者的紀錄 → 加認識的人 → 安裝到主畫面（方案 A）→ 收尾。最後一步做完才算走完引導。
export const STEPS = ['inviter_cooks', 'find_friends', 'install', 'done'] as const;

export type StepId = (typeof STEPS)[number];

// 從 `after` 的下一步開始，找第一個還沒做完的步驟。沒有了回傳 null（走完了）
export function nextStepId(after: StepId | null, completed: readonly string[]): StepId | null {
  const start = after === null ? 0 : STEPS.indexOf(after) + 1;
  return STEPS.slice(start).find((id) => !completed.includes(id)) ?? null;
}

export const isLastStep = (id: StepId) => id === STEPS[STEPS.length - 1];
