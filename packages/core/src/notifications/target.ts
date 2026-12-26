// 通知點了去哪裡（02 K〈點了去哪裡〉）：通知中心與推播共用這一套規則，兩邊的去向才會一致。
// 純函式、不依賴畫面；回傳 App 內的路徑。

export type NotificationType =
  | 'wish_your_cook'
  | 'continued_your_cook'
  | 'adopted_your_cook'
  | 'comment'
  | 'comment_reply'
  | 'thread_reply'
  | 'reaction'
  | 'comment_reaction'
  | 'invitee_joined'
  | 'friend_request'
  | 'look_invite'
  | 'join_request'
  | 'first_share'
  | 'feedback_reply'
  | 'system_alert'
  | 'seasonal_draft';

export interface NotificationTargetInput {
  type: string;
  postId: string | null;
  // 動態的種類：cook（紀錄）、wish（分享的想做）、member_joined（歡迎卡片）
  postKind: string | null;
  // 接著做、也做了：朋友新做的那一筆紀錄。舊的通知是空的，退回用 postId
  targetCookId: string | null;
  // 只有 feedback_reply：點了去「你的回報」頁
  feedbackId?: string | null;
}

// 留言類：點進去直接看到留言
export const COMMENTS_HASH = '#comments';

// 時節卡的內頁：台灣的年月
export function seasonalPath(year: number, month: number): string {
  return `/seasonal/${year}/${month}`;
}

export function notificationPath(n: NotificationTargetInput): string {
  switch (n.type) {
    // 給系統管理員：煮啥有狀況，去後台總覽看是哪幾件
    case 'system_alert':
      return '/admin';
    // 給系統管理員：下個月的時節卡草稿好了
    case 'seasonal_draft':
      return '/admin/seasonal';
    // 煮啥回覆了你的回報
    case 'feedback_reply':
      return n.feedbackId ? `/feedback/${n.feedbackId}` : '/';
    // 好友邀請、有人想加入煮啥都在「我和朋友」頁處理
    case 'friend_request':
    case 'join_request':
    case 'invitee_joined':
      return '/me#friends';
    // 朋友請你來看、朋友第一次分享：那一筆紀錄
    case 'first_share':
    case 'look_invite':
      return n.postId ? `/cook/${n.postId}` : '/';
    // 有人想做你的菜：你被想做的那一筆紀錄；有人在你分享的想做按「我也想做」：那則想做的單一動態頁
    case 'wish_your_cook':
      if (!n.postId) return '/';
      return n.postKind === 'wish' ? `/post/${n.postId}` : `/cook/${n.postId}`;
    // 有人接著做：朋友新做的那一筆；舊通知沒有時退回自己被接著做的那一筆
    case 'continued_your_cook':
    case 'adopted_your_cook': {
      const id = n.targetCookId ?? n.postId;
      return id ? `/cook/${id}` : '/';
    }
    // 留言、回覆、反應、留言的愛心：紀錄去那一筆紀錄；想做與歡迎卡片去單一動態頁。留言類直接打開留言
    case 'comment':
    case 'comment_reply':
    case 'thread_reply':
    case 'comment_reaction':
    case 'reaction': {
      if (!n.postId) return '/';
      const hash = n.type === 'reaction' ? '' : COMMENTS_HASH;
      return n.postKind === 'cook' ? `/cook/${n.postId}${hash}` : `/post/${n.postId}${hash}`;
    }
    default:
      return '/';
  }
}
