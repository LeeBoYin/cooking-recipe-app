import type { CommentRow } from '../../data/social.ts';

// 還沒存好的留言（17〈留言的送出〉）：送出就先放進列表，存好才換成正式的；沒送出的留著讓人再試一次。
// 只放在記憶體（查詢快取），關掉留言面板再打開還在，重新打開 App 就沒有了——手機不暫存文字。
export interface PendingComment extends CommentRow {
  failed: boolean;
}

export const pendingKey = (postId: string) => ['comments-pending', postId] as const;

// 手機的時鐘可能比伺服器慢：時間至少和最後一則一樣，剛送出的才會排在最後
export function pendingTime(rows: CommentRow[], now: Date): string {
  const last = rows.reduce((max, r) => Math.max(max, Date.parse(r.createdAt) || 0), 0);
  return new Date(Math.max(now.getTime(), last + 1)).toISOString();
}

// 列表＝伺服器上的＋還沒存好的。同一個 id 以伺服器的為準：回應在路上丟了、其實已經存好的不會出現兩則
export function withPending(rows: CommentRow[], pending: PendingComment[]): CommentRow[] {
  const saved = new Set(rows.map((r) => r.id));
  return [...rows, ...pending.filter((p) => !saved.has(p.id))];
}
