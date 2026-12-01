import { describe, expect, it } from 'vitest';
import { maskEmail } from './maskEmail.ts';

describe('maskEmail', () => {
  it('email 只露出第一個字', () => {
    expect(maskEmail('alice@example.com')).toBe('a•••@example.com');
    expect(maskEmail('weird')).toBe('weird');
  });
});
