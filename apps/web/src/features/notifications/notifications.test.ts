import { describe, expect, it } from 'vitest';
import type { NotificationItem } from '../../data/notifications.ts';
import { actorLabel, notificationTarget, notificationText } from './NotificationsPage.tsx';

const base: NotificationItem = {
  id: 'n1', type: 'comment', actorNames: ['阿傑'], actorCount: 1, itemCount: 1,
  postId: 'p1', postKind: 'cook', postTitle: '紅燒肉', read: false, updatedAt: '2026-12-03T00:00:00Z',
};

describe('通知文字', () => {
  it('一位、多位、看不到身分', () => {
    expect(actorLabel(base)).toBe('阿傑');
    expect(actorLabel({ actorNames: ['阿傑', '小明'], actorCount: 4 })).toBe('阿傑、小明等人');
    expect(actorLabel({ actorNames: [], actorCount: 1 })).toBe('一位朋友');
  });
  it('各類通知的句子', () => {
    expect(notificationText(base)).toBe('阿傑在你的紅燒肉留言');
    expect(notificationText({ ...base, type: 'wish_your_cook' })).toBe('阿傑想做你的紅燒肉');
    expect(notificationText({ ...base, type: 'friend_request', postId: null, postTitle: null })).toBe('阿傑想加你好友');
    expect(notificationText({ ...base, postTitle: null })).toBe('阿傑在你的這道菜留言');
  });
  it('點了去哪裡', () => {
    expect(notificationTarget(base)).toBe('/cook/p1');
    expect(notificationTarget({ ...base, type: 'friend_request', postId: null, postKind: null })).toBe('/me#friends');
    expect(notificationTarget({ ...base, postKind: 'wish' })).toBe('/');
  });
});
