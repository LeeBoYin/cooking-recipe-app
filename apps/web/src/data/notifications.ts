// 通知（02 K）：只讀、標已讀。建立與過濾（可見範圍、封鎖、關掉的類別）都在資料庫。
import { supabase } from './supabase.ts';

export type NotificationType =
  | 'wish_your_cook'
  | 'continued_your_cook'
  | 'adopted_your_cook'
  | 'comment'
  | 'comment_reply'
  // 別人也回覆了我回覆過的那一串
  | 'thread_reply'
  | 'reaction'
  | 'comment_reaction'
  | 'invitee_joined'
  | 'friend_request'
  | 'look_invite'
  // 看公開分享頁的人留了名字
  | 'join_request'
  // 朋友第一次分享
  | 'first_share'
  | 'feedback_reply'
  | 'system_alert'
  // 只給系統管理員：下個月的時節卡草稿好了
  | 'seasonal_draft';

export interface NotificationItem {
  id: string;
  type: NotificationType;
  // 看得到身分、沒被封鎖的人（最多 3 位）；其他人顯示成「一位朋友」
  actorNames: string[];
  actorCount: number;
  itemCount: number;
  postId: string | null;
  // cook 紀錄、wish 分享的想做、member_joined 歡迎卡片
  postKind: 'cook' | 'wish' | 'member_joined' | null;
  postTitle: string | null;
  // 接著做、也做了：朋友新做的那一筆紀錄；舊的通知是 null
  targetCookId: string | null;
  // 反應通知：通知裡那幾位現在對這則動態按了哪些反應（種類代碼，取聯集）；全部取消了或不是反應通知就是空的
  reactionKinds: string[];
  // 只有 feedback_reply：點了去「你的回報」頁
  feedbackId: string | null;
  // 只有 seasonal_draft：哪個月、AI 寫的還是程式的簡單版本
  seasonal: { year: number; month: number; source: 'ai' | 'template' } | null;
  read: boolean;
  updatedAt: string;
}

export const NOTIFICATIONS_PAGE_SIZE = 30;

interface Row {
  id: string;
  type: string;
  actor_names: string[] | null;
  actor_count: number;
  item_count: number;
  post_id: string | null;
  post_kind: string | null;
  post_title: string | null;
  target_cook_id: string | null;
  reaction_kinds: string[] | null;
  feedback_id: string | null;
  seasonal: unknown;
  read_at: string | null;
  updated_at: string;
}

export async function listNotifications(before?: { updatedAt: string; id: string }): Promise<NotificationItem[]> {
  const { data, error } = await supabase().rpc('my_notifications', {
    p_before_updated_at: before?.updatedAt,
    p_before_id: before?.id,
    p_limit: NOTIFICATIONS_PAGE_SIZE,
  });
  if (error) throw error;
  return (data as Row[]).map((r) => ({
    id: r.id,
    type: r.type as NotificationType,
    actorNames: r.actor_names ?? [],
    actorCount: r.actor_count,
    itemCount: r.item_count,
    postId: r.post_id,
    postKind: r.post_kind as NotificationItem['postKind'],
    postTitle: r.post_title,
    targetCookId: r.target_cook_id,
    reactionKinds: r.reaction_kinds ?? [],
    feedbackId: r.feedback_id ?? null,
    seasonal: (r.seasonal as NotificationItem['seasonal']) ?? null,
    read: r.read_at !== null,
    updatedAt: r.updated_at,
  }));
}

export async function hasUnreadNotifications(): Promise<boolean> {
  const { data, error } = await supabase().rpc('has_unread_notifications');
  if (error) throw error;
  return data === true;
}

// 進通知頁：記下「最後看通知頁的時間」，紅點因此消失（每則的已讀狀態不變）
export async function markNotificationsSeen(): Promise<void> {
  const { error } = await supabase().rpc('mark_notifications_seen');
  if (error) throw error;
}

// ids 不給就是全部標已讀
export async function markNotificationsRead(ids?: string[]): Promise<void> {
  const { error } = await supabase().rpc('mark_notifications_read', { p_ids: ids });
  if (error) throw error;
}

// 訂閱自己的通知表：有新增、合併更新、刪除就呼叫 onChange；status 變化給畫面顯示斷線提示。
// 剛連上時呼叫 onChange(true)：是「補讀」，不是真的有變動
export function subscribeNotifications(
  userId: string,
  onChange: (catchUp: boolean) => void,
  onStatus: (connected: boolean) => void,
): () => void {
  const client = supabase();
  const channel = client
    .channel(`notifications:${userId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, () => onChange(false))
    .subscribe((status) => {
      onStatus(status === 'SUBSCRIBED');
      // 重新連上時補讀一次，漏掉的變動才不會不見
      if (status === 'SUBSCRIBED') onChange(true);
    });
  return () => void client.removeChannel(channel);
}
