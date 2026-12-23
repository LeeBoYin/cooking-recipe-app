import { describe, expect, it } from 'vitest';
import { notificationPath, type NotificationTargetInput, seasonalPath } from './target.ts';

const base: NotificationTargetInput = { type: 'comment', postId: 'p1', postKind: 'cook', targetCookId: null };

describe('通知點了去哪裡', () => {
  it('朋友相關進「我」的好友區塊', () => {
    expect(notificationPath({ ...base, type: 'friend_request', postId: null, postKind: null })).toBe('/me#friends');
    expect(notificationPath({ ...base, type: 'invitee_joined', postId: null, postKind: null })).toBe('/me#friends');
  });
  it('煮啥回覆了你的回報：「你的回報」頁', () => {
    expect(notificationPath({ ...base, type: 'feedback_reply', postId: null, postKind: null, feedbackId: 'f1' })).toBe('/feedback/f1');
    expect(notificationPath({ ...base, type: 'feedback_reply', postId: null, postKind: null })).toBe('/');
  });
  it('煮啥有狀況（給系統管理員）：後台總覽', () => {
    expect(notificationPath({ ...base, type: 'system_alert', postId: null, postKind: null })).toBe('/admin');
  });
  it('時節卡的草稿好了（給系統管理員）：後台的時節卡', () => {
    expect(notificationPath({ ...base, type: 'seasonal_draft', postId: null, postKind: null })).toBe('/admin/seasonal');
  });
  it('時節卡的內頁；底下的回覆與愛心去單一動態頁並打開留言', () => {
    expect(seasonalPath(2027, 1)).toBe('/seasonal/2027/1');
    expect(notificationPath({ ...base, type: 'comment_reply', postKind: 'seasonal' })).toBe('/post/p1#comments');
  });
  it('朋友請你來看：那一筆紀錄', () => {
    expect(notificationPath({ ...base, type: 'look_invite' })).toBe('/cook/p1');
  });
  it('有人想做你的菜：你被想做的那一筆紀錄', () => {
    expect(notificationPath({ ...base, type: 'wish_your_cook' })).toBe('/cook/p1');
  });
  it('有人在你分享的想做按「我也想做」：那則想做的單一動態頁', () => {
    expect(notificationPath({ ...base, type: 'wish_your_cook', postKind: 'wish' })).toBe('/post/p1');
  });
  it('接著做、也做了：朋友新做的那一筆；舊通知退回 postId', () => {
    expect(notificationPath({ ...base, type: 'continued_your_cook', targetCookId: 'c9' })).toBe('/cook/c9');
    expect(notificationPath({ ...base, type: 'adopted_your_cook', targetCookId: 'c9' })).toBe('/cook/c9');
    expect(notificationPath({ ...base, type: 'continued_your_cook' })).toBe('/cook/p1');
  });
  it('留言與回覆：紀錄打開留言；想做與歡迎卡片去單一動態頁並打開留言', () => {
    expect(notificationPath(base)).toBe('/cook/p1#comments');
    expect(notificationPath({ ...base, type: 'comment_reply' })).toBe('/cook/p1#comments');
    expect(notificationPath({ ...base, type: 'thread_reply' })).toBe('/cook/p1#comments');
    expect(notificationPath({ ...base, type: 'comment_reaction' })).toBe('/cook/p1#comments');
    expect(notificationPath({ ...base, postKind: 'wish' })).toBe('/post/p1#comments');
    expect(notificationPath({ ...base, postKind: 'member_joined' })).toBe('/post/p1#comments');
  });
  it('反應：去那一筆，不打開留言', () => {
    expect(notificationPath({ ...base, type: 'reaction' })).toBe('/cook/p1');
    expect(notificationPath({ ...base, type: 'reaction', postKind: 'wish' })).toBe('/post/p1');
    expect(notificationPath({ ...base, type: 'reaction', postKind: 'member_joined' })).toBe('/post/p1');
  });
  it('缺資料時回動態', () => {
    expect(notificationPath({ ...base, postId: null })).toBe('/');
    expect(notificationPath({ ...base, type: 'unknown' })).toBe('/');
  });
});
