import { describe, expect, it } from 'vitest';
import type { AdminFeedback } from '../../data/admin.ts';
import '../../i18n/admin.ts';
import { feedbackText } from './feedbackText.ts';

const item: AdminFeedback = {
  id: 'x',
  kind: 'bug',
  message: '第一行\n第二行',
  screenshot_count: 2,
  screenshots_deleted_at: null,
  app_version: '0.0.0+abc1234',
  platform: 'ios',
  installed: true,
  status: 'new',
  reply: null,
  handled_at: null,
  created_at: '2026-12-14T03:00:00Z',
  display_name: '小明',
  avatar_url: '/object/sign/photos/users/u/avatar/a.webp?token=secret',
  screenshot_urls: ['/object/sign/feedback/users/u/x/1.webp?token=secret'],
};

describe('複製還沒處理的', () => {
  it('有類型、日期、版本與平台、文字、幾張截圖', () => {
    const text = feedbackText([item, { ...item, kind: 'idea', screenshot_count: 0, message: '想要週末提醒' }]);
    expect(text).toContain('1. [有問題]');
    expect(text).toContain('0.0.0+abc1234');
    expect(text).toContain('iPhone');
    expect(text).toContain('截圖 2 張');
    expect(text).toContain('第一行\n第二行');
    expect(text).toContain('2. [給建議]');
    expect(text).toContain('想要週末提醒');
  });
  it('不含暱稱與任何網址', () => {
    const text = feedbackText([item]);
    expect(text).not.toContain('小明');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('/object/');
  });
});
