import { describe, expect, it } from 'vitest';
import { isLastStep, nextStepId } from './steps.ts';

describe('nextStepId', () => {
  it('從頭開始時跳過已完成的步驟', () => {
    expect(nextStepId(null, [])).toBe('vision');
    expect(nextStepId(null, ['vision'])).toBe('install');
    expect(nextStepId(null, ['vision', 'install'])).toBe('inviter_cooks');
    expect(nextStepId(null, ['vision', 'install', 'inviter_cooks'])).toBe('first_cook');
    expect(nextStepId(null, ['vision', 'install', 'first_cook'])).toBe('inviter_cooks');
    expect(nextStepId(null, ['vision', 'install', 'inviter_cooks', 'first_cook'])).toBe('done');
  });
  it('做完一步後接著下一個還沒做的', () => {
    expect(nextStepId('vision', ['vision', 'install'])).toBe('inviter_cooks');
    expect(nextStepId('install', ['vision', 'install'])).toBe('inviter_cooks');
    expect(nextStepId('inviter_cooks', ['vision', 'install', 'inviter_cooks'])).toBe('first_cook');
    expect(nextStepId('first_cook', ['vision', 'install'])).toBe('done');
  });
  it('全部走完回傳 null', () => {
    const all = ['vision', 'install', 'inviter_cooks', 'first_cook', 'done'];
    expect(nextStepId('done', all)).toBeNull();
    expect(nextStepId(null, all)).toBeNull();
  });
  it('最後一步是收尾', () => {
    expect(isLastStep('done')).toBe(true);
    expect(isLastStep('install')).toBe(false);
  });
});
