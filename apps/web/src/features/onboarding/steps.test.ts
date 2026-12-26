import { describe, expect, it } from 'vitest';
import { isLastStep, nextStepId } from './steps.ts';

describe('nextStepId', () => {
  it('從頭開始時跳過已完成的步驟', () => {
    expect(nextStepId(null, [])).toBe('inviter_cooks');
    expect(nextStepId(null, ['inviter_cooks'])).toBe('find_friends');
    expect(nextStepId(null, ['inviter_cooks', 'find_friends'])).toBe('install');
    expect(nextStepId(null, ['inviter_cooks', 'find_friends', 'install'])).toBe('done');
  });
  it('做完一步後接著下一個還沒做的', () => {
    expect(nextStepId('inviter_cooks', ['inviter_cooks'])).toBe('find_friends');
    expect(nextStepId('find_friends', ['inviter_cooks', 'find_friends'])).toBe('install');
    expect(nextStepId('inviter_cooks', ['inviter_cooks', 'find_friends', 'install'])).toBe('done');
    expect(nextStepId('install', ['inviter_cooks', 'install'])).toBe('done');
  });
  it('全部走完回傳 null', () => {
    const all = ['inviter_cooks', 'find_friends', 'install', 'done'];
    expect(nextStepId('done', all)).toBeNull();
    expect(nextStepId(null, all)).toBeNull();
  });
  it('舊資料裡多出來的步驟代碼（vision、first_cook）不影響', () => {
    expect(nextStepId(null, ['vision'])).toBe('inviter_cooks');
    expect(nextStepId(null, ['vision', 'install', 'inviter_cooks', 'find_friends', 'first_cook'])).toBe('done');
  });
  it('最後一步是收尾', () => {
    expect(isLastStep('done')).toBe(true);
    expect(isLastStep('install')).toBe(false);
  });
});
