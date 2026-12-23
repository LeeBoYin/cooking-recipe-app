import { describe, expect, it } from 'vitest';
import type { NotificationItem } from '../../data/notifications.ts';
import { reactionEmojis } from '@zhusha/core';
import { actorLabel, notificationTarget, notificationText } from './NotificationsPage.tsx';

const base: NotificationItem = {
  id: 'n1', type: 'comment', actorNames: ['阿傑'], actorCount: 1, itemCount: 1,
  postId: 'p1', postKind: 'cook', postTitle: '紅燒肉', targetCookId: null, reactionKinds: [],
  feedbackId: null, seasonal: null, read: false, updatedAt: '2026-12-03T00:00:00Z',
};

describe('通知文字', () => {
  it('一位、多位、看不到身分', () => {
    expect(actorLabel(base)).toBe('阿傑');
    expect(actorLabel({ actorNames: ['阿傑', '小明'], actorCount: 4 })).toBe('阿傑、小明等人');
    expect(actorLabel({ actorNames: [], actorCount: 1 })).toBe('一位朋友');
  });
  it('各類通知的句子', () => {
    expect(notificationText(base)).toBe('阿傑在你的紅燒肉留言');
    expect(notificationText({ ...base, type: 'thread_reply' })).toBe('阿傑也在紅燒肉的留言裡回覆了');
    expect(notificationText({ ...base, type: 'wish_your_cook' })).toBe('阿傑想做你的紅燒肉');
    expect(notificationText({ ...base, type: 'wish_your_cook', postKind: 'wish', postTitle: '薑母鴨' })).toBe('阿傑也想做薑母鴨');
    expect(notificationText({ ...base, type: 'friend_request', postId: null, postTitle: null })).toBe('阿傑想加你好友');
    expect(notificationText({ ...base, postTitle: null })).toBe('阿傑在你的這道菜留言');
  });
  it('反應通知與歡迎卡片的句子', () => {
    expect(notificationText({ ...base, type: 'reaction', actorNames: ['阿傑', '小明'], actorCount: 3 })).toBe('阿傑、小明等人對你的紅燒肉按了反應');
    expect(notificationText({ ...base, postKind: 'member_joined', postTitle: null })).toBe('阿傑在你的歡迎卡片留言');
    expect(notificationText({ ...base, type: 'reaction', postKind: 'member_joined', postTitle: null })).toBe('阿傑對你的歡迎卡片按了反應');
    expect(notificationText({ ...base, type: 'reaction', reactionKinds: ['yummy'] })).toBe('阿傑對你的紅燒肉按了 😋');
    expect(notificationText({ ...base, type: 'reaction', reactionKinds: ['warm', 'yummy'] })).toBe('阿傑對你的紅燒肉按了 😋 🥰');
  });
  it('時節卡：底下的回覆，以及給管理員的草稿通知', () => {
    expect(notificationText({ ...base, type: 'comment_reply', postKind: 'seasonal', postTitle: null })).toBe('阿傑回覆了你在時節卡的留言');
    const draft = { ...base, type: 'seasonal_draft' as const, actorNames: [], actorCount: 0, postId: null, postKind: null, postTitle: null };
    expect(notificationText({ ...draft, seasonal: { year: 2027, month: 1, source: 'ai' } })).toBe('1 月的時節卡草稿好了');
    expect(notificationText({ ...draft, seasonal: { year: 2027, month: 1, source: 'template' } })).toBe('1 月的時節卡草稿好了（程式寫的簡單版本）');
  });
  it('反應的 emoji：照反應列的順序、不認得的略過、太多收尾', () => {
    expect(reactionEmojis(['warm', 'yummy'])).toBe('😋 🥰');
    expect(reactionEmojis([])).toBe('');
    expect(reactionEmojis(['unknown_kind', 'fire'])).toBe('🔥');
    expect(reactionEmojis(['yummy', 'want_to_learn', 'amazing', 'fire', 'drooling'])).toBe('😋 🤤 🤩 👏 🔥');
    expect(reactionEmojis(['yummy', 'want_to_learn', 'amazing', 'fire', 'drooling', 'love'])).toBe('😋 🤤 🤩 👏 ❤️ …');
  });
  it('點了去哪裡（規則在 packages/core，這裡確認通知中心接對了）', () => {
    expect(notificationTarget(base)).toBe('/cook/p1#comments');
    expect(notificationTarget({ ...base, type: 'friend_request', postId: null, postKind: null })).toBe('/me#friends');
    expect(notificationTarget({ ...base, postKind: 'wish' })).toBe('/post/p1#comments');
    expect(notificationTarget({ ...base, type: 'continued_your_cook', targetCookId: 'c9' })).toBe('/cook/c9');
    expect(notificationTarget({ ...base, type: 'reaction' })).toBe('/cook/p1');
  });
});
