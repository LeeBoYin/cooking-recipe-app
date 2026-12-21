import { describe, expect, it } from 'vitest';
import { CookError, toCookError } from './cooks.ts';

describe('toCookError', () => {
  it('認得後端的錯誤代碼', () => {
    expect(toCookError({ code: 'P0001', message: 'cook_conflict' }).code).toBe('cook_conflict');
    expect(toCookError({ code: 'P0002', message: 'version_not_found' }).code).toBe('version_not_found');
    expect(toCookError({ code: '23514', message: 'photo_limit_reached', details: 'limit 10' }).code).toBe('photo_limit_reached');
    expect(toCookError({ code: '23514', message: 'photo_edits_pending' }).code).toBe('photo_edits_pending');
  });
  it('發佈缺的東西從 details 讀出來', () => {
    const error = toCookError({ code: '23514', message: 'cook_incomplete', details: 'title,photos' });
    expect(error.code).toBe('cook_incomplete');
    expect(error.detail.missing).toEqual(['title', 'photos']);
  });
  it('文字太長：欄位、上限、超過幾個字', () => {
    const error = toCookError({ code: '22001', message: 'text_too_long: title', details: 'limit 40, over 3' });
    expect(error).toBeInstanceOf(CookError);
    expect(error.code).toBe('text_too_long');
    expect(error.detail).toEqual({ field: 'title', limit: 40, over: 3 });
  });
  it('檔案還沒傳完（訊息帶路徑）', () => {
    expect(toCookError({ code: '23503', message: 'photo_file_missing: users/x/y.webp' }).code).toBe('photo_file_missing');
  });
  it('沒登入或帳號停用', () => {
    expect(toCookError({ code: '42501', message: 'forbidden' }).code).toBe('forbidden');
    expect(toCookError({ code: '42501', message: 'permission denied for table cooks' }).code).toBe('forbidden');
  });
  it('參數格式不對', () => {
    const error = toCookError({ code: '22023', message: 'invalid_argument: photos' });
    expect(error.code).toBe('invalid_argument');
    expect(error.detail.field).toBe('photos');
  });
  it('沒見過的都算 unknown', () => {
    expect(toCookError({ code: 'XX000', message: 'boom' }).code).toBe('unknown');
    expect(toCookError({}).code).toBe('unknown');
  });
});
