// 用 navigate(-1) 返回時要帶給上一頁的 router state（navigate(-1) 本身不能帶）。
// 先放在這裡，TransitionRouter 在下一次換頁時取走，只有返回（POP）才放進 location.state。
export type BackState = { flash: string }; // 要閃一下的那一筆

let pending: BackState | null = null;

export function setBackState(state: BackState): void {
  pending = state;
}

export function takeBackState(): BackState | null {
  const state = pending;
  pending = null;
  return state;
}

export function flashFrom(state: unknown): string | null {
  const flash = (state as Partial<BackState> | null)?.flash;
  return typeof flash === 'string' ? flash : null;
}
